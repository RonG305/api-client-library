import { ApiError, RetryConfig } from './types'
import { isRetryableError } from './errors'

// -------------------- DEFAULT CONFIG --------------------

export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxRetries: 3,
  baseDelay: 1000,
  maxDelay: 30000,
  shouldRetry: isRetryableError,
}

// -------------------- DELAY STRATEGIES --------------------

export function calculateExponentialBackoff(
  attempt: number,
  baseDelay: number,
  maxDelay: number
): number {
  // Exponential backoff: baseDelay * 2^attempt
  const delay = baseDelay * Math.pow(2, attempt)
  
  // Add jitter (±25%) to prevent thundering herd
  const jitter = delay * 0.25 * (Math.random() * 2 - 1)
  
  return Math.min(delay + jitter, maxDelay)
}

export function calculateLinearBackoff(
  attempt: number,
  baseDelay: number,
  maxDelay: number
): number {
  const delay = baseDelay * (attempt + 1)
  return Math.min(delay, maxDelay)
}

export function calculateConstantBackoff(baseDelay: number): number {
  return baseDelay
}

// -------------------- RETRY EXECUTOR --------------------

export interface RetryExecutorOptions<T> {
  fn: () => Promise<T>
  config: RetryConfig
  shouldAbort?: () => boolean
  onAttempt?: (attempt: number) => void
}

export async function executeWithRetry<T>(
  options: RetryExecutorOptions<T>
): Promise<T> {
  const { fn, config, shouldAbort, onAttempt } = options
  let lastError: ApiError | null = null

  for (let attempt = 0; attempt <= config.maxRetries; attempt++) {
    // Check if we should abort
    if (shouldAbort?.()) {
      throw lastError ?? new Error('Aborted')
    }

    onAttempt?.(attempt)

    try {
      return await fn()
    } catch (error) {
      lastError = error as ApiError

      // Check if we should retry
      const canRetry =
        attempt < config.maxRetries &&
        config.shouldRetry?.(lastError, attempt) !== false

      if (!canRetry) {
        throw lastError
      }

      // Notify retry callback
      config.onRetry?.(lastError, attempt)

      // Wait before retry
      const delay = calculateExponentialBackoff(
        attempt,
        config.baseDelay,
        config.maxDelay
      )
      
      await sleep(delay)
    }
  }

  throw lastError ?? new Error('Max retries exceeded')
}

// -------------------- RETRY DECORATOR --------------------

export function withRetry<T extends (...args: unknown[]) => Promise<unknown>>(
  fn: T,
  config: Partial<RetryConfig> = {}
): T {
  const finalConfig = { ...DEFAULT_RETRY_CONFIG, ...config }

  return (async (...args: Parameters<T>) => {
    return executeWithRetry({
      fn: () => fn(...args),
      config: finalConfig,
    })
  }) as T
}

// -------------------- UTILITIES --------------------

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// -------------------- RETRY POLICY --------------------

export interface RetryPolicy {
  shouldRetry(error: ApiError, attempt: number): boolean
  getDelay(attempt: number): number
}

export class DefaultRetryPolicy implements RetryPolicy {
  constructor(private config: RetryConfig = DEFAULT_RETRY_CONFIG) {}

  shouldRetry(error: ApiError, attempt: number): boolean {
    if (attempt >= this.config.maxRetries) return false
    return this.config.shouldRetry?.(error, attempt) ?? isRetryableError(error)
  }

  getDelay(attempt: number): number {
    return calculateExponentialBackoff(
      attempt,
      this.config.baseDelay,
      this.config.maxDelay
    )
  }
}

export class AggressiveRetryPolicy implements RetryPolicy {
  constructor(
    private maxRetries: number = 5,
    private baseDelay: number = 500
  ) {}

  shouldRetry(error: ApiError, attempt: number): boolean {
    // Retry everything except client errors (4xx except 429)
    if (attempt >= this.maxRetries) return false
    if (error.status >= 400 && error.status < 500 && error.status !== 429) {
      return false
    }
    return true
  }

  getDelay(attempt: number): number {
    return calculateExponentialBackoff(attempt, this.baseDelay, 60000)
  }
}

export class NoRetryPolicy implements RetryPolicy {
  shouldRetry(): boolean {
    return false
  }

  getDelay(): number {
    return 0
  }
}
