import { commitChatOps, commitFeedOps, CommitResult } from "./chat-commit";
import { enqueueFeedOp, enqueueHistoryOp, enqueueMetaPatch, flushChatOutbox } from "./chat-outbox";
import { FeedOp, HistoryOp, MetaPatch } from "./history-merge";
import { isWorkerProcess } from "./process-role";

/**
 * Single routing point for chat writes:
 * - worker: queue in the outbox (optionally flush this chat now)
 * - serverless: compare-and-swap straight into Redis
 */
export async function submitChatOps(
  chatId: string,
  ops: { history?: HistoryOp[]; meta?: MetaPatch[] },
  flushImmediately = false
): Promise<CommitResult | null> {
  const history = ops.history || [];
  const meta = ops.meta || [];
  if (history.length === 0 && meta.length === 0) return null;

  if (isWorkerProcess()) {
    for (const op of history) enqueueHistoryOp(chatId, op);
    for (const p of meta) enqueueMetaPatch(chatId, p);
    if (flushImmediately) await flushChatOutbox([chatId]);
    return null;
  }
  return commitChatOps([{ chatId, historyOps: history, metaPatches: meta }]);
}

export async function submitFeedOps(ops: FeedOp[], flushImmediately = false): Promise<void> {
  if (ops.length === 0) return;
  if (isWorkerProcess()) {
    for (const op of ops) enqueueFeedOp(op);
    if (flushImmediately) await flushChatOutbox([]);
    return;
  }
  await commitFeedOps(ops);
}
