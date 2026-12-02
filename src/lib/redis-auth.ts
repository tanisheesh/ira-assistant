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
import { logger } from "./logger";
import { isRedisConfigured, redisExec } from "./store";

const REDIS_AUTH_PREFIX = "ira:wa_auth:v2:";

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

/** Auth-store health counters, surfaced in the worker /health payload. */
const authStats = { readFailures: 0, writeFailures: 0, lastError: null as string | null };

export function getAuthStoreStats() {
  return { ...authStats };
}

function recordAuthFailure(kind: "read" | "write", key: string, err: unknown) {
  if (kind === "read") authStats.readFailures++;
  else authStats.writeFailures++;
  authStats.lastError = `${kind} ${key.split("-")[0]}: ${String(err).slice(0, 120)}`;
  logger.error("IraAuthStore", `Signal auth ${kind} failed (${key.split("-")[0]})`, err);
}

async function scanAuthKeys(pattern: string): Promise<string[]> {
  const matchedKeys: string[] = [];
  let cursor = "0";
  let guard = 0;
  do {
    const scanRes = await redisExec<[string, string[]]>([
      "SCAN",
      cursor,
      "MATCH",
      pattern,
      "COUNT",
      200,
    ]);
    if (!Array.isArray(scanRes) || scanRes.length < 2) break;
    cursor = String(scanRes[0] ?? "0");
    if (Array.isArray(scanRes[1])) matchedKeys.push(...scanRes[1]);
    guard++;
  } while (cursor !== "0" && guard < 100);
  return matchedKeys;
}

async function deleteKeys(keys: string[]) {
  for (let i = 0; i < keys.length; i += 50) {
    await redisExec(["DEL", ...keys.slice(i, i + 50)]);
  }
}

/**
 * Wipes ALL stored WhatsApp auth state (creds + Signal keys) without loading it first, so an
 * explicit owner relink works even when the stored creds are unreadable.
 */
export async function clearStoredAuthState(
  folder = path.join(process.cwd(), "auth_info_ira")
): Promise<void> {
  if (!isRedisConfigured()) {
    const fs = await import("fs");
    if (fs.existsSync(folder)) fs.rmSync(folder, { recursive: true, force: true });
    return;
  }
  const matchedKeys = await scanAuthKeys(`${REDIS_AUTH_PREFIX}*`);
  if (matchedKeys.length > 0) await deleteKeys(matchedKeys);
  else await redisExec(["DEL", `${REDIS_AUTH_PREFIX}creds`]);
}

export interface HybridAuthHandle {
  state: AuthenticationState;
  saveCreds: () => Promise<void>;
  clearSession: () => Promise<void>;
  /** Waits until all in-flight Redis Signal key writes have committed (prevents Bad MAC on SIGTERM). */
  flushAuthWrites: () => Promise<void>;
  /** Manual repair only: evicts `session-<prefix>*` keys (keeps creds intact). */
  evictSessionByPrefix: (bareIdPrefix: string) => Promise<number>;
  /** Manual repair only: evicts group `sender-key-<groupId>*` keys. */
  evictGroupSenderKeys: (groupChatId: string) => Promise<number>;
}

/**
 * Redis-backed Baileys auth state with strict integrity guarantees:
 * - every read/write uses the strict executor, so a Redis failure THROWS instead of looking
 *   like "missing key" (which used to make libsignal overwrite real sessions and creds)
 * - Baileys' key transactions then retry the commit instead of silently losing ratchet state
 * - per-key serialized writes keep Upstash updates in order; `flushAuthWrites` drains them
 * - creds fall back to fresh `initAuthCreds()` ONLY when the key is genuinely absent
 */
export async function useHybridAuthState(
  folder = path.join(process.cwd(), "auth_info_ira")
): Promise<HybridAuthHandle> {
  if (!isRedisConfigured()) {
    const local = await useMultiFileAuthState(folder);
    return {
      ...local,
      clearSession: () => clearStoredAuthState(folder),
      flushAuthWrites: async () => {},
      evictSessionByPrefix: async () => 0,
      evictGroupSenderKeys: async () => 0,
    };
  }

  const memCache = new Map<string, unknown>();
  const keyWriteChains = new Map<string, Promise<void>>();
  const pendingWrites = new Set<Promise<void>>();

  const enqueueKeyOp = (key: string, op: () => Promise<void>): Promise<void> => {
    // A failed earlier write is already reported to its own caller; the chain must keep going.
    const prev = (keyWriteChains.get(key) || Promise.resolve()).catch(() => undefined);
    const next = prev.then(op).finally(() => {
      if (keyWriteChains.get(key) === next) keyWriteChains.delete(key);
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
      try {
        await redisExec(["SET", `${REDIS_AUTH_PREFIX}${key}`, serialized]);
      } catch (err) {
        recordAuthFailure("write", key, err);
        throw err;
      }
    });
  };

  const readData = async <T = unknown>(key: string): Promise<T | null> => {
    if (memCache.has(key)) return memCache.get(key) as T;
    let raw: string | null;
    try {
      raw = await redisExec<string>(["GET", `${REDIS_AUTH_PREFIX}${key}`]);
    } catch (err) {
      recordAuthFailure("read", key, err);
      throw err;
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw, BufferJSON.reviver) as T;
    memCache.set(key, parsed);
    return parsed;
  };

  const removeData = async (key: string) => {
    memCache.delete(key);
    await enqueueKeyOp(key, async () => {
      try {
        await redisExec(["DEL", `${REDIS_AUTH_PREFIX}${key}`]);
      } catch (err) {
        recordAuthFailure("write", key, err);
        throw err;
      }
    });
  };

  /** Evicts keys under one or more exact prefixes (manual repair only). */
  const evictByPrefixes = async (keyPrefixes: string[]) => {
    for (const k of Array.from(memCache.keys())) {
      if (keyPrefixes.some((p) => k.startsWith(p))) memCache.delete(k);
    }
    const matched = new Set<string>();
    for (const p of keyPrefixes) {
      for (const k of await scanAuthKeys(`${REDIS_AUTH_PREFIX}${p}*`)) matched.add(k);
    }
    await deleteKeys(Array.from(matched));
    logger.warn("IraAuthStore", "Manually evicted Signal keys", {
      prefix: keyPrefixes[0].slice(0, 40),
      count: matched.size,
    });
    return matched.size;
  };

  const pendingFlush = async () => {
    for (let pass = 0; pass < 3 && pendingWrites.size > 0; pass++) {
      await Promise.allSettled(Array.from(pendingWrites));
    }
  };

  // Throws on a Redis error (startup is retried); only a genuinely missing key means "new device".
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
              if (value !== null && value !== undefined) data[id] = value;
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
              tasks.push(
                value !== null && value !== undefined
                  ? writeData(storageKey, value)
                  : removeData(storageKey)
              );
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: async () => {
      await writeData("creds", creds);
    },
    flushAuthWrites: pendingFlush,
    evictSessionByPrefix: async (bareIdPrefix: string) => {
      const clean = bareIdPrefix.replace(/[^0-9a-zA-Z-]/g, "");
      // Signal addresses are `<user>.<device>` (PN) or `<user>_<n>.<device>` (LID): match only
      // at that boundary so another user whose id merely starts with the same digits is untouched.
      return clean ? evictByPrefixes([`session-${clean}.`, `session-${clean}_`]) : 0;
    },
    evictGroupSenderKeys: async (groupChatId: string) => {
      const clean = groupChatId.replace(/[^0-9a-zA-Z@._-]/g, "");
      return clean ? evictByPrefixes([`sender-key-${clean}::`]) : 0;
    },
    clearSession: async () => {
      memCache.clear();
      await pendingFlush();
      await clearStoredAuthState(folder);
    },
  };
}
