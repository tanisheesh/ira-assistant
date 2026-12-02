import path from "path";
import {
  AuthenticationCreds,
  AuthenticationState,
  BufferJSON,
  CacheStore,
  initAuthCreds,
  proto,
  SignalDataTypeMap,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import { isRedisConfigured, redisCommand } from "./store";

const REDIS_AUTH_PREFIX = "ira:wa_auth:v2:";

/**
 * Lightweight bounded TTL CacheStore for Baileys `msgRetryCounterCache` so
 * Signal retry receipts self-heal decryption hiccups without unbounded RAM growth.
 */
export function createBoundedCacheStore(maxEntries = 1000, ttlMs = 15 * 60_000): CacheStore {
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

export interface HybridAuthHandle {
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
  clearSession: () => Promise<void>;
  /** Waits until all in-flight Redis Signal key writes have committed (prevents Bad MAC on SIGTERM). */
  flushAuthWrites: () => Promise<void>;
  /** Evicts ONLY `session-<prefix>*` keys (keeps creds intact -> zero QR rescan!). */
  evictSessionByPrefix: (bareIdPrefix: string) => Promise<number>;
  /** Evicts ONLY group `sender-key-<groupId>*` keys when a group hits Bad MAC. */
  evictGroupSenderKeys: (groupChatId: string) => Promise<number>;
}

/**
 * Hybrid Redis + MultiFile Auth State for Baileys (Ira).
 *
 * Guarantees Zero Session Loss & Signal Ratchet Integrity across redeploys:
 * - L1 RAM Map serves Signal Protocol keys in <1ms.
 * - Per-key serialized write queue prevents out-of-order Upstash HTTP updates.
 * - `flushAuthWrites()` commits all pending Signal ratchet updates before SIGTERM exit.
 */
export async function useHybridAuthState(
  folder = path.join(process.cwd(), "auth_info_ira")
): Promise<HybridAuthHandle> {
  if (!isRedisConfigured()) {
    const local = await useMultiFileAuthState(folder);
    return {
      ...local,
      clearSession: async () => {
        const fs = await import("fs");
        if (fs.existsSync(folder)) {
          fs.rmSync(folder, { recursive: true, force: true });
        }
      },
      flushAuthWrites: async () => {},
      evictSessionByPrefix: async () => 0,
      evictGroupSenderKeys: async () => 0,
    };
  }

  const memCache = new Map<string, unknown>();
  const keyWriteChains = new Map<string, Promise<void>>();
  const pendingWrites = new Set<Promise<void>>();

  const enqueueKeyOp = (key: string, op: () => Promise<void>): Promise<void> => {
    const prev = keyWriteChains.get(key) || Promise.resolve();
    const next = prev
      .catch(() => undefined)
      .then(op)
      .finally(() => {
        if (keyWriteChains.get(key) === next) {
          keyWriteChains.delete(key);
        }
        pendingWrites.delete(next);
      });
    keyWriteChains.set(key, next);
    pendingWrites.add(next);
    return next;
  };

  const writeData = async (key: string, data: unknown) => {
    memCache.set(key, data);
    const serialized = JSON.stringify(data, BufferJSON.replacer);
    await enqueueKeyOp(key, async () => {
      await redisCommand(["SET", `${REDIS_AUTH_PREFIX}${key}`, serialized]);
    });
  };

  const readData = async <T = unknown>(key: string): Promise<T | null> => {
    if (memCache.has(key)) {
      return memCache.get(key) as T;
    }
    const raw = await redisCommand<string>(["GET", `${REDIS_AUTH_PREFIX}${key}`]);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw, BufferJSON.reviver) as T;
      memCache.set(key, parsed);
      return parsed;
    } catch {
      return null;
    }
  };

  const removeData = async (key: string) => {
    memCache.delete(key);
    await enqueueKeyOp(key, async () => {
      await redisCommand(["DEL", `${REDIS_AUTH_PREFIX}${key}`]);
    });
  };

  const scanAuthKeys = async (pattern: string): Promise<string[]> => {
    const matchedKeys: string[] = [];
    let cursor = "0";
    let guard = 0;
    do {
      const scanRes = await redisCommand<[string, string[]]>([
        "SCAN",
        cursor,
        "MATCH",
        pattern,
        "COUNT",
        200,
      ]);
      if (!Array.isArray(scanRes) || scanRes.length < 2) break;
      cursor = String(scanRes[0] ?? "0");
      if (Array.isArray(scanRes[1])) {
        matchedKeys.push(...scanRes[1]);
      }
      guard++;
    } while (cursor !== "0" && guard < 100);
    return matchedKeys;
  };

  const creds: AuthenticationCreds =
    (await readData<AuthenticationCreds>("creds")) || initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async <T extends keyof SignalDataTypeMap>(
          type: T,
          ids: string[]
        ): Promise<{ [id: string]: SignalDataTypeMap[T] }> => {
          const data: { [id: string]: SignalDataTypeMap[T] } = {};
          await Promise.all(
            ids.map(async (id) => {
              let value = await readData<SignalDataTypeMap[T]>(`${type}-${id}`);
              if (type === "app-state-sync-key" && value) {
                value = proto.Message.AppStateSyncKeyData.fromObject(
                  value as unknown as { [k: string]: unknown }
                ) as unknown as SignalDataTypeMap[T];
              }
              if (value) data[id] = value;
            })
          );
          return data;
        },
        set: async (data) => {
          const tasks: Promise<void>[] = [];
          for (const category in data) {
            const catKey = category as keyof SignalDataTypeMap;
            const categoryData = data[catKey];
            if (!categoryData) continue;
            for (const id in categoryData) {
              const value = categoryData[id];
              const storageKey = `${category}-${id}`;
              tasks.push(value ? writeData(storageKey, value) : removeData(storageKey));
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: async () => {
      await writeData("creds", creds);
    },
    flushAuthWrites: async () => {
      for (let pass = 0; pass < 3 && pendingWrites.size > 0; pass++) {
        await Promise.allSettled(Array.from(pendingWrites));
      }
    },
    evictSessionByPrefix: async (bareIdPrefix: string) => {
      const clean = bareIdPrefix.replace(/[^0-9a-zA-Z._-]/g, "");
      if (!clean) return 0;
      const keyPrefix = `session-${clean}`;
      for (const k of Array.from(memCache.keys())) {
        if (k.startsWith(keyPrefix)) memCache.delete(k);
      }
      const matched = await scanAuthKeys(`${REDIS_AUTH_PREFIX}${keyPrefix}*`);
      if (matched.length > 0) {
        for (let i = 0; i < matched.length; i += 50) {
          await redisCommand(["DEL", ...matched.slice(i, i + 50)]);
        }
      }
      return matched.length;
    },
    evictGroupSenderKeys: async (groupChatId: string) => {
      const clean = groupChatId.replace(/[^0-9a-zA-Z@._-]/g, "");
      if (!clean) return 0;
      const keyPrefix = `sender-key-${clean}`;
      for (const k of Array.from(memCache.keys())) {
        if (k.startsWith(keyPrefix)) memCache.delete(k);
      }
      const matched = await scanAuthKeys(`${REDIS_AUTH_PREFIX}${keyPrefix}*`);
      if (matched.length > 0) {
        for (let i = 0; i < matched.length; i += 50) {
          await redisCommand(["DEL", ...matched.slice(i, i + 50)]);
        }
      }
      return matched.length;
    },
    clearSession: async () => {
      memCache.clear();
      const matchedKeys = await scanAuthKeys(`${REDIS_AUTH_PREFIX}*`);
      if (matchedKeys.length > 0) {
        for (let i = 0; i < matchedKeys.length; i += 50) {
          await redisCommand(["DEL", ...matchedKeys.slice(i, i + 50)]);
        }
      } else {
        await removeData("creds");
      }
    },
  };
}
