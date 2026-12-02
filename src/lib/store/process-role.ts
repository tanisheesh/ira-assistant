/**
 * Which process is running the store. The Render worker batches high-volume passive
 * writes in an outbox (flushed every 12s); every other process (Vercel serverless,
 * scripts, tests) writes straight through with compare-and-swap. RAM is never treated
 * as a source of truth in either role.
 */
export type StoreProcessRole = "worker" | "serverless";

let role: StoreProcessRole = "serverless";

export function setStoreProcessRole(next: StoreProcessRole) {
  role = next;
}

export function getStoreProcessRole(): StoreProcessRole {
  return role;
}

export function isWorkerProcess(): boolean {
  return role === "worker";
}
