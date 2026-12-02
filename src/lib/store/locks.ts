import { LOCK_RELEASE_SCRIPT, LOCK_RENEW_SCRIPT } from "./lua-scripts";
import { redisExec, STORE_KEYS } from "./redis-core";

const localFireLocks = new Map<string, number>();
const MAX_LOCAL_FIRE_LOCKS = 500;

/** Distributed single-instance worker lock (`SET NX EX`). */
export async function acquireWorkerLock(
  instanceId: string,
  ttlSeconds = 25
): Promise<{ acquired: boolean; currentOwner: string | null }> {
  const res = await redisExec<string>([
    "SET",
    STORE_KEYS.workerLock,
    instanceId,
    "NX",
    "EX",
    ttlSeconds,
  ]);
  if (res === "OK") return { acquired: true, currentOwner: instanceId };

  const renewed = await renewWorkerLock(instanceId, ttlSeconds);
  if (renewed) return { acquired: true, currentOwner: instanceId };

  const existing = await redisExec<string>(["GET", STORE_KEYS.workerLock]);
  return { acquired: false, currentOwner: existing };
}

/** Atomically extends the lock only while this instance still owns it (or re-acquires if free). */
export async function renewWorkerLock(instanceId: string, ttlSeconds = 25): Promise<boolean> {
  const res = await redisExec<number>([
    "EVAL",
    LOCK_RENEW_SCRIPT,
    1,
    STORE_KEYS.workerLock,
    instanceId,
    ttlSeconds,
  ]);
  return res === 1;
}

/** Atomically releases the lock only when owned by this instance. */
export async function releaseWorkerLock(instanceId: string): Promise<void> {
  await redisExec(["EVAL", LOCK_RELEASE_SCRIPT, 1, STORE_KEYS.workerLock, instanceId]);
}

function pruneLocalFireLocks(now: number) {
  if (localFireLocks.size <= MAX_LOCAL_FIRE_LOCKS) return;
  for (const [id, exp] of localFireLocks.entries()) {
    if (exp <= now) localFireLocks.delete(id);
  }
}

/** Atomic `SET NX EX` fire lock so Worker ticker + QStash + manual clicks never double-fire. */
export async function acquireReminderFireLock(
  reminderId: string,
  ttlSeconds = 60
): Promise<boolean> {
  const now = Date.now();
  pruneLocalFireLocks(now);
  const localExp = localFireLocks.get(reminderId);
  if (localExp && localExp > now) return false;
  localFireLocks.set(reminderId, now + ttlSeconds * 1000);

  const res = await redisExec<string>([
    "SET",
    `${STORE_KEYS.reminderLockPrefix}${reminderId}`,
    "1",
    "NX",
    "EX",
    ttlSeconds,
  ]);
  return res === "OK";
}
