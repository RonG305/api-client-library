import { CacheEntry, CacheStorage } from './types'

// -------------------- MEMORY CACHE --------------------

export class MemoryCache implements CacheStorage {
  private cache = new Map<string, CacheEntry>()
  private tagIndex = new Map<string, Set<string>>()
  private maxSize: number
  private cleanupInterval: number | null = null

  constructor(options: { maxSize?: number; cleanupIntervalMs?: number } = {}) {
    this.maxSize = options.maxSize ?? 1000
    
    if (options.cleanupIntervalMs) {
      this.startCleanup(options.cleanupIntervalMs)
    }
  }

  get<T>(key: string): CacheEntry<T> | undefined {
    const entry = this.cache.get(key) as CacheEntry<T> | undefined
    
    if (!entry) return undefined
    
    const now = Date.now()
    const isExpired = now - entry.timestamp > entry.ttl
    
    if (isExpired) {
      // Mark as stale instead of deleting (for stale-while-revalidate)
      entry.stale = true
    }
    
    return entry
  }

  set<T>(key: string, entry: CacheEntry<T>): void {
    // Evict oldest entries if at capacity
    if (this.cache.size >= this.maxSize && !this.cache.has(key)) {
      this.evictOldest()
    }
    
    this.cache.set(key, entry as CacheEntry)
  }

  delete(key: string): boolean {
    // Remove from tag index
    for (const tags of this.tagIndex.values()) {
      tags.delete(key)
    }
    return this.cache.delete(key)
  }

  clear(): void {
    this.cache.clear()
    this.tagIndex.clear()
  }

  has(key: string): boolean {
    return this.cache.has(key)
  }

  addTags(key: string, tags: string[]): void {
    for (const tag of tags) {
      if (!this.tagIndex.has(tag)) {
        this.tagIndex.set(tag, new Set())
      }
      this.tagIndex.get(tag)!.add(key)
    }
  }

  invalidateByTags(tags: string[]): void {
    for (const tag of tags) {
      const keys = this.tagIndex.get(tag)
      if (keys) {
        for (const key of keys) {
          this.cache.delete(key)
        }
        this.tagIndex.delete(tag)
      }
    }
  }

  getStats(): { size: number; maxSize: number; hitRate?: number } {
    return {
      size: this.cache.size,
      maxSize: this.maxSize,
    }
  }

  private evictOldest(): void {
    // Simple FIFO eviction
    const firstKey = this.cache.keys().next().value
    if (firstKey) {
      this.delete(firstKey)
    }
  }

  private startCleanup(intervalMs: number): void {
    this.cleanupInterval = setInterval(() => {
      const now = Date.now()
      for (const [key, entry] of this.cache) {
        if (now - entry.timestamp > entry.ttl && entry.stale) {
          this.delete(key)
        }
      }
    }, intervalMs) as unknown as number
  }

  destroy(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval)
    }
    this.clear()
  }
}

// -------------------- LRU CACHE --------------------

export class LRUCache implements CacheStorage {
  private cache = new Map<string, CacheEntry>()
  private tagIndex = new Map<string, Set<string>>()
  private maxSize: number

  constructor(maxSize: number = 1000) {
    this.maxSize = maxSize
  }

  get<T>(key: string): CacheEntry<T> | undefined {
    const entry = this.cache.get(key) as CacheEntry<T> | undefined
    
    if (!entry) return undefined
    
    // Move to end (most recently used)
    this.cache.delete(key)
    this.cache.set(key, entry as CacheEntry)
    
    const now = Date.now()
    if (now - entry.timestamp > entry.ttl) {
      entry.stale = true
    }
    
    return entry
  }

  set<T>(key: string, entry: CacheEntry<T>): void {
    // Delete first to update position if exists
    if (this.cache.has(key)) {
      this.cache.delete(key)
    } else if (this.cache.size >= this.maxSize) {
      // Evict least recently used
      const firstKey = this.cache.keys().next().value
      if (firstKey) {
        this.delete(firstKey)
      }
    }
    
    this.cache.set(key, entry as CacheEntry)
  }

  delete(key: string): boolean {
    for (const tags of this.tagIndex.values()) {
      tags.delete(key)
    }
    return this.cache.delete(key)
  }

  clear(): void {
    this.cache.clear()
    this.tagIndex.clear()
  }

  has(key: string): boolean {
    return this.cache.has(key)
  }

  addTags(key: string, tags: string[]): void {
    for (const tag of tags) {
      if (!this.tagIndex.has(tag)) {
        this.tagIndex.set(tag, new Set())
      }
      this.tagIndex.get(tag)!.add(key)
    }
  }

  invalidateByTags(tags: string[]): void {
    for (const tag of tags) {
      const keys = this.tagIndex.get(tag)
      if (keys) {
        for (const key of keys) {
          this.cache.delete(key)
        }
        this.tagIndex.delete(tag)
      }
    }
  }
}

// -------------------- CACHE KEY GENERATION --------------------

export function generateCacheKey(
  url: string,
  options?: { method?: string; body?: unknown; headers?: Record<string, string> }
): string {
  const parts = [url]
  
  if (options?.method && options.method !== 'GET') {
    parts.push(options.method)
  }
  
  if (options?.body) {
    parts.push(JSON.stringify(options.body))
  }
  
  // Include relevant headers that affect response
  if (options?.headers) {
    const relevantHeaders = ['Accept', 'Accept-Language', 'Content-Type']
    for (const header of relevantHeaders) {
      if (options.headers[header]) {
        parts.push(`${header}:${options.headers[header]}`)
      }
    }
  }
  
  return parts.join('|')
}

// -------------------- SESSION STORAGE CACHE --------------------

export class SessionStorageCache implements CacheStorage {
  private prefix: string
  private tagIndex = new Map<string, Set<string>>()

  constructor(prefix: string = 'api_cache_') {
    this.prefix = prefix
  }

  get<T>(key: string): CacheEntry<T> | undefined {
    try {
      const raw = sessionStorage.getItem(this.prefix + key)
      if (!raw) return undefined
      
      const entry = JSON.parse(raw) as CacheEntry<T>
      const now = Date.now()
      
      if (now - entry.timestamp > entry.ttl) {
        entry.stale = true
      }
      
      return entry
    } catch {
      return undefined
    }
  }

  set<T>(key: string, entry: CacheEntry<T>): void {
    try {
      sessionStorage.setItem(this.prefix + key, JSON.stringify(entry))
    } catch {
      // Storage full or not available
      this.evictOldest()
      try {
        sessionStorage.setItem(this.prefix + key, JSON.stringify(entry))
      } catch {
        // Still failing, ignore
      }
    }
  }

  delete(key: string): boolean {
    sessionStorage.removeItem(this.prefix + key)
    return true
  }

  clear(): void {
    const keysToRemove: string[] = []
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)
      if (key?.startsWith(this.prefix)) {
        keysToRemove.push(key)
      }
    }
    keysToRemove.forEach(key => sessionStorage.removeItem(key))
    this.tagIndex.clear()
  }

  has(key: string): boolean {
    return sessionStorage.getItem(this.prefix + key) !== null
  }

  invalidateByTags(tags: string[]): void {
    for (const tag of tags) {
      const keys = this.tagIndex.get(tag)
      if (keys) {
        for (const key of keys) {
          this.delete(key)
        }
        this.tagIndex.delete(tag)
      }
    }
  }

  private evictOldest(): void {
    // Find and remove oldest cache entry
    let oldestKey: string | null = null
    let oldestTime = Infinity
    
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)
      if (key?.startsWith(this.prefix)) {
        try {
          const entry = JSON.parse(sessionStorage.getItem(key)!) as CacheEntry
          if (entry.timestamp < oldestTime) {
            oldestTime = entry.timestamp
            oldestKey = key
          }
        } catch {
          // Invalid entry, remove it
          sessionStorage.removeItem(key)
          return
        }
      }
    }
    
    if (oldestKey) {
      sessionStorage.removeItem(oldestKey)
    }
  }
}
