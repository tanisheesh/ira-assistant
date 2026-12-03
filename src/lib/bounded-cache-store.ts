import type { CacheStore } from "@whiskeysockets/baileys";

/**
 * Lightweight bounded TTL CacheStore for Baileys `msgRetryCounterCache` so
 * Signal retry receipts self-heal decryption hiccups without unbounded RAM growth.
 */
export function createBoundedCacheStore(maxEntries = 1000, ttlMs = 60 * 60_000): CacheStore {
  const store = new Map<string, { value: unknown; expiresAt: number }>();

  const prune = () => {
    const now = Date.now();
    for (const [k, entry] of store.entries()) {
      if (entry.expiresAt <= now) store.delete(k);
    }
    while (store.size > maxEntries) {
      const oldest = store.keys().next().value;
      if (oldest === undefined) break;
      store.delete(oldest);
    }
  };

  return {
    get<T>(key: string): T | undefined {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= Date.now()) {
        store.delete(key);
        return undefined;
      }
      return entry.value as T;
    },
    set<T>(key: string, value: T): void {
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
      if (store.size > maxEntries) prune();
    },
    del(key: string): void {
      store.delete(key);
    },
    flushAll(): void {
      store.clear();
    },
  };
}
