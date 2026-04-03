import { ApiError, ApiErrorCode } from './types'

// -------------------- ERROR FACTORY --------------------

export function createApiError(
  code: ApiErrorCode,
  message: string,
  status: number,
  options?: {
    details?: Record<string, unknown>
    originalError?: unknown
    requestId?: string
  }
): ApiError {
  return {
    code,
    message,
    status,
    details: options?.details,
    originalError: options?.originalError,
    requestId: options?.requestId,
    timestamp: Date.now(),
  }
}

// -------------------- ERROR CLASS --------------------

export class ApiClientError extends Error {
  readonly apiError: ApiError

  constructor(apiError: ApiError) {
    super(apiError.message)
    this.name = 'ApiClientError'
    this.apiError = apiError
    
    // Maintains proper stack trace in V8 engines
    const ErrorWithCapture = Error as ErrorConstructor & {
      captureStackTrace?: (thisArg: Error, func: Function) => void
    }
    if (ErrorWithCapture.captureStackTrace) {
      ErrorWithCapture.captureStackTrace(this, ApiClientError)
    }
  }

  get code(): ApiErrorCode {
    return this.apiError.code
  }

  get status(): number {
    return this.apiError.status
  }

  get details(): Record<string, unknown> | undefined {
    return this.apiError.details
  }

  get requestId(): string | undefined {
    return this.apiError.requestId
  }

  toJSON(): ApiError {
    return this.apiError
  }
}

// -------------------- ERROR MAPPING --------------------

const STATUS_TO_ERROR_CODE: Record<number, ApiErrorCode> = {
  400: ApiErrorCode.VALIDATION_ERROR,
  401: ApiErrorCode.UNAUTHORIZED,
  403: ApiErrorCode.FORBIDDEN,
  404: ApiErrorCode.NOT_FOUND,
  429: ApiErrorCode.RATE_LIMITED,
  500: ApiErrorCode.SERVER_ERROR,
  502: ApiErrorCode.SERVICE_UNAVAILABLE,
  503: ApiErrorCode.SERVICE_UNAVAILABLE,
  504: ApiErrorCode.TIMEOUT,
}

export function getErrorCodeFromStatus(status: number): ApiErrorCode {
  if (status >= 500) {
    return STATUS_TO_ERROR_CODE[status] ?? ApiErrorCode.SERVER_ERROR
  }
  if (status >= 400) {
    return STATUS_TO_ERROR_CODE[status] ?? ApiErrorCode.UNKNOWN
  }
  return ApiErrorCode.UNKNOWN
}

// -------------------- ERROR DETECTION --------------------

export function isNetworkError(error: unknown): boolean {
  if (error instanceof TypeError) {
    const message = error.message.toLowerCase()
    return (
      message.includes('network') ||
      message.includes('failed to fetch') ||
      message.includes('load failed')
    )
  }
  return false
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export function isTimeoutError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === 'TimeoutError' || error.message.includes('timeout'))
  )
}

// -------------------- ERROR FROM RESPONSE --------------------

export function extractErrorMessage(parsed: unknown): string {
  if (!parsed) return 'Unknown error'
  if (typeof parsed === 'string') return parsed

  if (typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>
    
    // Common error message fields
    const messageFields = ['detail', 'message', 'error', 'errors', 'msg']
    for (const field of messageFields) {
      if (typeof obj[field] === 'string') {
        return obj[field] as string
      }
      if (Array.isArray(obj[field]) && obj[field].length > 0) {
        const first = obj[field][0]
        if (typeof first === 'string') return first
        if (typeof first === 'object' && 'message' in first) {
          return String(first.message)
        }
      }
    }
  }

  return 'Request failed'
}

export function extractErrorDetails(parsed: unknown): Record<string, unknown> | undefined {
  if (!parsed || typeof parsed !== 'object') return undefined
  
  const obj = parsed as Record<string, unknown>
  const details: Record<string, unknown> = {}
  
  // Extract validation errors
  if (obj.errors && typeof obj.errors === 'object') {
    details.validation = obj.errors
  }
  
  // Extract additional fields
  const skipFields = ['message', 'error', 'detail', 'msg']
  for (const [key, value] of Object.entries(obj)) {
    if (!skipFields.includes(key) && value !== undefined) {
      details[key] = value
    }
  }
  
  return Object.keys(details).length > 0 ? details : undefined
}

// -------------------- RETRYABLE ERRORS --------------------

const RETRYABLE_ERROR_CODES = new Set([
  ApiErrorCode.NETWORK_ERROR,
  ApiErrorCode.TIMEOUT,
  ApiErrorCode.SERVICE_UNAVAILABLE,
  ApiErrorCode.RATE_LIMITED,
])

const RETRYABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504])

export function isRetryableError(error: ApiError): boolean {
  if (RETRYABLE_ERROR_CODES.has(error.code)) {
    return true
  }
  return RETRYABLE_STATUS_CODES.has(error.status)
}
