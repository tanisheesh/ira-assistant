import { logger } from "../logger";
import { ActivityLog, WorkerConnectionStatus } from "../types";
import { updateJsonKey } from "./cas";
import { DEFAULT_WORKER_STATUS } from "./defaults";
import { readKey, STORE_KEYS } from "./redis-core";

const MAX_LOGS = 150;

/**
 * Appends an audit log entry atomically. Logging is best-effort by design: a Redis
 * failure is logged and never aborts the user-facing reply it describes.
 */
export async function appendActivityLog(log: Omit<ActivityLog, "id" | "timestamp">): Promise<void> {
  const entry: ActivityLog = {
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    ...log,
  };
  try {
    await updateJsonKey<ActivityLog[]>(STORE_KEYS.logs, [], (all) =>
      [entry, ...all].slice(0, MAX_LOGS)
    );
  } catch (err) {
    logger.warn("IraStore", "Activity log append failed", { type: log.type, err: String(err) });
  }
}

export async function listActivityLogs(): Promise<ActivityLog[]> {
  return readKey<ActivityLog[]>(STORE_KEYS.logs, [], true);
}

export async function getWorkerStatus(): Promise<WorkerConnectionStatus> {
  const loaded = await readKey<Partial<WorkerConnectionStatus>>(
    STORE_KEYS.workerStatus,
    DEFAULT_WORKER_STATUS,
    true
  );
  return { ...DEFAULT_WORKER_STATUS, ...loaded };
}

export async function updateWorkerStatus(
  patch: Partial<WorkerConnectionStatus>
): Promise<WorkerConnectionStatus> {
  return updateJsonKey<WorkerConnectionStatus>(
    STORE_KEYS.workerStatus,
    DEFAULT_WORKER_STATUS,
    (cur) => ({
      ...DEFAULT_WORKER_STATUS,
      ...cur,
      ...patch,
      lastHeartbeat: new Date().toISOString(),
    })
  );
}
