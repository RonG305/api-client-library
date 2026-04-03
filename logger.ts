import { Logger, LogLevel, ApiError, RequestContext, ResponseContext } from './types'

// -------------------- LOG LEVELS --------------------

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
}

// -------------------- CONSOLE LOGGER --------------------

export class ConsoleLogger implements Logger {
  private minLevel: LogLevel
  private prefix: string

  constructor(options: { minLevel?: LogLevel; prefix?: string } = {}) {
    this.minLevel = options.minLevel ?? 'info'
    this.prefix = options.prefix ?? '[API Client]'
  }

  debug(message: string, data?: unknown): void {
    this.log('debug', message, data)
  }

  info(message: string, data?: unknown): void {
    this.log('info', message, data)
  }

  warn(message: string, data?: unknown): void {
    this.log('warn', message, data)
  }

  error(message: string, data?: unknown): void {
    this.log('error', message, data)
  }

  private log(level: LogLevel, message: string, data?: unknown): void {
    if (LOG_LEVEL_PRIORITY[level] < LOG_LEVEL_PRIORITY[this.minLevel]) {
      return
    }

    const timestamp = new Date().toISOString()
    const formattedMessage = `${this.prefix} ${timestamp} [${level.toUpperCase()}] ${message}`

    switch (level) {
      case 'debug':
        console.debug(formattedMessage, data ?? '')
        break
      case 'info':
        console.info(formattedMessage, data ?? '')
        break
      case 'warn':
        console.warn(formattedMessage, data ?? '')
        break
      case 'error':
        console.error(formattedMessage, data ?? '')
        break
    }
  }
}

// -------------------- SILENT LOGGER --------------------

export class SilentLogger implements Logger {
  debug(): void {}
  info(): void {}
  warn(): void {}
  error(): void {}
}

// -------------------- BUFFERED LOGGER --------------------

export interface LogEntry {
  level: LogLevel
  message: string
  data?: unknown
  timestamp: number
}

export class BufferedLogger implements Logger {
  private buffer: LogEntry[] = []
  private maxSize: number
  private flushFn?: (entries: LogEntry[]) => void | Promise<void>

  constructor(options: {
    maxSize?: number
    flushFn?: (entries: LogEntry[]) => void | Promise<void>
  } = {}) {
    this.maxSize = options.maxSize ?? 100
    this.flushFn = options.flushFn
  }

  debug(message: string, data?: unknown): void {
    this.addEntry('debug', message, data)
  }

  info(message: string, data?: unknown): void {
    this.addEntry('info', message, data)
  }

  warn(message: string, data?: unknown): void {
    this.addEntry('warn', message, data)
  }

  error(message: string, data?: unknown): void {
    this.addEntry('error', message, data)
  }

  getEntries(): LogEntry[] {
    return [...this.buffer]
  }

  async flush(): Promise<void> {
    if (this.buffer.length === 0) return
    
    const entries = this.buffer
    this.buffer = []
    
    await this.flushFn?.(entries)
  }

  clear(): void {
    this.buffer = []
  }

  private addEntry(level: LogLevel, message: string, data?: unknown): void {
    this.buffer.push({
      level,
      message,
      data,
      timestamp: Date.now(),
    })

    if (this.buffer.length >= this.maxSize) {
      this.flush()
    }
  }
}

// -------------------- COMPOSITE LOGGER --------------------

export class CompositeLogger implements Logger {
  private loggers: Logger[]

  constructor(loggers: Logger[]) {
    this.loggers = loggers
  }

  debug(message: string, data?: unknown): void {
    for (const logger of this.loggers) {
      logger.debug(message, data)
    }
  }

  info(message: string, data?: unknown): void {
    for (const logger of this.loggers) {
      logger.info(message, data)
    }
  }

  warn(message: string, data?: unknown): void {
    for (const logger of this.loggers) {
      logger.warn(message, data)
    }
  }

  error(message: string, data?: unknown): void {
    for (const logger of this.loggers) {
      logger.error(message, data)
    }
  }
}

// -------------------- REQUEST LOGGING HELPERS --------------------

export function formatRequestLog(context: RequestContext): Record<string, unknown> {
  return {
    requestId: context.requestId,
    url: context.url,
    method: context.options.method ?? 'GET',
    headers: sanitizeHeaders(context.options.headers as Record<string, string> | undefined),
    meta: context.meta,
  }
}

export function formatResponseLog<T>(context: ResponseContext<T>): Record<string, unknown> {
  return {
    requestId: context.requestId,
    url: context.url,
    status: context.response.status,
    duration: context.duration,
    cached: false,
  }
}

export function formatErrorLog(
  error: ApiError,
  context: RequestContext
): Record<string, unknown> {
  return {
    requestId: context.requestId,
    url: context.url,
    errorCode: error.code,
    errorMessage: error.message,
    status: error.status,
    duration: Date.now() - context.startTime,
    details: error.details,
  }
}

// -------------------- HELPERS --------------------

function sanitizeHeaders(
  headers?: Record<string, string>
): Record<string, string> | undefined {
  if (!headers) return undefined
  
  const sanitized: Record<string, string> = {}
  const sensitiveHeaders = ['authorization', 'cookie', 'x-api-key']
  
  for (const [key, value] of Object.entries(headers)) {
    if (sensitiveHeaders.includes(key.toLowerCase())) {
      sanitized[key] = '[REDACTED]'
    } else {
      sanitized[key] = value
    }
  }
  
  return sanitized
}
