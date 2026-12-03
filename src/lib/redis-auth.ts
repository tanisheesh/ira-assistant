import path from "path";
import {
  AuthenticationCreds,
  AuthenticationState,
  BufferJSON,
  initAuthCreds,
  proto,
  SignalDataTypeMap,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import { logger } from "./logger";
import { isRedisConfigured, redisExec } from "./store";
import { deleteAuthKeys, scanAuthKeys } from "./redis-auth-keys";
import { CAS_SCRIPT } from "./store/lua-scripts";
import {
  decryptAuthValue,
  encryptAuthValue,
  getWaAuthKey,
  isEncryptedAuthValue,
  waAuthKeyFingerprint,
} from "./wa-auth-crypto";

const REDIS_AUTH_PREFIX = "ira:wa_auth:v2:";
/** Fingerprint of the key every stored value was last encrypted with (skips repeat migrations). */
const ENCRYPTED_MARKER_KEY = "ira:wa_auth_meta:v1:encrypted";

/** Auth-store health counters, surfaced in the worker /health payload. */
const authStats = {
  readFailures: 0,
  writeFailures: 0,
  lastError: null as string | null,
  encrypted: false,
};

/** Reads `WA_AUTH_ENC_KEY` (throws if malformed) and records whether encryption is active. */
function loadEncryptionKey(): Buffer | null {
  const key = getWaAuthKey();
  authStats.encrypted = Boolean(key);
  if (!key) logger.warn("IraAuthStore", "WA_AUTH_ENC_KEY not set: auth state stays plaintext");
  return key;
}

export function getAuthStoreStats() {
  return { ...authStats };
}

function recordAuthFailure(kind: "read" | "write", key: string, err: unknown) {
  if (kind === "read") authStats.readFailures++;
  else authStats.writeFailures++;
  authStats.lastError = `${kind} ${key.split("-")[0]}: ${String(err).slice(0, 120)}`;
  logger.error("IraAuthStore", `Signal auth ${kind} failed (${key.split("-")[0]})`, err);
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
  if (matchedKeys.length > 0) await deleteAuthKeys(matchedKeys);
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
  /** Re-encrypts legacy plaintext values once `WA_AUTH_ENC_KEY` is set; returns how many changed. */
  encryptLegacyValues: () => Promise<number>;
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
      encryptLegacyValues: async () => 0,
    };
  }

  // Throws on a malformed key: the worker must not start writing values it could never read.
  const encKey = loadEncryptionKey();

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
    const json = JSON.stringify(data, BufferJSON.replacer);
    const serialized = encKey ? encryptAuthValue(json, encKey, key) : json;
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
    let json: string;
    try {
      const raw = await redisExec<string>(["GET", `${REDIS_AUTH_PREFIX}${key}`]);
      if (!raw) return null;
      // A missing/wrong key or tampered value throws: never treated as "absent" (no overwrite).
      json = decryptAuthValue(raw, encKey, key);
    } catch (err) {
      recordAuthFailure("read", key, err);
      throw err;
    }
    const parsed = JSON.parse(json, BufferJSON.reviver) as T;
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
    await deleteAuthKeys(Array.from(matched));
    logger.warn("IraAuthStore", "Manually evicted Signal keys", {
      prefix: keyPrefixes[0].slice(0, 40),
      count: matched.size,
    });
    return matched.size;
  };

  const encryptLegacyValues = async (): Promise<number> => {
    if (!encKey) return 0;
    const fingerprint = waAuthKeyFingerprint(encKey);
    if ((await redisExec<string>(["GET", ENCRYPTED_MARKER_KEY])) === fingerprint) return 0;
    let migrated = 0;
    for (const redisKey of await scanAuthKeys(`${REDIS_AUTH_PREFIX}*`)) {
      const key = redisKey.slice(REDIS_AUTH_PREFIX.length);
      await enqueueKeyOp(key, async () => {
        const raw = await redisExec<string>(["GET", redisKey]);
        if (!raw || isEncryptedAuthValue(raw)) return;
        // CAS: only replace the exact plaintext we read, never a newer ratchet write.
        const next = encryptAuthValue(raw, encKey, key);
        const swapped = await redisExec<number>(["EVAL", CAS_SCRIPT, 1, redisKey, "1", raw, next]);
        if (swapped === 1) migrated++;
      });
    }
    await redisExec(["SET", ENCRYPTED_MARKER_KEY, fingerprint]);
    logger.info("IraAuthStore", "WhatsApp auth state encrypted at rest", { migrated });
    return migrated;
  };

  const pendingFlush = async () => {
    for (let pass = 0; pass < 3 && pendingWrites.size > 0; pass++) {
      await Promise.allSettled(Array.from(pendingWrites));
    }
  };

  // Throws on a Redis error (startup is retried); only a genuinely missing key means "new device".
  const creds: AuthenticationCreds =
    (await readData<AuthenticationCreds>("creds")) || initAuthCreds();
  // Without a key new writes are plaintext, so a key added later must re-run the migration.
  if (!encKey) await redisExec(["DEL", ENCRYPTED_MARKER_KEY]);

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
    encryptLegacyValues,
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
