// -------------------- ID GENERATION --------------------

export function generateRequestId(): string {
  // Use crypto if available, otherwise fallback to Math.random
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

// -------------------- URL UTILITIES --------------------

export function buildUrl(
  base: string,
  path: string,
  params?: Record<string, string | number | boolean | undefined>
): string {
  // Normalize base URL (remove trailing slash)
  const normalizedBase = base.replace(/\/+$/, '')
  
  // Normalize path (ensure leading slash)
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  
  const url = new URL(normalizedBase + normalizedPath)
  
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) {
        url.searchParams.append(key, String(value))
      }
    }
  }
  
  return url.toString()
}

export function parseQueryParams(url: string): Record<string, string> {
  const params: Record<string, string> = {}
  const urlObj = new URL(url)
  
  for (const [key, value] of urlObj.searchParams) {
    params[key] = value
  }
  
  return params
}

export function joinUrls(...parts: string[]): string {
  return parts
    .map((part, index) => {
      if (index === 0) {
        return part.replace(/\/+$/, '')
      }
      return part.replace(/^\/+/, '').replace(/\/+$/, '')
    })
    .filter(Boolean)
    .join('/')
}

// -------------------- HEADER UTILITIES --------------------

export function mergeHeaders(
  ...headerSets: (Record<string, string> | undefined)[]
): Record<string, string> {
  const result: Record<string, string> = {}
  
  for (const headers of headerSets) {
    if (headers) {
      for (const [key, value] of Object.entries(headers)) {
        // Normalize header keys to lowercase for consistency
        result[key] = value
      }
    }
  }
  
  return result
}

export function getContentType(headers?: Record<string, string>): string | undefined {
  if (!headers) return undefined
  
  // Headers are case-insensitive
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === 'content-type') {
      return value
    }
  }
  
  return undefined
}

// -------------------- BODY UTILITIES --------------------

export function serializeBody(body: unknown): BodyInit | undefined {
  if (body === undefined || body === null) {
    return undefined
  }
  
  if (body instanceof FormData) {
    return body
  }
  
  if (body instanceof Blob) {
    return body
  }
  
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
    return body as BodyInit
  }
  
  if (body instanceof URLSearchParams) {
    return body
  }
  
  if (typeof body === 'string') {
    return body
  }
  
  return JSON.stringify(body)
}

export function getBodyContentType(body: unknown): string | undefined {
  if (body === undefined || body === null) {
    return undefined
  }
  
  if (body instanceof FormData) {
    // Let browser set multipart/form-data with boundary
    return undefined
  }
  
  if (body instanceof URLSearchParams) {
    return 'application/x-www-form-urlencoded'
  }
  
  if (body instanceof Blob) {
    return body.type || 'application/octet-stream'
  }
  
  if (typeof body === 'string') {
    return 'text/plain'
  }
  
  // Default to JSON for objects
  return 'application/json'
}

// -------------------- TIMEOUT UTILITIES --------------------

export function createTimeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController()
  setTimeout(() => controller.abort(), ms)
  return controller.signal
}

export function combineSignals(...signals: (AbortSignal | undefined)[]): AbortSignal {
  const controller = new AbortController()
  
  for (const signal of signals) {
    if (!signal) continue
    
    if (signal.aborted) {
      controller.abort(signal.reason)
      break
    }
    
    signal.addEventListener('abort', () => {
      controller.abort(signal.reason)
    })
  }
  
  return controller.signal
}

// -------------------- TIMING UTILITIES --------------------

export function measureTime<T>(fn: () => T): { result: T; duration: number } {
  const start = performance.now()
  const result = fn()
  const duration = performance.now() - start
  return { result, duration }
}

export async function measureTimeAsync<T>(
  fn: () => Promise<T>
): Promise<{ result: T; duration: number }> {
  const start = performance.now()
  const result = await fn()
  const duration = performance.now() - start
  return { result, duration }
}

// -------------------- DEBOUNCE & THROTTLE --------------------

export function debounce<T extends (...args: unknown[]) => unknown>(
  fn: T,
  delay: number
): (...args: Parameters<T>) => void {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  
  return (...args: Parameters<T>) => {
    if (timeoutId) {
      clearTimeout(timeoutId)
    }
    timeoutId = setTimeout(() => fn(...args), delay)
  }
}

export function throttle<T extends (...args: unknown[]) => unknown>(
  fn: T,
  limit: number
): (...args: Parameters<T>) => void {
  let inThrottle = false
  
  return (...args: Parameters<T>) => {
    if (!inThrottle) {
      fn(...args)
      inThrottle = true
      setTimeout(() => {
        inThrottle = false
      }, limit)
    }
  }
}

// -------------------- TYPE GUARDS --------------------

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    value.constructor === Object
  )
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

// -------------------- DEEP MERGE --------------------

export function deepMerge<T>(
  target: Partial<T>,
  source: T
): T {
  const result = { ...target } as T
  
  for (const key of Object.keys(source as object) as Array<keyof T>) {
    const sourceValue = source[key]
    const targetValue = result[key]
    
    if (isPlainObject(sourceValue) && isPlainObject(targetValue)) {
      result[key] = deepMerge(
        targetValue as Partial<unknown>,
        sourceValue as unknown
      ) as T[keyof T]
    } else if (sourceValue !== undefined) {
      result[key] = sourceValue
    }
  }
  
  return result
}
