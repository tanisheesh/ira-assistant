import { logger } from "../logger";
import { resetMemoryBackendForTest } from "../store/memory-backend";
import { isRedisConfigured, redisExec } from "../store/redis-core";

const PR_WATCHER_SEEDED_KEY = "ira:github:pr_watcher:seeded:v2";
const PR_STATE_PREFIX = "ira:github:pr_state:v2:";
const PR_LOCK_PREFIX = "ira:github:pr_lock:v2:";
const PR_STATE_TTL_SECONDS = 30 * 24 * 3600;
const MAX_LOCAL_LOCKS = 500;

export interface PrWatcherState {
  lastSeenReviewers: string[];
  alertedReviewIds: number[];
  alertedCiFailureShas: string[];
  updatedAt: string;
}

const localLocks = new Map<string, number>();

export function emptyPrWatcherState(): PrWatcherState {
  return {
    lastSeenReviewers: [],
    alertedReviewIds: [],
    alertedCiFailureShas: [],
    updatedAt: new Date().toISOString(),
  };
}

export async function loadPrWatcherState(prKey: string): Promise<PrWatcherState | null> {
  const raw = await redisExec<string>(["GET", `${PR_STATE_PREFIX}${prKey}`]);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PrWatcherState>;
    return {
      lastSeenReviewers: Array.isArray(parsed.lastSeenReviewers) ? parsed.lastSeenReviewers : [],
      alertedReviewIds: Array.isArray(parsed.alertedReviewIds) ? parsed.alertedReviewIds : [],
      alertedCiFailureShas: Array.isArray(parsed.alertedCiFailureShas)
        ? parsed.alertedCiFailureShas
        : [],
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch (err) {
    logger.warn("GitHubPRWatcher", "Corrupt PR watcher state; treating as new", {
      prKey,
      err: String(err).slice(0, 80),
    });
    return null;
  }
}

export async function savePrWatcherState(prKey: string, state: PrWatcherState): Promise<void> {
  const normalized: PrWatcherState = {
    lastSeenReviewers: Array.from(
      new Set(state.lastSeenReviewers.map((s) => s.toLowerCase()))
    ).sort(),
    alertedReviewIds: Array.from(new Set(state.alertedReviewIds)).slice(-40),
    alertedCiFailureShas: Array.from(new Set(state.alertedCiFailureShas)).slice(-10),
    updatedAt: new Date().toISOString(),
  };
  await redisExec([
    "SET",
    `${PR_STATE_PREFIX}${prKey}`,
    JSON.stringify(normalized),
    "EX",
    PR_STATE_TTL_SECONDS,
  ]);
}

export async function isPrWatcherSeeded(): Promise<boolean> {
  return Boolean(await redisExec<string>(["GET", PR_WATCHER_SEEDED_KEY]));
}

export async function markPrWatcherSeeded(): Promise<void> {
  await redisExec(["SET", PR_WATCHER_SEEDED_KEY, new Date().toISOString()]);
}

/** Short `SET NX EX` dedupe lock (local fast-path + Redis), pruned so it never grows unbounded. */
export async function acquireShortPrLock(lockSuffix: string, ttlSeconds: number): Promise<boolean> {
  const now = Date.now();
  if (localLocks.size > MAX_LOCAL_LOCKS) {
    for (const [k, exp] of localLocks.entries()) if (exp <= now) localLocks.delete(k);
  }
  const existingExp = localLocks.get(lockSuffix);
  if (existingExp && existingExp > now) return false;
  localLocks.set(lockSuffix, now + ttlSeconds * 1000);
  const res = await redisExec<string>([
    "SET",
    `${PR_LOCK_PREFIX}${lockSuffix}`,
    "1",
    "NX",
    "EX",
    ttlSeconds,
  ]);
  return res === "OK";
}

/** Test helper: clears local locks and (in-memory mode only) all persisted watcher state. */
export function resetPrWatcherMemoryForTest() {
  localLocks.clear();
  if (!isRedisConfigured()) resetMemoryBackendForTest();
}
