// -------------------- CORE TYPES --------------------

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'

export type RequestPriority = 'high' | 'normal' | 'low'

// -------------------- ERROR TYPES --------------------

export enum ApiErrorCode {
  NETWORK_ERROR = 'NETWORK_ERROR',
  TIMEOUT = 'TIMEOUT',
  ABORT = 'ABORT',
  PARSE_ERROR = 'PARSE_ERROR',
  UNAUTHORIZED = 'UNAUTHORIZED',
  FORBIDDEN = 'FORBIDDEN',
  NOT_FOUND = 'NOT_FOUND',
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  RATE_LIMITED = 'RATE_LIMITED',
  SERVER_ERROR = 'SERVER_ERROR',
  SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',
  UNKNOWN = 'UNKNOWN',
}

export interface ApiError {
  code: ApiErrorCode
  message: string
  status: number
  details?: Record<string, unknown>
  originalError?: unknown
  timestamp: number
  requestId?: string
}

// -------------------- REQUEST OPTIONS --------------------

export interface RetryConfig {
  maxRetries: number
  baseDelay: number
  maxDelay: number
  shouldRetry?: (error: ApiError, attempt: number) => boolean
  onRetry?: (error: ApiError, attempt: number) => void
}

export interface CacheConfig {
  ttl: number // Time to live in ms
  key?: string // Custom cache key
  staleWhileRevalidate?: boolean
  bypass?: boolean
}

export interface ApiRequestOptions {
  method?: HttpMethod
  body?: unknown
  headers?: Record<string, string>
  withToken?: boolean
  signal?: AbortSignal
  timeout?: number
  retry?: Partial<RetryConfig> | boolean
  cache?: Partial<CacheConfig> | boolean
  priority?: RequestPriority
  dedupe?: boolean
  tags?: string[]
  meta?: Record<string, unknown>
}

// -------------------- RESPONSE --------------------

export interface ApiResponse<T = unknown> {
  ok: boolean
  status: number
  data: T | null
  error: ApiError | null
  raw: Response | null
  cached: boolean
  duration: number
  requestId: string
}

// -------------------- INTERCEPTORS --------------------

export interface RequestContext {
  url: string
  options: RequestInit
  meta: Record<string, unknown>
  startTime: number
  requestId: string
}

export interface ResponseContext<T = unknown> extends RequestContext {
  response: Response
  data: T | null
  duration: number
}

export type RequestInterceptor = (
  context: RequestContext
) => RequestContext | Promise<RequestContext>

export type ResponseInterceptor = <T>(
  context: ResponseContext<T>
) => ResponseContext<T> | Promise<ResponseContext<T>>

export type ErrorInterceptor = (
  error: ApiError,
  context: RequestContext
) => ApiError | Promise<ApiError>

// -------------------- CONFIG --------------------

export interface ApiClientConfig {
  baseUrl: string
  
  // Authentication
  getToken?: () => Promise<string | undefined> | string | undefined
  onUnauthorized?: () => void | Promise<void>
  
  // Timeouts
  defaultTimeout?: number
  
  // Retry defaults
  retry?: Partial<RetryConfig>
  
  // Cache defaults
  cache?: Partial<CacheConfig>
  
  // Interceptors
  interceptors?: {
    request?: RequestInterceptor[]
    response?: ResponseInterceptor[]
    error?: ErrorInterceptor[]
  }
  
  // Hooks (legacy support)
  onRequest?: (input: { url: string; options: RequestInit }) => void | Promise<void>
  onResponse?: (response: Response) => void | Promise<void>
  onError?: (error: unknown) => void | Promise<void>
  
  // Advanced
  requestIdGenerator?: () => string
  logger?: Logger
}

// -------------------- CACHE --------------------

export interface CacheEntry<T = unknown> {
  data: T
  timestamp: number
  ttl: number
  etag?: string
  stale: boolean
}

export interface CacheStorage {
  get<T>(key: string): CacheEntry<T> | undefined
  set<T>(key: string, entry: CacheEntry<T>): void
  delete(key: string): boolean
  clear(): void
  has(key: string): boolean
  invalidateByTags(tags: string[]): void
}

// -------------------- QUEUE --------------------

export interface QueuedRequest<T = unknown> {
  id: string
  url: string
  options: ApiRequestOptions
  priority: RequestPriority
  timestamp: number
  resolve: (value: ApiResponse<T>) => void
  reject: (error: ApiError) => void
  abortController: AbortController
}

export interface RequestQueueInterface {
  add<T>(request: Omit<QueuedRequest<T>, 'resolve' | 'reject' | 'abortController'>): Promise<ApiResponse<T>>
  cancel(id: string): boolean
  cancelAll(): void
  pause(): void
  resume(): void
  getSize(): number
}

// -------------------- LOGGER --------------------

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface Logger {
  debug(message: string, data?: unknown): void
  info(message: string, data?: unknown): void
  warn(message: string, data?: unknown): void
  error(message: string, data?: unknown): void
}

// -------------------- CIRCUIT BREAKER --------------------

export enum CircuitState {
  CLOSED = 'CLOSED',
  OPEN = 'OPEN',
  HALF_OPEN = 'HALF_OPEN',
}

export interface CircuitBreakerConfig {
  failureThreshold: number
  successThreshold: number
  timeout: number
  onStateChange?: (state: CircuitState) => void
}

// -------------------- BATCH --------------------

export interface BatchConfig {
  maxBatchSize: number
  maxWaitTime: number
  batchEndpoint: string
}

export interface BatchRequest {
  id: string
  url: string
  method: HttpMethod
  body?: unknown
  headers?: Record<string, string>
}

export interface BatchResponse<T = unknown> {
  id: string
  status: number
  data: T | null
  error: string | null
}
