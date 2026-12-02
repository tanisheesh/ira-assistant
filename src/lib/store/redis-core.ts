import { logger } from "../logger";
import { execMemoryCommand } from "./memory-backend";

export const STORE_KEYS = {
  reminders: "ira:reminders:v2",
  reminderLockPrefix: "ira:rem:lock:v2:",
  tasks: "ira:tasks:v2",
  memories: "ira:memories:v2",
  lastMemoryCompactAt: "ira:memories:last_compact_at:v2",
  expenses: "ira:expenses:v2",
  focusMode: "ira:focus:v2",
  missedPings: "ira:missed:pings:v2",
  morningBrief: "ira:morning:brief:v2",
  persona: "ira:persona:v2",
  chatsMetaLegacy: "ira:chats:meta:v2",
  chatsMetaHash: "ira:chats:meta:h:v2",
  liveFeed: "ira:live:feed:v2",
  historySync: "ira:history:sync:v2",
  logs: "ira:logs:v2",
  workerStatus: "ira:worker:status:v2",
  settings: "ira:settings:v2",
  workerLock: "ira:worker:lock:v2",
  chatPrefix: "ira:chat:v2:",
  chatTombPrefix: "ira:chat:tomb:v2:",
} as const;

export type RedisCommand = (string | number)[];

/** Thrown when Redis could not be reached or rejected a command (never confused with a missing key). */
export class RedisCommandError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = "RedisCommandError";
  }
}

export function isRedisConfigured(): boolean {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

/**
 * Strict Redis executor: returns `null` ONLY for a genuinely missing key and throws
 * `RedisCommandError` on transport/HTTP/command failures. Falls back to an in-process
 * emulation when Upstash is not configured (local dev & unit tests).
 */
export async function redisExec<T = unknown>(command: RedisCommand): Promise<T | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    return (execMemoryCommand(command) ?? null) as T | null;
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(command),
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });
  } catch (err) {
    throw new RedisCommandError(`Redis request failed: ${String(err)}`);
  }

  const data = (await res.json().catch(() => null)) as { result?: T; error?: string } | null;
  if (!res.ok || !data || data.error) {
    throw new RedisCommandError(data?.error || `Redis HTTP ${res.status}`, res.status);
  }
  return data.result ?? null;
}

/**
 * Best-effort wrapper kept for counters/locks in modules that own their own in-memory
 * fallback (rate limits, anti-ban, budget, auth keys). Returns `null` when Redis is not
 * configured or on failure (failure is logged, never silent).
 */
export async function redisCommand<T = unknown>(command: RedisCommand): Promise<T | null> {
  if (!isRedisConfigured()) return null;
  try {
    return await redisExec<T>(command);
  } catch (err) {
    logger.error("IraStore", "Redis command failed", err);
    return null;
  }
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function isSafeRecordKey(key: string): boolean {
  return Boolean(key) && !FORBIDDEN_KEYS.has(key);
}

const l1Cache = new Map<string, { value: unknown; loadedAt: number }>();

/**
 * Reads + JSON-parses a key with a short L1 cache. On Redis failure it logs and returns the
 * last good cached value (or the fallback) WITHOUT caching the fallback, so a transient
 * outage can never be persisted back as an empty list.
 */
export async function readKey<T>(
  key: string,
  fallback: T,
  forceRefresh = false,
  ttlMs = 2000
): Promise<T> {
  const now = Date.now();
  const cached = l1Cache.get(key);
  if (!forceRefresh && cached && now - cached.loadedAt < ttlMs) {
    return cached.value as T;
  }

  let raw: string | null;
  try {
    raw = await redisExec<string>(["GET", key]);
  } catch (err) {
    logger.warn("IraStore", "readKey failed; serving last known value", { key, err: String(err) });
    return cached ? (cached.value as T) : structuredClone(fallback);
  }

  if (raw) {
    try {
      const parsed = JSON.parse(raw) as T;
      l1Cache.set(key, { value: parsed, loadedAt: now });
      return parsed;
    } catch (err) {
      logger.warn("IraStore", "Failed to parse stored payload", { key, err: String(err) });
      return structuredClone(fallback);
    }
  }

  const cloned = structuredClone(fallback);
  l1Cache.set(key, { value: cloned, loadedAt: now });
  return cloned;
}

/** Strict JSON read (no cache): throws on Redis failure, returns fallback only for missing keys. */
export async function readKeyStrict<T>(key: string, fallback: T): Promise<T> {
  const raw = await redisExec<string>(["GET", key]);
  if (!raw) return structuredClone(fallback);
  return JSON.parse(raw) as T;
}

export function primeL1Cache(key: string, value: unknown) {
  l1Cache.set(key, { value, loadedAt: Date.now() });
}

export async function writeKey<T>(key: string, value: T): Promise<void> {
  await redisExec(["SET", key, JSON.stringify(value)]);
  primeL1Cache(key, value);
}

export async function deleteKey(key: string): Promise<void> {
  l1Cache.delete(key);
  await redisExec(["DEL", key]);
}
