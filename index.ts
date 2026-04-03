// -------------------- MAIN EXPORTS --------------------

// Core client
export { ApiClient, createApiClient } from './api-client'

// Types
export {
  // Core types
  HttpMethod,
  RequestPriority,
  ApiRequestOptions,
  ApiResponse,
  ApiClientConfig,
  
  // Error types
  ApiErrorCode,
  ApiError,
  
  // Configuration types
  RetryConfig,
  CacheConfig,
  CircuitBreakerConfig,
  CircuitState,
  
  // Interceptor types
  RequestContext,
  ResponseContext,
  RequestInterceptor,
  ResponseInterceptor,
  ErrorInterceptor,
  
  // Cache types
  CacheEntry,
  CacheStorage,
  
  // Queue types
  QueuedRequest,
  RequestQueueInterface,
  
  // Logger types
  Logger,
  LogLevel,
  
  // Batch types
  BatchConfig,
  BatchRequest,
  BatchResponse,
} from './types'

// Errors
export {
  createApiError,
  ApiClientError,
  getErrorCodeFromStatus,
  isNetworkError,
  isAbortError,
  isTimeoutError,
  isRetryableError,
  extractErrorMessage,
  extractErrorDetails,
} from './errors'

// Cache
export {
  MemoryCache,
  LRUCache,
  SessionStorageCache,
  generateCacheKey,
} from './cache'

// Retry
export {
  executeWithRetry,
  withRetry,
  calculateExponentialBackoff,
  calculateLinearBackoff,
  calculateConstantBackoff,
  DEFAULT_RETRY_CONFIG,
  DefaultRetryPolicy,
  AggressiveRetryPolicy,
  NoRetryPolicy,
} from './retry'

// Circuit Breaker
export {
  CircuitBreaker,
  CircuitBreakerRegistry,
} from './circuit-breaker'

// Request Queue
export {
  RequestQueue,
  RequestDeduplicator,
  RequestThrottle,
} from './request-queue'

// Logger
export {
  ConsoleLogger,
  SilentLogger,
  BufferedLogger,
  CompositeLogger,
  formatRequestLog,
  formatResponseLog,
  formatErrorLog,
} from './logger'

// Utilities
export {
  generateRequestId,
  buildUrl,
  parseQueryParams,
  joinUrls,
  mergeHeaders,
  getContentType,
  serializeBody,
  getBodyContentType,
  createTimeoutSignal,
  combineSignals,
  measureTime,
  measureTimeAsync,
  debounce,
  throttle,
  isPlainObject,
  deepMerge,
} from './utils'
