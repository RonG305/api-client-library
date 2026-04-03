import { ApiResponse, QueuedRequest, RequestPriority, ApiError, ApiErrorCode } from './types'

// -------------------- PRIORITY VALUES --------------------

const PRIORITY_VALUES: Record<RequestPriority, number> = {
  high: 3,
  normal: 2,
  low: 1,
}

// -------------------- REQUEST QUEUE --------------------

export class RequestQueue {
  private queue: QueuedRequest[] = []
  private inFlight = new Map<string, QueuedRequest>()
  private isPaused = false
  private maxConcurrent: number
  private onProcess: <T>(request: QueuedRequest<T>) => Promise<ApiResponse<T>>

  constructor(options: {
    maxConcurrent?: number
    onProcess: <T>(request: QueuedRequest<T>) => Promise<ApiResponse<T>>
  }) {
    this.maxConcurrent = options.maxConcurrent ?? 6
    this.onProcess = options.onProcess
  }

  add<T>(
    request: Omit<QueuedRequest<T>, 'resolve' | 'reject' | 'abortController'>
  ): Promise<ApiResponse<T>> {
    return new Promise((resolve, reject) => {
      const abortController = new AbortController()
      
      const queuedRequest: QueuedRequest<T> = {
        ...request,
        resolve,
        reject,
        abortController,
      }

      this.insertByPriority(queuedRequest as QueuedRequest)
      this.processQueue()
    })
  }

  cancel(id: string): boolean {
    // Cancel from queue
    const queueIndex = this.queue.findIndex(r => r.id === id)
    if (queueIndex !== -1) {
      const request = this.queue[queueIndex]
      request.abortController.abort()
      request.reject(this.createAbortError(id))
      this.queue.splice(queueIndex, 1)
      return true
    }

    // Cancel in-flight request
    const inFlightRequest = this.inFlight.get(id)
    if (inFlightRequest) {
      inFlightRequest.abortController.abort()
      return true
    }

    return false
  }

  cancelAll(): void {
    // Cancel queued requests
    for (const request of this.queue) {
      request.abortController.abort()
      request.reject(this.createAbortError(request.id))
    }
    this.queue = []

    // Cancel in-flight requests
    for (const request of this.inFlight.values()) {
      request.abortController.abort()
    }
  }

  pause(): void {
    this.isPaused = true
  }

  resume(): void {
    this.isPaused = false
    this.processQueue()
  }

  getSize(): number {
    return this.queue.length
  }

  getInFlightCount(): number {
    return this.inFlight.size
  }

  getPendingRequests(): Array<{
    id: string
    url: string
    priority: RequestPriority
  }> {
    return this.queue.map(r => ({
      id: r.id,
      url: r.url,
      priority: r.priority,
    }))
  }

  private insertByPriority(request: QueuedRequest): void {
    const priorityValue = PRIORITY_VALUES[request.priority]
    
    // Find insertion point (maintain priority order, FIFO within same priority)
    let insertIndex = this.queue.length
    for (let i = 0; i < this.queue.length; i++) {
      if (PRIORITY_VALUES[this.queue[i].priority] < priorityValue) {
        insertIndex = i
        break
      }
    }
    
    this.queue.splice(insertIndex, 0, request)
  }

  private async processQueue(): Promise<void> {
    if (this.isPaused) return

    while (
      this.queue.length > 0 &&
      this.inFlight.size < this.maxConcurrent
    ) {
      const request = this.queue.shift()!
      this.inFlight.set(request.id, request)
      
      this.executeRequest(request)
    }
  }

  private async executeRequest<T>(request: QueuedRequest<T>): Promise<void> {
    try {
      const response = await this.onProcess(request)
      request.resolve(response)
    } catch (error) {
      request.reject(error as ApiError)
    } finally {
      this.inFlight.delete(request.id)
      this.processQueue()
    }
  }

  private createAbortError(requestId: string): ApiError {
    return {
      code: ApiErrorCode.ABORT,
      message: 'Request was cancelled',
      status: 0,
      timestamp: Date.now(),
      requestId,
    }
  }
}

// -------------------- DEDUPLICATION --------------------

export class RequestDeduplicator {
  private pending = new Map<string, Promise<unknown>>()

  async dedupe<T>(
    key: string,
    fn: () => Promise<T>
  ): Promise<T> {
    // Check if there's already a pending request with this key
    const existing = this.pending.get(key)
    if (existing) {
      return existing as Promise<T>
    }

    // Create new request
    const promise = fn().finally(() => {
      this.pending.delete(key)
    })

    this.pending.set(key, promise)
    return promise
  }

  isPending(key: string): boolean {
    return this.pending.has(key)
  }

  getPendingCount(): number {
    return this.pending.size
  }

  clear(): void {
    this.pending.clear()
  }
}

// -------------------- THROTTLE --------------------

export class RequestThrottle {
  private timestamps: number[] = []
  private limit: number
  private windowMs: number

  constructor(limit: number, windowMs: number) {
    this.limit = limit
    this.windowMs = windowMs
  }

  async acquire(): Promise<void> {
    const now = Date.now()
    
    // Remove old timestamps
    this.timestamps = this.timestamps.filter(t => now - t < this.windowMs)
    
    if (this.timestamps.length >= this.limit) {
      // Wait until the oldest request expires
      const waitTime = this.timestamps[0] + this.windowMs - now
      await this.sleep(waitTime)
      return this.acquire()
    }
    
    this.timestamps.push(now)
  }

  canProceed(): boolean {
    const now = Date.now()
    this.timestamps = this.timestamps.filter(t => now - t < this.windowMs)
    return this.timestamps.length < this.limit
  }

  getRemainingCapacity(): number {
    const now = Date.now()
    this.timestamps = this.timestamps.filter(t => now - t < this.windowMs)
    return Math.max(0, this.limit - this.timestamps.length)
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
  }
}
