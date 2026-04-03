import { ApiClient, createApiClient } from './api-client'
import { ApiClientConfig, ApiRequestOptions, ApiResponse, ApiError } from './types'

// -------------------- REACT HOOKS --------------------

/**
 * React hook factory for API client
 * Usage in your app:
 * 
 * const { useApi, useQuery, useMutation, ApiProvider } = createApiHooks(config)
 */

type SetState<T> = (value: T | ((prev: T) => T)) => void

interface UseApiState<T> {
  data: T | null
  error: ApiError | null
  isLoading: boolean
  isSuccess: boolean
  isError: boolean
}

interface UseQueryOptions<T> {
  enabled?: boolean
  refetchInterval?: number
  refetchOnFocus?: boolean
  onSuccess?: (data: T) => void
  onError?: (error: ApiError) => void
  initialData?: T
  staleTime?: number
}

interface UseMutationOptions<T, V> {
  onSuccess?: (data: T, variables: V) => void
  onError?: (error: ApiError, variables: V) => void
  onSettled?: (data: T | null, error: ApiError | null, variables: V) => void
}

interface QueryResult<T> extends UseApiState<T> {
  refetch: () => Promise<void>
  invalidate: () => void
}

interface MutationResult<T, V> extends Omit<UseApiState<T>, 'isLoading'> {
  mutate: (variables: V) => Promise<ApiResponse<T>>
  mutateAsync: (variables: V) => Promise<ApiResponse<T>>
  isIdle: boolean
  isPending: boolean
  reset: () => void
}

// -------------------- VANILLA JS REACTIVE STORE --------------------

interface Subscriber<T> {
  (state: T): void
}

export class ReactiveStore<T> {
  private state: T
  private subscribers = new Set<Subscriber<T>>()

  constructor(initialState: T) {
    this.state = initialState
  }

  getState(): T {
    return this.state
  }

  setState(updater: T | ((prev: T) => T)): void {
    const newState = typeof updater === 'function' 
      ? (updater as (prev: T) => T)(this.state) 
      : updater
    
    this.state = newState
    this.notify()
  }

  subscribe(subscriber: Subscriber<T>): () => void {
    this.subscribers.add(subscriber)
    return () => this.subscribers.delete(subscriber)
  }

  private notify(): void {
    for (const subscriber of this.subscribers) {
      subscriber(this.state)
    }
  }
}

// -------------------- QUERY MANAGER --------------------

interface QueryState<T> {
  data: T | null
  error: ApiError | null
  status: 'idle' | 'loading' | 'success' | 'error'
  dataUpdatedAt: number | null
  errorUpdatedAt: number | null
}

interface QueryEntry {
  store: ReactiveStore<QueryState<unknown>>
  promise: Promise<ApiResponse<unknown>> | null
  refetchTimer: ReturnType<typeof setInterval> | null
}

export class QueryManager {
  private client: ApiClient
  private queries = new Map<string, QueryEntry>()
  private defaultStaleTime: number

  constructor(client: ApiClient, options: { defaultStaleTime?: number } = {}) {
    this.client = client
    this.defaultStaleTime = options.defaultStaleTime ?? 5 * 60 * 1000 // 5 minutes
  }

  getOrCreateQuery<T>(
    key: string,
    fetcher: () => Promise<ApiResponse<T>>,
    options: UseQueryOptions<T> = {}
  ): QueryEntry {
    if (!this.queries.has(key)) {
      const initialState: QueryState<T> = {
        data: options.initialData ?? null,
        error: null,
        status: options.initialData ? 'success' : 'idle',
        dataUpdatedAt: options.initialData ? Date.now() : null,
        errorUpdatedAt: null,
      }

      const store = new ReactiveStore<QueryState<T>>(initialState)
      
      this.queries.set(key, {
        store: store as unknown as ReactiveStore<QueryState<unknown>>,
        promise: null,
        refetchTimer: null,
      })
    }

    return this.queries.get(key)!
  }

  async executeQuery<T>(
    key: string,
    fetcher: () => Promise<ApiResponse<T>>,
    options: UseQueryOptions<T> = {}
  ): Promise<void> {
    const entry = this.getOrCreateQuery(key, fetcher, options)
    const store = entry.store as unknown as ReactiveStore<QueryState<T>>
    const currentState = store.getState()

    // Check if data is still fresh
    const staleTime = options.staleTime ?? this.defaultStaleTime
    if (
      currentState.dataUpdatedAt &&
      Date.now() - currentState.dataUpdatedAt < staleTime &&
      currentState.status === 'success'
    ) {
      return
    }

    // Don't refetch if already loading
    if (entry.promise) {
      await entry.promise
      return
    }

    store.setState(prev => ({
      ...prev,
      status: prev.data ? prev.status : 'loading',
    }))

    try {
      const promise = fetcher()
      entry.promise = promise as Promise<ApiResponse<unknown>>
      
      const response = await promise

      if (response.ok && response.data !== null) {
        store.setState({
          data: response.data,
          error: null,
          status: 'success',
          dataUpdatedAt: Date.now(),
          errorUpdatedAt: null,
        })
        options.onSuccess?.(response.data)
      } else {
        store.setState(prev => ({
          ...prev,
          error: response.error,
          status: 'error',
          errorUpdatedAt: Date.now(),
        }))
        if (response.error) {
          options.onError?.(response.error)
        }
      }
    } catch (err) {
      const error = err as ApiError
      store.setState(prev => ({
        ...prev,
        error,
        status: 'error',
        errorUpdatedAt: Date.now(),
      }))
      options.onError?.(error)
    } finally {
      entry.promise = null
    }
  }

  invalidateQuery(key: string): void {
    const entry = this.queries.get(key)
    if (entry) {
      const store = entry.store
      store.setState(prev => ({
        ...prev,
        dataUpdatedAt: null, // Force refetch on next access
      }))
    }
  }

  invalidateQueries(predicate: (key: string) => boolean): void {
    for (const key of this.queries.keys()) {
      if (predicate(key)) {
        this.invalidateQuery(key)
      }
    }
  }

  removeQuery(key: string): void {
    const entry = this.queries.get(key)
    if (entry?.refetchTimer) {
      clearInterval(entry.refetchTimer)
    }
    this.queries.delete(key)
  }

  clear(): void {
    for (const [key] of this.queries) {
      this.removeQuery(key)
    }
  }
}

// -------------------- MUTATION MANAGER --------------------

interface MutationState<T> {
  data: T | null
  error: ApiError | null
  status: 'idle' | 'pending' | 'success' | 'error'
}

export class MutationManager {
  private client: ApiClient

  constructor(client: ApiClient) {
    this.client = client
  }

  createMutation<T, V>(
    mutationFn: (variables: V) => Promise<ApiResponse<T>>,
    options: UseMutationOptions<T, V> = {}
  ): {
    store: ReactiveStore<MutationState<T>>
    mutate: (variables: V) => Promise<ApiResponse<T>>
    reset: () => void
  } {
    const initialState: MutationState<T> = {
      data: null,
      error: null,
      status: 'idle',
    }

    const store = new ReactiveStore<MutationState<T>>(initialState)

    const mutate = async (variables: V): Promise<ApiResponse<T>> => {
      store.setState({
        data: null,
        error: null,
        status: 'pending',
      })

      try {
        const response = await mutationFn(variables)

        if (response.ok && response.data !== null) {
          store.setState({
            data: response.data,
            error: null,
            status: 'success',
          })
          options.onSuccess?.(response.data, variables)
        } else {
          store.setState({
            data: null,
            error: response.error,
            status: 'error',
          })
          if (response.error) {
            options.onError?.(response.error, variables)
          }
        }

        options.onSettled?.(response.data, response.error, variables)
        return response
      } catch (err) {
        const error = err as ApiError
        store.setState({
          data: null,
          error,
          status: 'error',
        })
        options.onError?.(error, variables)
        options.onSettled?.(null, error, variables)
        throw error
      }
    }

    const reset = () => {
      store.setState(initialState)
    }

    return { store, mutate, reset }
  }
}

// -------------------- FACTORY FOR FRAMEWORK INTEGRATION --------------------

export interface ApiHooks {
  client: ApiClient
  queryManager: QueryManager
  mutationManager: MutationManager
}

export function createApiHooks(config: ApiClientConfig): ApiHooks {
  const client = new ApiClient(config)
  const queryManager = new QueryManager(client)
  const mutationManager = new MutationManager(client)

  return {
    client,
    queryManager,
    mutationManager,
  }
}

// -------------------- TYPED API BUILDER --------------------

type EndpointConfig<TRequest, TResponse> = {
  url: string | ((params: TRequest) => string)
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  headers?: Record<string, string>
  transformRequest?: (data: TRequest) => unknown
  transformResponse?: (data: unknown) => TResponse
}

type EndpointDefinitions = Record<string, EndpointConfig<unknown, unknown>>

export function createTypedApi<T extends EndpointDefinitions>(
  client: ApiClient,
  endpoints: T
) {
  type EndpointKeys = keyof T
  
  const api = {} as {
    [K in EndpointKeys]: T[K] extends EndpointConfig<infer TReq, infer TRes>
      ? (params?: TReq, options?: ApiRequestOptions) => Promise<ApiResponse<TRes>>
      : never
  }

  for (const [name, config] of Object.entries(endpoints) as [string, EndpointConfig<unknown, unknown>][]) {
    (api as Record<string, unknown>)[name] = async (
      params?: unknown,
      options?: ApiRequestOptions
    ) => {
      const url = typeof config.url === 'function' ? config.url(params) : config.url
      const body = config.transformRequest ? config.transformRequest(params) : params
      
      const response = await client.request(url, {
        method: config.method ?? 'GET',
        body: config.method !== 'GET' ? body : undefined,
        headers: config.headers,
        ...options,
      })

      if (response.ok && config.transformResponse && response.data) {
        return {
          ...response,
          data: config.transformResponse(response.data),
        }
      }

      return response
    }
  }

  return api
}
