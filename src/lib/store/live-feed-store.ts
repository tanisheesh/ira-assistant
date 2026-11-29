import { LiveFeedItem } from "../types";
import { getPendingFeedOps } from "./chat-outbox";
import { applyFeedOps } from "./history-merge";
import { isWorkerProcess } from "./process-role";
import { readKeyStrict, STORE_KEYS } from "./redis-core";

/** Live feed straight from Redis (+ pending worker ops), newest first, max 50. */
export async function listLiveFeed(): Promise<LiveFeedItem[]> {
  const base = await readKeyStrict<LiveFeedItem[]>(STORE_KEYS.liveFeed, []);
  const pendingOps = isWorkerProcess() ? getPendingFeedOps() : [];
  return pendingOps.length > 0 ? applyFeedOps(base, pendingOps) : base;
}
