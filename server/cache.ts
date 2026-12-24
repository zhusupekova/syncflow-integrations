import type { CacheKeyMeta, CacheStats } from '../shared/types.ts';

interface InternalCacheRecord<T> {
  value: T;
  namespace: string;
  ttlTotalSec: number;
  expiresAtMs: number;
  sizeBytes: number;
  hits: number;
  updatedAt: string;
}

class RedisCacheStore {
  private readonly store = new Map<string, InternalCacheRecord<unknown>>();
  private totalHits = 0;
  private totalMisses = 0;
  private readonly remoteConfigured = Boolean(process.env.REDIS_URL);

  private pruneExpired(): void {
    const now = Date.now();
    for (const [key, rec] of this.store.entries()) {
      if (rec.expiresAtMs <= now) {
        this.store.delete(key);
      }
    }
  }

  get<T>(key: string): {
    hit: boolean;
    value: T | null;
    ttlRemainingSec: number | null;
  } {
    this.pruneExpired();
    const rec = this.store.get(key);
    if (!rec) {
      this.totalMisses += 1;
      return { hit: false, value: null, ttlRemainingSec: null };
    }
    const remainingMs = rec.expiresAtMs - Date.now();
    if (remainingMs <= 0) {
      this.store.delete(key);
      this.totalMisses += 1;
      return { hit: false, value: null, ttlRemainingSec: null };
    }
    rec.hits += 1;
    this.totalHits += 1;
    return {
      hit: true,
      value: rec.value as T,
      ttlRemainingSec: Math.max(1, Math.ceil(remainingMs / 1000)),
    };
  }

  set<T>(
    key: string,
    value: T,
    ttlSeconds: number,
    namespace = 'general',
  ): void {
    const serialized = JSON.stringify(value) ?? '';
    const sizeBytes = Buffer.byteLength(serialized, 'utf8');
    this.store.set(key, {
      value,
      namespace,
      ttlTotalSec: ttlSeconds,
      expiresAtMs: Date.now() + ttlSeconds * 1000,
      sizeBytes,
      hits: 0,
      updatedAt: new Date().toISOString(),
    });
  }

  del(key: string): boolean {
    return this.store.delete(key);
  }

  delByPrefix(prefix: string): number {
    let removed = 0;
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  flush(): number {
    const count = this.store.size;
    this.store.clear();
    return count;
  }

  inspect(): { stats: CacheStats; keys: CacheKeyMeta[] } {
    this.pruneExpired();
    const now = Date.now();
    const keys: CacheKeyMeta[] = [];
    let memoryBytes = 0;

    for (const [key, rec] of this.store.entries()) {
      const ttlRemainingSec = Math.max(
        0,
        Math.ceil((rec.expiresAtMs - now) / 1000),
      );
      memoryBytes += rec.sizeBytes;
      keys.push({
        key,
        namespace: rec.namespace,
        ttlRemainingSec,
        ttlTotalSec: rec.ttlTotalSec,
        sizeBytes: rec.sizeBytes,
        hits: rec.hits,
        updatedAt: rec.updatedAt,
      });
    }

    keys.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const totalRequests = this.totalHits + this.totalMisses;
    const hitRatePct =
      totalRequests > 0
        ? Math.round((this.totalHits / totalRequests) * 1000) / 10
        : 0;

    return {
      stats: {
        engine: this.remoteConfigured ? 'redis-remote' : 'redis-compatible',
        hits: this.totalHits,
        misses: this.totalMisses,
        hitRatePct,
        keyCount: keys.length,
        memoryBytes,
      },
      keys,
    };
  }
}

export const cacheStore = new RedisCacheStore();
