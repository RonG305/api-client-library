// -------------------- IMPORTS --------------------

import {
  ApiClientConfig,
  ApiRequestOptions,
  ApiResponse,
  ApiError,
  ApiErrorCode,
  CacheConfig,
  RetryConfig,
  RequestContext,
  ResponseContext,
  CacheStorage,
} from './types'
import {
  createApiError,
  getErrorCodeFromStatus,
  extractErrorMessage,
  extractErrorDetails,
  isNetworkError,
  isAbortError,
  isTimeoutError,
} from './errors'
import { MemoryCache, generateCacheKey } from './cache'
import { executeWithRetry, DEFAULT_RETRY_CONFIG } from './retry'
import { CircuitBreaker, CircuitBreakerRegistry } from './circuit-breaker'
import { RequestDeduplicator } from './request-queue'
import { ConsoleLogger, SilentLogger } from './logger'
import {
  generateRequestId,
  serializeBody,
  getBodyContentType,
  combineSignals,
  createTimeoutSignal,
  measureTimeAsync,
  deepMerge,
} from './utils'

// -------------------- DEFAULT CONFIG --------------------

const DEFAULT_CONFIG: Partial<ApiClientConfig> = {
  defaultTimeout: 30000,
  retry: {
    maxRetries: 3,
    baseDelay: 1000,
    maxDelay: 30000,
  },
  cache: {
    ttl: 5 * 60 * 1000, // 5 minutes
    staleWhileRevalidate: true,
  },
}

// -------------------- API CLIENT CLASS --------------------

export class ApiClient {
  private config: ApiClientConfig
  private cache: CacheStorage
  private circuitBreakerRegistry: CircuitBreakerRegistry
  private deduplicator: RequestDeduplicator

  constructor(config: ApiClientConfig) {
    this.config = deepMerge<ApiClientConfig>(DEFAULT_CONFIG, config)
    this.cache = new MemoryCache({ maxSize: 1000, cleanupIntervalMs: 60000 })
    this.circuitBreakerRegistry = new CircuitBreakerRegistry()
    this.deduplicator = new RequestDeduplicator()
  }

  // -------------------- MAIN REQUEST METHOD --------------------

  async request<T = unknown>(
    url: string,
    options: ApiRequestOptions = {}
  ): Promise<ApiResponse<T>> {
    const requestId = this.config.requestIdGenerator?.() ?? generateRequestId()
    const startTime = performance.now()
    const fullUrl = `${this.config.baseUrl}${url}`

    // Check cache first for GET requests
    if (this.shouldUseCache(options)) {
      const cachedResponse = this.getCachedResponse<T>(fullUrl, options, requestId)
      if (cachedResponse) {
        return cachedResponse
      }
    }

    // Deduplicate identical concurrent requests
    if (options.dedupe !== false && options.method === 'GET') {
      const dedupeKey = generateCacheKey(fullUrl, { method: options.method, body: options.body })
      return this.deduplicator.dedupe(dedupeKey, () =>
        this.executeRequest<T>(fullUrl, options, requestId, startTime)
      )
    }

    return this.executeRequest<T>(fullUrl, options, requestId, startTime)
  }

  private async executeRequest<T>(
    fullUrl: string,
    options: ApiRequestOptions,
    requestId: string,
    startTime: number
  ): Promise<ApiResponse<T>> {
    const { headers, fetchOptions } = await this.buildRequestOptions(options, requestId)
    
    const context: RequestContext = {
      url: fullUrl,
      options: fetchOptions,
      meta: options.meta ?? {},
      startTime,
      requestId,
    }

    try {
      // Run request interceptors
      const processedContext = await this.runRequestInterceptors(context)
      // Execute with circuit breaker
      const circuitBreaker = this.getCircuitBreaker(fullUrl)
      // Execute with retry logic
      const retryConfig = this.getRetryConfig(options)
      
      const response = await this.executeWithRetryAndCircuitBreaker<Response>(
        () => this.performFetch(processedContext.url, processedContext.options),
        retryConfig,
        circuitBreaker
      )

      return await this.processResponse<T>(response, processedContext, options)
    } catch (error) {
      return this.handleError<T>(error, context)
    }
  }

  // -------------------- REQUEST BUILDING --------------------

  private async buildRequestOptions(
    options: ApiRequestOptions,
    requestId: string
  ): Promise<{ headers: Record<string, string>; fetchOptions: RequestInit }> {
    const headers: Record<string, string> = {
      'X-Request-ID': requestId,
      ...options.headers,
    }

    // Handle authentication
    if (options.withToken && this.config.getToken) {
      try {
        const token = await this.config.getToken()
        if (token) {
          headers.Authorization = `Bearer ${token}`
        }
      } catch (err) {
        this.config.logger?.warn('Token retrieval failed', err)
      }
    }

    // Handle body
    const body = serializeBody(options.body)
    if (options.body && !headers['Content-Type']) {
      const contentType = getBodyContentType(options.body)
      if (contentType) {
        headers['Content-Type'] = contentType
      }
    }

    // Handle timeout and abort signal
    const signals: (AbortSignal | undefined)[] = [options.signal]
    const timeout = options.timeout ?? this.config.defaultTimeout
    if (timeout) {
      signals.push(createTimeoutSignal(timeout))
    }

    const fetchOptions: RequestInit = {
      method: options.method ?? 'GET',
      headers,
      body,
      signal: combineSignals(...signals),
    }

    return { headers, fetchOptions }
  }

  // -------------------- FETCH EXECUTION --------------------

  private async performFetch(url: string, options: RequestInit): Promise<Response> {
    // Legacy onRequest hook
    if (this.config.onRequest) {
      await this.config.onRequest({ url, options })
    }

    return fetch(url, options)
  }

  // -------------------- RESPONSE PROCESSING --------------------

  private async processResponse<T>(
    response: Response,
    context: RequestContext,
    options: ApiRequestOptions
  ): Promise<ApiResponse<T>> {
    const duration = performance.now() - context.startTime

    // Legacy onResponse hook
    if (this.config.onResponse) {
      await this.config.onResponse(response)
    }

    // Handle unauthorized
    if (response.status === 401) {
      await this.config.onUnauthorized?.()
      return this.buildErrorResponse<T>(
        ApiErrorCode.UNAUTHORIZED,
        'Unauthorized',
        401,
        response,
        context.requestId,
        duration
      )
    }

    // Parse response
    const parsed = await this.parseResponse<T>(response)

    // Run response interceptors
    const responseContext: ResponseContext<T> = {
      ...context,
      response,
      data: parsed,
      duration,
    }
    await this.runResponseInterceptors(responseContext)

    if (response.ok) {
      // Cache successful GET responses
      if (this.shouldUseCache(options) && parsed !== null) {
        this.cacheResponse(context.url, options, parsed)
      }

      return {
        ok: true,
        status: response.status,
        data: parsed,
        error: null,
        raw: response,
        cached: false,
        duration,
        requestId: context.requestId,
      }
    }

    // Handle error response
    const errorCode = getErrorCodeFromStatus(response.status)
    const errorMessage = extractErrorMessage(parsed)
    const errorDetails = extractErrorDetails(parsed)

    return {
      ok: false,
      status: response.status,
      data: null,
      error: createApiError(errorCode, errorMessage, response.status, {
        details: errorDetails,
        requestId: context.requestId,
      }),
      raw: response,
      cached: false,
      duration,
      requestId: context.requestId,
    }
  }

  // -------------------- CACHING --------------------

  private shouldUseCache(options: ApiRequestOptions): boolean {
    if (options.method && options.method !== 'GET') return false
    if (options.cache === false) return false
    const cacheConfig = this.getCacheConfig(options)
    return !cacheConfig.bypass
  }

  private getCacheConfig(options: ApiRequestOptions): CacheConfig {
    const defaultCache = this.config.cache ?? {}
    if (typeof options.cache === 'object') {
      return { ...defaultCache, ...options.cache } as CacheConfig
    }
    return defaultCache as CacheConfig
  }

  private getCachedResponse<T>(
    url: string,
    options: ApiRequestOptions,
    requestId: string
  ): ApiResponse<T> | null {
    const cacheConfig = this.getCacheConfig(options)
    const cacheKey = cacheConfig.key ?? generateCacheKey(url, { method: options.method })
    const entry = this.cache.get<T>(cacheKey)

    if (!entry) return null

    const now = Date.now()
    const isExpired = now - entry.timestamp > entry.ttl

    if (isExpired && !cacheConfig.staleWhileRevalidate) {
      this.cache.delete(cacheKey)
      return null
    }

    // Return cached data (trigger background revalidation if stale)
    if (isExpired && cacheConfig.staleWhileRevalidate) {
      this.revalidateInBackground(url, options)
    }

    return {
      ok: true,
      status: 200,
      data: entry.data,
      error: null,
      raw: null,
      cached: true,
      duration: 0,
      requestId,
    }
  }

  private cacheResponse<T>(url: string, options: ApiRequestOptions, data: T): void {
    const cacheConfig = this.getCacheConfig(options)
    const cacheKey = cacheConfig.key ?? generateCacheKey(url, { method: options.method })
    
    this.cache.set(cacheKey, {
      data,
      timestamp: Date.now(),
      ttl: cacheConfig.ttl ?? 5 * 60 * 1000,
      stale: false,
    })

    // Add tags for invalidation
    if (options.tags && 'addTags' in this.cache) {
      (this.cache as MemoryCache).addTags(cacheKey, options.tags)
    }
  }

  private revalidateInBackground(url: string, options: ApiRequestOptions): void {
    // Fire and forget background revalidation
    this.request(url, { ...options, cache: { bypass: true } }).catch(() => {
      // Silently fail background revalidation
    })
  }

  // -------------------- RETRY & CIRCUIT BREAKER --------------------

  private getRetryConfig(options: ApiRequestOptions): RetryConfig {
    if (options.retry === false) {
      return { ...DEFAULT_RETRY_CONFIG, maxRetries: 0 }
    }
    if (typeof options.retry === 'object') {
      return { ...DEFAULT_RETRY_CONFIG, ...this.config.retry, ...options.retry }
    }
    return { ...DEFAULT_RETRY_CONFIG, ...this.config.retry }
  }

  private getCircuitBreaker(url: string): CircuitBreaker {
    // Use host as circuit breaker key
    const host = new URL(url).host
    return this.circuitBreakerRegistry.get(host)
  }

  private async executeWithRetryAndCircuitBreaker<T>(
    fn: () => Promise<T>,
    retryConfig: RetryConfig,
    circuitBreaker: CircuitBreaker
  ): Promise<T> {
    return executeWithRetry({
      fn: () => circuitBreaker.execute(fn),
      config: retryConfig,
    })
  }

  // -------------------- INTERCEPTORS --------------------

  private async runRequestInterceptors(
    context: RequestContext
  ): Promise<RequestContext> {
    let result = context
    const interceptors = this.config.interceptors?.request ?? []
    
    for (const interceptor of interceptors) {
      result = await interceptor(result)
    }
    
    return result
  }

  private async runResponseInterceptors<T>(
    context: ResponseContext<T>
  ): Promise<ResponseContext<T>> {
    let result = context
    const interceptors = this.config.interceptors?.response ?? []
    
    for (const interceptor of interceptors) {
      result = await interceptor(result)
    }
    
    return result
  }

  // -------------------- ERROR HANDLING --------------------

  private async handleError<T>(
    error: unknown,
    context: RequestContext
  ): Promise<ApiResponse<T>> {
    const duration = performance.now() - context.startTime

    // Legacy onError hook
    if (this.config.onError) {
      await this.config.onError(error)
    }

    let apiError: ApiError

    if (isAbortError(error)) {
      apiError = createApiError(ApiErrorCode.ABORT, 'Request was aborted', 0, {
        originalError: error,
        requestId: context.requestId,
      })
    } else if (isTimeoutError(error)) {
      apiError = createApiError(ApiErrorCode.TIMEOUT, 'Request timed out', 408, {
        originalError: error,
        requestId: context.requestId,
      })
    } else if (isNetworkError(error)) {
      apiError = createApiError(ApiErrorCode.NETWORK_ERROR, 'Network error', 0, {
        originalError: error,
        requestId: context.requestId,
      })
    } else if ((error as ApiError)?.code) {
      apiError = error as ApiError
    } else {
      apiError = createApiError(
        ApiErrorCode.UNKNOWN,
        error instanceof Error ? error.message : 'Unknown error',
        503,
        { originalError: error, requestId: context.requestId }
      )
    }

    // Run error interceptors
    const errorInterceptors = this.config.interceptors?.error ?? []
    for (const interceptor of errorInterceptors) {
      apiError = await interceptor(apiError, context)
    }

    return {
      ok: false,
      status: apiError.status,
      data: null,
      error: apiError,
      raw: null,
      cached: false,
      duration,
      requestId: context.requestId,
    }
  }

  private buildErrorResponse<T>(
    code: ApiErrorCode,
    message: string,
    status: number,
    raw: Response | null,
    requestId: string,
    duration: number
  ): ApiResponse<T> {
    return {
      ok: false,
      status,
      data: null,
      error: createApiError(code, message, status, { requestId }),
      raw,
      cached: false,
      duration,
      requestId,
    }
  }

  // -------------------- RESPONSE PARSING --------------------

  private async parseResponse<T>(response: Response): Promise<T | null> {
    const contentType = response.headers.get('content-type')

    if (!contentType) return null

    try {
      if (contentType.includes('application/json')) {
        return await response.json()
      }

      if (contentType.includes('text/')) {
        return (await response.text()) as unknown as T
      }

      if (contentType.includes('application/octet-stream')) {
        return (await response.blob()) as unknown as T
      }
    } catch (error) {
      this.config.logger?.warn('Failed to parse response', error)
    }

    return null
  }

  // -------------------- CONVENIENCE METHODS --------------------

  async get<T>(url: string, options?: Omit<ApiRequestOptions, 'method'>): Promise<ApiResponse<T>> {
    return this.request<T>(url, { ...options, method: 'GET' })
  }

  async post<T>(url: string, body?: unknown, options?: Omit<ApiRequestOptions, 'method' | 'body'>): Promise<ApiResponse<T>> {
    return this.request<T>(url, { ...options, method: 'POST', body })
  }

  async put<T>(url: string, body?: unknown, options?: Omit<ApiRequestOptions, 'method' | 'body'>): Promise<ApiResponse<T>> {
    return this.request<T>(url, { ...options, method: 'PUT', body })
  }

  async patch<T>(url: string, body?: unknown, options?: Omit<ApiRequestOptions, 'method' | 'body'>): Promise<ApiResponse<T>> {
    return this.request<T>(url, { ...options, method: 'PATCH', body })
  }

  async delete<T>(url: string, options?: Omit<ApiRequestOptions, 'method'>): Promise<ApiResponse<T>> {
    return this.request<T>(url, { ...options, method: 'DELETE' })
  }

  // -------------------- CACHE MANAGEMENT --------------------

  clearCache(): void {
    this.cache.clear()
  }

  invalidateCacheByTags(tags: string[]): void {
    this.cache.invalidateByTags(tags)
  }

  // -------------------- CIRCUIT BREAKER MANAGEMENT --------------------

  getCircuitBreakerStats(): Record<string, unknown> {
    return this.circuitBreakerRegistry.getStats()
  }

  resetCircuitBreakers(): void {
    this.circuitBreakerRegistry.resetAll()
  }
}

// -------------------- FACTORY FUNCTION (LEGACY SUPPORT) --------------------

export function createApiClient(config: ApiClientConfig) {
  const client = new ApiClient(config)
  
  // Return a function for backward compatibility
  const request = <T = unknown>(
    url: string,
    options: ApiRequestOptions = {}
  ): Promise<ApiResponse<T>> => {
    return client.request<T>(url, options)
  }

  // Attach methods to the function
  request.get = client.get.bind(client)
  request.post = client.post.bind(client)
  request.put = client.put.bind(client)
  request.patch = client.patch.bind(client)
  request.delete = client.delete.bind(client)
  request.clearCache = client.clearCache.bind(client)
  request.invalidateCacheByTags = client.invalidateCacheByTags.bind(client)
  request.getCircuitBreakerStats = client.getCircuitBreakerStats.bind(client)
  request.resetCircuitBreakers = client.resetCircuitBreakers.bind(client)
  request.client = client

  return request
}