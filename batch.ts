import { ApiClient } from './api-client'
import { ApiRequestOptions, ApiResponse, HttpMethod, BatchRequest, BatchResponse, ApiErrorCode } from './types'
import { generateRequestId } from './utils'

// -------------------- BATCH REQUEST MANAGER --------------------

interface BatchOptions {
  maxBatchSize?: number
  maxWaitTime?: number
  batchEndpoint?: string
}

interface PendingRequest<T> {
  id: string
  url: string
  method: HttpMethod
  body?: unknown
  headers?: Record<string, string>
  resolve: (response: ApiResponse<T>) => void
  reject: (error: Error) => void
}

export class BatchRequestManager {
  private client: ApiClient
  private pendingRequests: PendingRequest<unknown>[] = []
  private batchTimer: ReturnType<typeof setTimeout> | null = null
  private options: Required<BatchOptions>

  constructor(client: ApiClient, options: BatchOptions = {}) {
    this.client = client
    this.options = {
      maxBatchSize: options.maxBatchSize ?? 10,
      maxWaitTime: options.maxWaitTime ?? 50,
      batchEndpoint: options.batchEndpoint ?? '/batch',
    }
  }

  async request<T>(
    url: string,
    options: ApiRequestOptions = {}
  ): Promise<ApiResponse<T>> {
    return new Promise((resolve, reject) => {
      const request: PendingRequest<T> = {
        id: generateRequestId(),
        url,
        method: options.method ?? 'GET',
        body: options.body,
        headers: options.headers,
        resolve: resolve as (response: ApiResponse<unknown>) => void,
        reject,
      }

      this.pendingRequests.push(request as unknown as PendingRequest<unknown>)

      // Check if batch is full
      if (this.pendingRequests.length >= this.options.maxBatchSize) {
        this.flush()
      } else if (!this.batchTimer) {
        // Start timer for batch window
        this.batchTimer = setTimeout(() => {
          this.flush()
        }, this.options.maxWaitTime)
      }
    })
  }

  private async flush(): Promise<void> {
    if (this.batchTimer) {
      clearTimeout(this.batchTimer)
      this.batchTimer = null
    }

    if (this.pendingRequests.length === 0) return

    const requests = this.pendingRequests.splice(0, this.options.maxBatchSize)
    const batchPayload: BatchRequest[] = requests.map(r => ({
      id: r.id,
      url: r.url,
      method: r.method,
      body: r.body,
      headers: r.headers,
    }))

    try {
      const response = await this.client.post<BatchResponse[]>(
        this.options.batchEndpoint,
        { requests: batchPayload }
      )

      if (response.ok && response.data) {
        const responseMap = new Map(
          response.data.map(r => [r.id, r])
        )

        for (const request of requests) {
          const result = responseMap.get(request.id)
          if (result) {
            request.resolve({
              ok: result.status >= 200 && result.status < 300,
              status: result.status,
              data: result.data,
              error: result.error ? {
                code: ApiErrorCode.UNKNOWN,
                message: result.error,
                status: result.status,
                timestamp: Date.now(),
              } : null,
              raw: null,
              cached: false,
              duration: response.duration,
              requestId: request.id,
            })
          } else {
            request.reject(new Error(`No response for request ${request.id}`))
          }
        }
      } else {
        // Batch request failed, reject all
        for (const request of requests) {
          request.reject(new Error('Batch request failed'))
        }
      }
    } catch (error) {
      // Reject all pending requests
      for (const request of requests) {
        request.reject(error as Error)
      }
    }
  }

  cancel(): void {
    if (this.batchTimer) {
      clearTimeout(this.batchTimer)
      this.batchTimer = null
    }
    
    for (const request of this.pendingRequests) {
      request.reject(new Error('Batch cancelled'))
    }
    this.pendingRequests = []
  }
}

// -------------------- PARALLEL REQUEST HELPER --------------------

export interface ParallelRequestOptions {
  concurrency?: number
  stopOnError?: boolean
}

export async function parallelRequests<T>(
  requests: Array<() => Promise<ApiResponse<T>>>,
  options: ParallelRequestOptions = {}
): Promise<ApiResponse<T>[]> {
  const { concurrency = 5, stopOnError = false } = options
  const results: ApiResponse<T>[] = []
  const queue = [...requests]
  let hasError = false

  const executeNext = async (): Promise<void> => {
    while (queue.length > 0 && (!stopOnError || !hasError)) {
      const request = queue.shift()!
      try {
        const response = await request()
        results.push(response)
        if (!response.ok) {
          hasError = true
        }
      } catch (error) {
        hasError = true
        throw error
      }
    }
  }

  const workers = Array(Math.min(concurrency, requests.length))
    .fill(null)
    .map(() => executeNext())

  await Promise.all(workers)
  return results
}

// -------------------- SEQUENTIAL REQUEST HELPER --------------------

export async function sequentialRequests<T>(
  requests: Array<() => Promise<ApiResponse<T>>>,
  options: { stopOnError?: boolean } = {}
): Promise<ApiResponse<T>[]> {
  const { stopOnError = false } = options
  const results: ApiResponse<T>[] = []

  for (const request of requests) {
    const response = await request()
    results.push(response)
    
    if (!response.ok && stopOnError) {
      break
    }
  }

  return results
}

// -------------------- RACE REQUEST HELPER --------------------

export async function raceRequests<T>(
  requests: Array<() => Promise<ApiResponse<T>>>
): Promise<ApiResponse<T>> {
  const abortControllers = requests.map(() => new AbortController())
  
  try {
    const response = await Promise.race(
      requests.map((request, index) => 
        request().then(response => {
          // Cancel other requests
          abortControllers.forEach((controller, i) => {
            if (i !== index) controller.abort()
          })
          return response
        })
      )
    )
    return response
  } catch (error) {
    // Cancel all requests on error
    abortControllers.forEach(controller => controller.abort())
    throw error
  }
}

// -------------------- POLLING HELPER --------------------

export interface PollingOptions<T> {
  interval: number
  maxAttempts?: number
  shouldStop?: (response: ApiResponse<T>) => boolean
  onPoll?: (response: ApiResponse<T>, attempt: number) => void
}

export async function pollUntil<T>(
  request: () => Promise<ApiResponse<T>>,
  options: PollingOptions<T>
): Promise<ApiResponse<T>> {
  const { interval, maxAttempts = Infinity, shouldStop, onPoll } = options
  let attempt = 0

  while (attempt < maxAttempts) {
    const response = await request()
    attempt++
    
    onPoll?.(response, attempt)

    if (shouldStop?.(response) ?? response.ok) {
      return response
    }

    if (attempt < maxAttempts) {
      await sleep(interval)
    }
  }

  throw new Error('Polling exceeded max attempts')
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

// -------------------- WATERFALL REQUEST HELPER --------------------

type WaterfallStep<TInput, TOutput> = (
  input: TInput
) => Promise<ApiResponse<TOutput>>

export async function waterfallRequests<T1, T2>(
  step1: () => Promise<ApiResponse<T1>>,
  step2: WaterfallStep<T1, T2>
): Promise<ApiResponse<T2>>
export async function waterfallRequests<T1, T2, T3>(
  step1: () => Promise<ApiResponse<T1>>,
  step2: WaterfallStep<T1, T2>,
  step3: WaterfallStep<T2, T3>
): Promise<ApiResponse<T3>>
export async function waterfallRequests<T1, T2, T3, T4>(
  step1: () => Promise<ApiResponse<T1>>,
  step2: WaterfallStep<T1, T2>,
  step3: WaterfallStep<T2, T3>,
  step4: WaterfallStep<T3, T4>
): Promise<ApiResponse<T4>>
export async function waterfallRequests(
  ...steps: Array<(input?: unknown) => Promise<ApiResponse<unknown>>>
): Promise<ApiResponse<unknown>> {
  let result: ApiResponse<unknown> | null = null

  for (const step of steps) {
    result = await step(result?.data)
    if (!result.ok) {
      return result
    }
  }

  return result!
}
