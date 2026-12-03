/**
 * Worker `/health` verdict. HTTP stays 200 (Render restarts unhealthy services, and a relink or a
 * standby instance must not crash-loop); `status` + `checks` tell monitors what needs attention.
 */
export type WorkerCheck = "ok" | "standby" | "warn" | "error";

export interface WorkerHealthInput {
  connected: boolean;
  hasWorkerLock: boolean;
  deafSuspect: boolean;
  needsRelink: boolean;
  authReadFailures: number;
  authWriteFailures: number;
  authEncrypted: boolean;
}

export function summarizeWorkerHealth(input: WorkerHealthInput): {
  status: "ok" | "degraded";
  checks: Record<string, WorkerCheck>;
} {
  const checks: Record<string, WorkerCheck> = {
    lock: input.hasWorkerLock ? "ok" : "standby",
    // A standby instance is healthy without a socket; the lock owner must be connected.
    whatsapp: input.connected ? "ok" : input.hasWorkerLock ? "error" : "standby",
    receive: input.needsRelink ? "error" : input.deafSuspect ? "warn" : "ok",
    authStore: input.authReadFailures + input.authWriteFailures > 0 ? "warn" : "ok",
    authEncryption: input.authEncrypted ? "ok" : "warn",
  };
  const degraded = Object.values(checks).some((c) => c === "warn" || c === "error");
  return { status: degraded ? "degraded" : "ok", checks };
}
