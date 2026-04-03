# API Client Library

A robust, scalable, and type-safe HTTP client library for frontend applications. Built with TypeScript, featuring advanced patterns like caching, retries, circuit breakers, and request deduplication.

## Table of Contents

- [Installation](#installation)
- [Quick Start](#quick-start)
- [Core Concepts](#core-concepts)
- [API Reference](#api-reference)
  - [ApiClient](#apiclient)
  - [Error Handling](#error-handling)
  - [Caching](#caching)
  - [Retry Strategies](#retry-strategies)
  - [Circuit Breaker](#circuit-breaker)
  - [Request Queue](#request-queue)
  - [Logging](#logging)
  - [Utilities](#utilities)
- [Advanced Usage](#advanced-usage)
  - [Interceptors](#interceptors)
  - [Batch Requests](#batch-requests)
  - [API Builder Pattern](#api-builder-pattern)
  - [Reactive State Management](#reactive-state-management)
- [Examples](#examples)

---

## Installation

```bash
# npm
npm install @your-org/api-client

# yarn
yarn add @your-org/api-client

# pnpm
pnpm add @your-org/api-client
```

---

## Quick Start

```typescript
import { createApiClient } from './api-client'

// Create a client instance
const api = createApiClient({
  baseUrl: 'https://api.example.com',
  defaultTimeout: 10000,
  getToken: () => localStorage.getItem('token'),
  onUnauthorized: () => {
    window.location.href = '/login'
  },
})

// Make requests
const response = await api.get<User[]>('/users')

if (response.ok) {
  console.log(response.data) // User[]
} else {
  console.error(response.error) // ApiError
}
```

---

## Core Concepts

### Response Structure

Every request returns an `ApiResponse<T>` object:

```typescript
interface ApiResponse<T> {
  ok: boolean           // true if status 2xx
  status: number        // HTTP status code
  data: T | null        // Parsed response data
  error: ApiError | null // Error details if failed
  raw: Response | null  // Original fetch Response
  cached: boolean       // true if served from cache
  duration: number      // Request duration in ms
  requestId: string     // Unique request identifier
}
```

### Error Structure

```typescript
interface ApiError {
  code: ApiErrorCode    // Categorized error code
  message: string       // Human-readable message
  status: number        // HTTP status code
  details?: Record<string, unknown>  // Additional context
  originalError?: unknown // Original error if any
  timestamp: number     // When the error occurred
  requestId?: string    // Associated request ID
}
```

### Error Codes

```typescript
enum ApiErrorCode {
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
```

---

## API Reference

### ApiClient

#### Configuration

```typescript
interface ApiClientConfig {
  baseUrl: string
  
  // Authentication
  getToken?: () => Promise<string | undefined> | string | undefined
  onUnauthorized?: () => void | Promise<void>
  
  // Timeouts
  defaultTimeout?: number  // Default: 30000ms
  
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
```

#### Creating a Client

```typescript
import { ApiClient, createApiClient } from './api-client'

// Using the class directly
const client = new ApiClient({
  baseUrl: 'https://api.example.com',
})

// Using the factory function (backwards compatible)
const api = createApiClient({
  baseUrl: 'https://api.example.com',
})
```

#### Request Methods

```typescript
// Generic request
const response = await client.request<User>('/users/1', {
  method: 'GET',
  withToken: true,
})

// Convenience methods
await client.get<User[]>('/users')
await client.post<User>('/users', { name: 'John' })
await client.put<User>('/users/1', { name: 'Jane' })
await client.patch<User>('/users/1', { name: 'Jane' })
await client.delete<void>('/users/1')
```

#### Request Options

```typescript
interface ApiRequestOptions {
  method?: HttpMethod
  body?: unknown
  headers?: Record<string, string>
  withToken?: boolean       // Include auth token
  signal?: AbortSignal      // Custom abort signal
  timeout?: number          // Request timeout in ms
  retry?: Partial<RetryConfig> | boolean  // Retry configuration
  cache?: Partial<CacheConfig> | boolean  // Cache configuration
  priority?: 'high' | 'normal' | 'low'    // Request priority
  dedupe?: boolean          // Deduplicate concurrent requests
  tags?: string[]           // Cache invalidation tags
  meta?: Record<string, unknown>  // Custom metadata
}
```

---

### Error Handling

#### Error Utilities

```typescript
import {
  createApiError,
  ApiClientError,
  isNetworkError,
  isAbortError,
  isTimeoutError,
  isRetryableError,
  extractErrorMessage,
} from './errors'

// Check error types
if (isNetworkError(error)) {
  console.log('Network connectivity issue')
}

if (isRetryableError(apiError)) {
  console.log('This error can be retried')
}

// Create custom errors
const error = createApiError(
  ApiErrorCode.VALIDATION_ERROR,
  'Invalid email format',
  400,
  { details: { field: 'email' } }
)

// Throw as exception
throw new ApiClientError(error)
```

#### Error Handling Pattern

```typescript
const response = await api.get<User>('/users/1')

if (!response.ok) {
  switch (response.error?.code) {
    case ApiErrorCode.UNAUTHORIZED:
      redirectToLogin()
      break
    case ApiErrorCode.NOT_FOUND:
      showNotFoundPage()
      break
    case ApiErrorCode.VALIDATION_ERROR:
      showValidationErrors(response.error.details)
      break
    case ApiErrorCode.RATE_LIMITED:
      showRateLimitMessage()
      break
    default:
      showGenericError(response.error?.message)
  }
}
```

---

### Caching

#### Cache Configuration

```typescript
interface CacheConfig {
  ttl: number              // Time to live in ms
  key?: string             // Custom cache key
  staleWhileRevalidate?: boolean  // Serve stale while fetching
  bypass?: boolean         // Skip cache for this request
}
```

#### Using Cache

```typescript
// Enable caching for a request
const response = await api.get<User[]>('/users', {
  cache: {
    ttl: 5 * 60 * 1000,  // 5 minutes
    staleWhileRevalidate: true,
  },
})

// Check if response was cached
if (response.cached) {
  console.log('Served from cache')
}

// Bypass cache
await api.get<User[]>('/users', { cache: { bypass: true } })

// Disable cache entirely
await api.get<User[]>('/users', { cache: false })
```

#### Cache Invalidation

```typescript
// Tag requests for invalidation
await api.get<User[]>('/users', { tags: ['users'] })
await api.get<User>('/users/1', { tags: ['users', 'user-1'] })

// Invalidate by tags
api.invalidateCacheByTags(['users'])  // Clears all user-related cache

// Clear all cache
api.clearCache()
```

#### Cache Implementations

```typescript
import { MemoryCache, LRUCache, SessionStorageCache } from './cache'

// Memory cache with cleanup
const memoryCache = new MemoryCache({
  maxSize: 1000,
  cleanupIntervalMs: 60000,
})

// LRU (Least Recently Used) cache
const lruCache = new LRUCache(500)

// Browser session storage cache
const sessionCache = new SessionStorageCache('api_cache_')
```

---

### Retry Strategies

#### Retry Configuration

```typescript
interface RetryConfig {
  maxRetries: number       // Maximum retry attempts
  baseDelay: number        // Initial delay in ms
  maxDelay: number         // Maximum delay in ms
  shouldRetry?: (error: ApiError, attempt: number) => boolean
  onRetry?: (error: ApiError, attempt: number) => void
}
```

#### Using Retries

```typescript
// Enable retries with defaults
const response = await api.get<User[]>('/users', { retry: true })

// Custom retry configuration
const response = await api.get<User[]>('/users', {
  retry: {
    maxRetries: 5,
    baseDelay: 500,
    maxDelay: 10000,
    onRetry: (error, attempt) => {
      console.log(`Retry attempt ${attempt} after error: ${error.message}`)
    },
  },
})

// Disable retries
const response = await api.get<User[]>('/users', { retry: false })
```

#### Retry Policies

```typescript
import {
  DefaultRetryPolicy,
  AggressiveRetryPolicy,
  NoRetryPolicy,
} from './retry'

// Default: retries network errors, timeouts, 5xx
const defaultPolicy = new DefaultRetryPolicy()

// Aggressive: retries everything except 4xx (except 429)
const aggressivePolicy = new AggressiveRetryPolicy(5, 500)

// No retries
const noRetryPolicy = new NoRetryPolicy()
```

#### Backoff Strategies

```typescript
import {
  calculateExponentialBackoff,
  calculateLinearBackoff,
  calculateConstantBackoff,
} from './retry'

// Exponential: 1s, 2s, 4s, 8s... (with jitter)
const delay = calculateExponentialBackoff(attempt, 1000, 30000)

// Linear: 1s, 2s, 3s, 4s...
const delay = calculateLinearBackoff(attempt, 1000, 30000)

// Constant: always 1s
const delay = calculateConstantBackoff(1000)
```

---

### Circuit Breaker

Prevents cascade failures by temporarily blocking requests to failing services.

#### Circuit Breaker States

```typescript
enum CircuitState {
  CLOSED = 'CLOSED',      // Normal operation
  OPEN = 'OPEN',          // Blocking requests
  HALF_OPEN = 'HALF_OPEN' // Testing recovery
}
```

#### Configuration

```typescript
interface CircuitBreakerConfig {
  failureThreshold: number   // Failures before opening (default: 5)
  successThreshold: number   // Successes to close (default: 3)
  timeout: number            // Time before half-open (default: 30000ms)
  onStateChange?: (state: CircuitState) => void
}
```

#### Using Circuit Breaker

```typescript
import { CircuitBreaker, CircuitBreakerRegistry } from './circuit-breaker'

// Create a circuit breaker
const breaker = new CircuitBreaker({
  failureThreshold: 5,
  successThreshold: 3,
  timeout: 30000,
  onStateChange: (state) => {
    console.log(`Circuit breaker state: ${state}`)
  },
})

// Execute with circuit breaker
try {
  const result = await breaker.execute(() => fetch('/api/users'))
} catch (error) {
  if (error.code === ApiErrorCode.SERVICE_UNAVAILABLE) {
    console.log('Circuit breaker is open')
  }
}

// Check state
console.log(breaker.getState())  // CircuitState.CLOSED
console.log(breaker.getStats())  // { state, failures, successes, lastFailureTime }

// Manual control
breaker.reset()      // Force close
breaker.forceOpen()  // Force open
```

#### Circuit Breaker Registry

```typescript
const registry = new CircuitBreakerRegistry({
  failureThreshold: 5,
})

// Get or create breaker by key
const userServiceBreaker = registry.get('user-service')
const paymentServiceBreaker = registry.get('payment-service')

// Get all stats
console.log(registry.getStats())

// Reset all
registry.resetAll()
```

---

### Request Queue

Manages concurrent requests with priority and deduplication.

#### Request Queue

```typescript
import { RequestQueue } from './request-queue'

const queue = new RequestQueue({
  maxConcurrent: 6,
  onProcess: async (request) => {
    return api.request(request.url, request.options)
  },
})

// Add request with priority
const response = await queue.add({
  id: 'user-list',
  url: '/users',
  options: { method: 'GET' },
  priority: 'high',
  timestamp: Date.now(),
})

// Cancel a request
queue.cancel('user-list')

// Cancel all
queue.cancelAll()

// Pause/resume processing
queue.pause()
queue.resume()

// Get queue status
console.log(queue.getSize())          // Queued requests
console.log(queue.getInFlightCount()) // In-flight requests
console.log(queue.getPendingRequests()) // Pending request details
```

#### Request Deduplication

```typescript
import { RequestDeduplicator } from './request-queue'

const deduplicator = new RequestDeduplicator()

// Multiple calls with same key share one request
const [result1, result2, result3] = await Promise.all([
  deduplicator.dedupe('users', () => api.get('/users')),
  deduplicator.dedupe('users', () => api.get('/users')),
  deduplicator.dedupe('users', () => api.get('/users')),
])
// Only ONE actual request is made!

// Check if request is pending
if (deduplicator.isPending('users')) {
  console.log('Request already in progress')
}
```

#### Request Throttling

```typescript
import { RequestThrottle } from './request-queue'

// Allow 10 requests per second
const throttle = new RequestThrottle(10, 1000)

// Wait for capacity before proceeding
await throttle.acquire()
await api.get('/users')

// Check if can proceed immediately
if (throttle.canProceed()) {
  await api.get('/users')
}

// Get remaining capacity
console.log(throttle.getRemainingCapacity()) // e.g., 7
```

---

### Logging

#### Built-in Loggers

```typescript
import {
  ConsoleLogger,
  SilentLogger,
  BufferedLogger,
  CompositeLogger,
} from './logger'

// Console logger with minimum level
const consoleLogger = new ConsoleLogger({
  minLevel: 'info',
  prefix: '[API]',
})

// Silent logger (no output)
const silentLogger = new SilentLogger()

// Buffered logger (batch logs)
const bufferedLogger = new BufferedLogger({
  maxSize: 100,
  flushFn: async (entries) => {
    await sendToLogServer(entries)
  },
})

// Composite logger (multiple outputs)
const compositeLogger = new CompositeLogger([
  consoleLogger,
  bufferedLogger,
])

// Use with client
const api = createApiClient({
  baseUrl: 'https://api.example.com',
  logger: consoleLogger,
})
```

#### Log Levels

```typescript
type LogLevel = 'debug' | 'info' | 'warn' | 'error'

logger.debug('Detailed info', { data })
logger.info('Request completed', { duration })
logger.warn('Slow response', { duration })
logger.error('Request failed', { error })
```

#### Logging Helpers

```typescript
import {
  formatRequestLog,
  formatResponseLog,
  formatErrorLog,
} from './logger'

// Format request for logging (sanitizes sensitive headers)
const requestLog = formatRequestLog(context)
// { requestId, url, method, headers, meta }

// Format response for logging
const responseLog = formatResponseLog(context)
// { requestId, url, status, duration, cached }

// Format error for logging
const errorLog = formatErrorLog(error, context)
// { requestId, url, errorCode, errorMessage, status, duration, details }
```

---

### Utilities

#### URL Utilities

```typescript
import { buildUrl, parseQueryParams, joinUrls } from './utils'

// Build URL with query params
const url = buildUrl('https://api.example.com', '/users', {
  page: 1,
  limit: 10,
  active: true,
})
// "https://api.example.com/users?page=1&limit=10&active=true"

// Parse query params from URL
const params = parseQueryParams('https://api.example.com/users?page=1')
// { page: '1' }

// Join URL segments
const url = joinUrls('https://api.example.com', 'v1', 'users')
// "https://api.example.com/v1/users"
```

#### Header Utilities

```typescript
import { mergeHeaders, getContentType } from './utils'

// Merge multiple header objects
const headers = mergeHeaders(
  { 'Content-Type': 'application/json' },
  { 'Authorization': 'Bearer token' },
  customHeaders
)

// Get content type from headers
const contentType = getContentType(headers)
// "application/json"
```

#### Body Utilities

```typescript
import { serializeBody, getBodyContentType } from './utils'

// Serialize body for fetch
const body = serializeBody({ name: 'John' })  // JSON string
const body = serializeBody(formData)           // FormData (unchanged)
const body = serializeBody('plain text')       // string (unchanged)

// Get content type for body
const contentType = getBodyContentType({ name: 'John' })  // "application/json"
const contentType = getBodyContentType(formData)          // undefined (let browser set)
const contentType = getBodyContentType('text')            // "text/plain"
```

#### Timeout & Signal Utilities

```typescript
import { createTimeoutSignal, combineSignals } from './utils'

// Create timeout signal
const timeoutSignal = createTimeoutSignal(5000)  // 5 second timeout

// Combine multiple signals
const combinedSignal = combineSignals(
  userAbortController.signal,
  timeoutSignal
)
// Aborts if ANY signal aborts
```

#### Timing Utilities

```typescript
import { measureTime, measureTimeAsync } from './utils'

// Measure sync function
const { result, duration } = measureTime(() => {
  return expensiveCalculation()
})

// Measure async function
const { result, duration } = await measureTimeAsync(async () => {
  return await fetchData()
})
```

#### Debounce & Throttle

```typescript
import { debounce, throttle } from './utils'

// Debounce: wait for pause in calls
const debouncedSearch = debounce((query: string) => {
  api.get(`/search?q=${query}`)
}, 300)

// Throttle: limit call frequency
const throttledScroll = throttle(() => {
  trackScrollPosition()
}, 100)
```

#### Other Utilities

```typescript
import { generateRequestId, isPlainObject, deepMerge } from './utils'

// Generate unique request ID
const id = generateRequestId()  // UUID format

// Check if plain object
isPlainObject({})        // true
isPlainObject([])        // false
isPlainObject(new Date)  // false

// Deep merge objects
const config = deepMerge(defaults, userConfig)
```

---

## Advanced Usage

### Interceptors

Interceptors allow you to transform requests, responses, and errors.

#### Request Interceptors

```typescript
const api = createApiClient({
  baseUrl: 'https://api.example.com',
  interceptors: {
    request: [
      // Add custom header
      (context) => {
        context.options.headers = {
          ...context.options.headers,
          'X-Custom-Header': 'value',
        }
        return context
      },
      
      // Log requests
      (context) => {
        console.log(`Request: ${context.url}`)
        return context
      },
    ],
  },
})
```

#### Response Interceptors

```typescript
const api = createApiClient({
  baseUrl: 'https://api.example.com',
  interceptors: {
    response: [
      // Transform response data
      (context) => {
        if (context.data?.results) {
          context.data = context.data.results
        }
        return context
      },
      
      // Log slow responses
      (context) => {
        if (context.duration > 1000) {
          console.warn(`Slow response: ${context.url} took ${context.duration}ms`)
        }
        return context
      },
    ],
  },
})
```

#### Error Interceptors

```typescript
const api = createApiClient({
  baseUrl: 'https://api.example.com',
  interceptors: {
    error: [
      // Transform error messages
      (error, context) => {
        if (error.code === ApiErrorCode.VALIDATION_ERROR) {
          error.message = 'Please check your input'
        }
        return error
      },
      
      // Report errors
      async (error, context) => {
        await reportError({
          error,
          url: context.url,
          requestId: context.requestId,
        })
        return error
      },
    ],
  },
})
```

---

### Batch Requests

#### Batch Request Manager

```typescript
import { BatchRequestManager } from './batch'

const batchManager = new BatchRequestManager(client, {
  maxBatchSize: 10,      // Max requests per batch
  maxWaitTime: 50,       // Wait time before sending batch (ms)
  batchEndpoint: '/batch', // Server endpoint for batches
})

// Requests are automatically batched
const [users, products, orders] = await Promise.all([
  batchManager.request('/users'),
  batchManager.request('/products'),
  batchManager.request('/orders'),
])
// Sent as single batch request!

// Cancel pending batch
batchManager.cancel()
```

#### Parallel Requests

```typescript
import { parallelRequests } from './batch'

const requests = [
  () => api.get('/users/1'),
  () => api.get('/users/2'),
  () => api.get('/users/3'),
  () => api.get('/users/4'),
  () => api.get('/users/5'),
]

// Execute with concurrency limit
const results = await parallelRequests(requests, {
  concurrency: 3,    // Max 3 concurrent requests
  stopOnError: false, // Continue even if one fails
})
```

#### Sequential Requests

```typescript
import { sequentialRequests } from './batch'

const requests = [
  () => api.post('/step1'),
  () => api.post('/step2'),
  () => api.post('/step3'),
]

const results = await sequentialRequests(requests, {
  stopOnError: true,  // Stop on first error
})
```

#### Race Requests

```typescript
import { raceRequests } from './batch'

// Return first successful response
const fastest = await raceRequests([
  () => api.get('/users', { baseUrl: 'https://api1.example.com' }),
  () => api.get('/users', { baseUrl: 'https://api2.example.com' }),
  () => api.get('/users', { baseUrl: 'https://api3.example.com' }),
])
```

#### Polling

```typescript
import { pollUntil } from './batch'

// Poll until condition is met
const result = await pollUntil(
  () => api.get('/jobs/123'),
  {
    interval: 2000,      // Poll every 2 seconds
    maxAttempts: 30,     // Max 30 attempts
    shouldStop: (response) => {
      return response.data?.status === 'completed'
    },
    onPoll: (response, attempt) => {
      console.log(`Poll attempt ${attempt}: ${response.data?.status}`)
    },
  }
)
```

#### Waterfall Requests

```typescript
import { waterfallRequests } from './batch'

// Chain dependent requests
const result = await waterfallRequests(
  () => api.get<User>('/me'),
  (user) => api.get<Order[]>(`/users/${user.id}/orders`),
  (orders) => api.get<OrderDetails>(`/orders/${orders[0].id}/details`)
)
```

---

### API Builder Pattern

Type-safe API definitions with automatic request building.

#### Resource Pattern

```typescript
import { createResource } from './builder'

interface User {
  id: string
  name: string
  email: string
}

const userResource = createResource<User>(client, {
  basePath: '/users',
})

// All CRUD operations are typed
const users = await userResource.list({ page: 1, limit: 10 })
const user = await userResource.get('123')
const newUser = await userResource.create({ name: 'John', email: 'john@example.com' })
const updated = await userResource.update('123', { name: 'Jane', email: 'jane@example.com' })
const patched = await userResource.patch('123', { name: 'Jane' })
await userResource.delete('123')
```

#### Endpoint Pattern

```typescript
import { createApi, endpoint } from './builder'

const api = createApi(client, {
  // GET endpoints
  getUsers: endpoint.get<void, User[]>('/users'),
  getUser: endpoint.get<{ id: string }, User>(({ id }) => `/users/${id}`),
  
  // POST endpoints
  createUser: endpoint.post<void, User, CreateUserDto>('/users'),
  
  // PUT endpoints
  updateUser: endpoint.put<{ id: string }, User, UpdateUserDto>(
    ({ id }) => `/users/${id}`
  ),
  
  // PATCH endpoints
  patchUser: endpoint.patch<{ id: string }, User, Partial<User>>(
    ({ id }) => `/users/${id}`
  ),
  
  // DELETE endpoints
  deleteUser: endpoint.delete<{ id: string }>(({ id }) => `/users/${id}`),
})

// Usage is fully typed
const users = await api.getUsers()
const user = await api.getUser({ id: '123' })
const newUser = await api.createUser({ name: 'John', email: 'john@example.com' })
await api.deleteUser({ id: '123' })
```

#### API Factory

```typescript
import { createApiFactory } from './builder'

const factory = createApiFactory({
  baseUrl: 'https://api.example.com',
  resources: {
    users: { basePath: '/users' },
    products: { basePath: '/products' },
    orders: { basePath: '/orders' },
  },
})

// Access pre-configured resources
const users = await factory.resources.users.list()
const product = await factory.resources.products.get('123')

// Create additional resources
const customResource = factory.createResource<CustomType>({
  basePath: '/custom',
})

// Create typed API endpoints
const customApi = factory.createApi({
  customEndpoint: endpoint.get('/custom'),
})
```

---

### Reactive State Management

Framework-agnostic state management for queries and mutations.

#### Reactive Store

```typescript
import { ReactiveStore } from './hooks'

const store = new ReactiveStore({ count: 0 })

// Subscribe to changes
const unsubscribe = store.subscribe((state) => {
  console.log('State changed:', state)
})

// Update state
store.setState({ count: 1 })
store.setState((prev) => ({ count: prev.count + 1 }))

// Get current state
console.log(store.getState())

// Unsubscribe
unsubscribe()
```

#### Query Manager

```typescript
import { createApiHooks } from './hooks'

const { client, queryManager, mutationManager } = createApiHooks({
  baseUrl: 'https://api.example.com',
})

// Execute a query
await queryManager.executeQuery(
  'users',  // Query key
  () => client.get<User[]>('/users'),
  {
    staleTime: 5 * 60 * 1000,  // Consider fresh for 5 minutes
    onSuccess: (data) => console.log('Users loaded:', data),
    onError: (error) => console.error('Failed:', error),
  }
)

// Invalidate query (triggers refetch on next access)
queryManager.invalidateQuery('users')

// Invalidate multiple queries
queryManager.invalidateQueries((key) => key.startsWith('user'))

// Remove query from cache
queryManager.removeQuery('users')
```

#### Mutation Manager

```typescript
const { store, mutate, reset } = mutationManager.createMutation(
  (userData: CreateUserDto) => client.post<User>('/users', userData),
  {
    onSuccess: (data, variables) => {
      console.log('User created:', data)
      queryManager.invalidateQuery('users')
    },
    onError: (error, variables) => {
      console.error('Failed to create user:', error)
    },
    onSettled: (data, error, variables) => {
      console.log('Mutation completed')
    },
  }
)

// Subscribe to mutation state
store.subscribe((state) => {
  console.log('Mutation state:', state.status)  // 'idle' | 'pending' | 'success' | 'error'
})

// Execute mutation
const response = await mutate({ name: 'John', email: 'john@example.com' })

// Reset mutation state
reset()
```

#### Typed API with Transforms

```typescript
import { createTypedApi } from './hooks'

const api = createTypedApi(client, {
  getUsers: {
    url: '/users',
    method: 'GET',
    transformResponse: (data) => data.results,
  },
  createUser: {
    url: '/users',
    method: 'POST',
    transformRequest: (data) => ({ user: data }),
    transformResponse: (data) => data.user,
  },
})

const users = await api.getUsers()
const newUser = await api.createUser({ name: 'John' })
```

---

## Examples

### Complete Application Setup

```typescript
import {
  ApiClient,
  ConsoleLogger,
  MemoryCache,
  ApiErrorCode,
} from './index'

// Create configured client
const client = new ApiClient({
  baseUrl: process.env.API_URL || 'https://api.example.com',
  defaultTimeout: 15000,
  
  // Authentication
  getToken: async () => {
    return localStorage.getItem('accessToken') || undefined
  },
  onUnauthorized: async () => {
    // Try to refresh token
    const refreshToken = localStorage.getItem('refreshToken')
    if (refreshToken) {
      try {
        const response = await fetch('/auth/refresh', {
          method: 'POST',
          body: JSON.stringify({ refreshToken }),
        })
        const data = await response.json()
        localStorage.setItem('accessToken', data.accessToken)
        return // Token refreshed, retry will happen
      } catch {
        // Refresh failed
      }
    }
    // Redirect to login
    window.location.href = '/login'
  },
  
  // Retry configuration
  retry: {
    maxRetries: 3,
    baseDelay: 1000,
    maxDelay: 10000,
  },
  
  // Cache configuration
  cache: {
    ttl: 5 * 60 * 1000,  // 5 minutes
    staleWhileRevalidate: true,
  },
  
  // Logging
  logger: new ConsoleLogger({ minLevel: 'info' }),
  
  // Interceptors
  interceptors: {
    request: [
      (context) => {
        // Add request timestamp
        context.meta.sentAt = new Date().toISOString()
        return context
      },
    ],
    response: [
      (context) => {
        // Log slow requests
        if (context.duration > 2000) {
          console.warn(`Slow request: ${context.url} (${context.duration}ms)`)
        }
        return context
      },
    ],
    error: [
      async (error, context) => {
        // Report errors to monitoring service
        if (error.code === ApiErrorCode.SERVER_ERROR) {
          await reportToSentry({
            error,
            url: context.url,
            requestId: context.requestId,
          })
        }
        return error
      },
    ],
  },
})

export default client
```

### React Integration Example

```typescript
// api.ts
import { createApiHooks } from './hooks'
import { createResource, endpoint, createApi } from './builder'

export const { client, queryManager, mutationManager } = createApiHooks({
  baseUrl: 'https://api.example.com',
})

// Define resources
export const userResource = createResource<User>(client, {
  basePath: '/users',
})

// Define API endpoints
export const api = createApi(client, {
  login: endpoint.post<void, AuthResponse, LoginDto>('/auth/login'),
  logout: endpoint.post<void, void>('/auth/logout'),
  getProfile: endpoint.get<void, User>('/me'),
})

// hooks/useUsers.ts
export function useUsers() {
  const [state, setState] = useState({ data: null, loading: true, error: null })
  
  useEffect(() => {
    const entry = queryManager.getOrCreateQuery('users', () => userResource.list())
    
    const unsubscribe = entry.store.subscribe((queryState) => {
      setState({
        data: queryState.data,
        loading: queryState.status === 'loading',
        error: queryState.error,
      })
    })
    
    queryManager.executeQuery('users', () => userResource.list())
    
    return unsubscribe
  }, [])
  
  return state
}

// hooks/useCreateUser.ts
export function useCreateUser() {
  const [state, setState] = useState({ loading: false, error: null })
  
  const { mutate } = mutationManager.createMutation(
    (data: CreateUserDto) => userResource.create(data),
    {
      onSuccess: () => {
        queryManager.invalidateQuery('users')
      },
    }
  )
  
  return {
    createUser: mutate,
    ...state,
  }
}
```

### Error Boundary Pattern

```typescript
async function fetchWithErrorHandling<T>(
  request: () => Promise<ApiResponse<T>>,
  options?: {
    onUnauthorized?: () => void
    onNotFound?: () => void
    onValidationError?: (details: unknown) => void
    onServerError?: () => void
  }
): Promise<T> {
  const response = await request()
  
  if (response.ok && response.data) {
    return response.data
  }
  
  switch (response.error?.code) {
    case ApiErrorCode.UNAUTHORIZED:
      options?.onUnauthorized?.()
      break
    case ApiErrorCode.NOT_FOUND:
      options?.onNotFound?.()
      break
    case ApiErrorCode.VALIDATION_ERROR:
      options?.onValidationError?.(response.error.details)
      break
    case ApiErrorCode.SERVER_ERROR:
    case ApiErrorCode.SERVICE_UNAVAILABLE:
      options?.onServerError?.()
      break
  }
  
  throw new ApiClientError(response.error!)
}

// Usage
try {
  const user = await fetchWithErrorHandling(
    () => client.get<User>('/users/1'),
    {
      onUnauthorized: () => redirectToLogin(),
      onNotFound: () => showNotFound(),
      onValidationError: (details) => showErrors(details),
      onServerError: () => showServerError(),
    }
  )
} catch (error) {
  // Handle unexpected errors
}
```

---

## File Structure

```
frontend/
├── index.ts           # Main exports
├── api-client.ts      # Core ApiClient class
├── types.ts           # TypeScript type definitions
├── errors.ts          # Error handling utilities
├── cache.ts           # Caching implementations
├── retry.ts           # Retry strategies
├── circuit-breaker.ts # Circuit breaker pattern
├── request-queue.ts   # Request queue & deduplication
├── logger.ts          # Logging utilities
├── utils.ts           # General utilities
├── hooks.ts           # Reactive state management
├── batch.ts           # Batch request utilities
└── builder.ts         # API builder pattern
```

---

## License

MIT
