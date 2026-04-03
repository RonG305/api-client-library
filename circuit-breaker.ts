import { CircuitBreakerConfig, CircuitState, ApiError, ApiErrorCode } from './types'

// -------------------- DEFAULT CONFIG --------------------

const DEFAULT_CONFIG: CircuitBreakerConfig = {
  failureThreshold: 5,
  successThreshold: 3,
  timeout: 30000, // 30 seconds
}

// -------------------- CIRCUIT BREAKER --------------------

export class CircuitBreaker {
  private state: CircuitState = CircuitState.CLOSED
  private failures = 0
  private successes = 0
  private lastFailureTime = 0
  private config: CircuitBreakerConfig

  constructor(config: Partial<CircuitBreakerConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config }
  }

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    if (!this.canExecute()) {
      throw this.createCircuitOpenError()
    }

    try {
      const result = await fn()
      this.onSuccess()
      return result
    } catch (error) {
      this.onFailure()
      throw error
    }
  }

  canExecute(): boolean {
    switch (this.state) {
      case CircuitState.CLOSED:
        return true
      
      case CircuitState.OPEN:
        // Check if timeout has passed
        if (Date.now() - this.lastFailureTime >= this.config.timeout) {
          this.transitionTo(CircuitState.HALF_OPEN)
          return true
        }
        return false
      
      case CircuitState.HALF_OPEN:
        return true
      
      default:
        return false
    }
  }

  onSuccess(): void {
    switch (this.state) {
      case CircuitState.HALF_OPEN:
        this.successes++
        if (this.successes >= this.config.successThreshold) {
          this.reset()
        }
        break
      
      case CircuitState.CLOSED:
        // Reset failure count on success
        this.failures = 0
        break
    }
  }

  onFailure(): void {
    this.failures++
    this.lastFailureTime = Date.now()

    switch (this.state) {
      case CircuitState.HALF_OPEN:
        // Immediately open circuit on failure in half-open state
        this.transitionTo(CircuitState.OPEN)
        break
      
      case CircuitState.CLOSED:
        if (this.failures >= this.config.failureThreshold) {
          this.transitionTo(CircuitState.OPEN)
        }
        break
    }
  }

  reset(): void {
    this.failures = 0
    this.successes = 0
    this.transitionTo(CircuitState.CLOSED)
  }

  forceOpen(): void {
    this.transitionTo(CircuitState.OPEN)
    this.lastFailureTime = Date.now()
  }

  getState(): CircuitState {
    return this.state
  }

  getStats(): {
    state: CircuitState
    failures: number
    successes: number
    lastFailureTime: number
  } {
    return {
      state: this.state,
      failures: this.failures,
      successes: this.successes,
      lastFailureTime: this.lastFailureTime,
    }
  }

  private transitionTo(newState: CircuitState): void {
    if (this.state === newState) return
    
    const oldState = this.state
    this.state = newState
    
    if (newState === CircuitState.CLOSED) {
      this.failures = 0
      this.successes = 0
    } else if (newState === CircuitState.HALF_OPEN) {
      this.successes = 0
    }

    this.config.onStateChange?.(newState)
    
    // Debug logging
    console.debug(`Circuit breaker: ${oldState} -> ${newState}`)
  }

  private createCircuitOpenError(): ApiError {
    return {
      code: ApiErrorCode.SERVICE_UNAVAILABLE,
      message: 'Circuit breaker is open',
      status: 503,
      timestamp: Date.now(),
      details: {
        circuitState: this.state,
        failureCount: this.failures,
        timeUntilRetry: Math.max(
          0,
          this.config.timeout - (Date.now() - this.lastFailureTime)
        ),
      },
    }
  }
}

// -------------------- CIRCUIT BREAKER REGISTRY --------------------

export class CircuitBreakerRegistry {
  private breakers = new Map<string, CircuitBreaker>()
  private defaultConfig: Partial<CircuitBreakerConfig>

  constructor(defaultConfig: Partial<CircuitBreakerConfig> = {}) {
    this.defaultConfig = defaultConfig
  }

  get(key: string, config?: Partial<CircuitBreakerConfig>): CircuitBreaker {
    if (!this.breakers.has(key)) {
      this.breakers.set(
        key,
        new CircuitBreaker({ ...this.defaultConfig, ...config })
      )
    }
    return this.breakers.get(key)!
  }

  remove(key: string): boolean {
    return this.breakers.delete(key)
  }

  reset(key: string): void {
    this.breakers.get(key)?.reset()
  }

  resetAll(): void {
    for (const breaker of this.breakers.values()) {
      breaker.reset()
    }
  }

  getAll(): Map<string, CircuitBreaker> {
    return new Map(this.breakers)
  }

  getStats(): Record<string, ReturnType<CircuitBreaker['getStats']>> {
    const stats: Record<string, ReturnType<CircuitBreaker['getStats']>> = {}
    for (const [key, breaker] of this.breakers) {
      stats[key] = breaker.getStats()
    }
    return stats
  }
}
