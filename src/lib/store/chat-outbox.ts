import { logger } from "../logger";
import { ChatOpsBatch, commitChatOps, commitFeedOps } from "./chat-commit";
import { FeedOp, HistoryOp, MetaPatch } from "./history-merge";

/**
 * Worker-only outbox of pending chat writes. It is NEVER a read source on its own:
 * readers always fetch Redis and overlay these pending ops, so dashboard edits made by
 * other processes are never shadowed or overwritten.
 */

interface PendingChat {
  history: HistoryOp[];
  meta: MetaPatch[];
}

const pending = new Map<string, PendingChat>();
let pendingFeed: FeedOp[] = [];
let flushChain: Promise<unknown> = Promise.resolve();

const MAX_OPS_PER_CHAT = 400;
const CHATS_PER_COMMIT = 8;

function slot(chatId: string): PendingChat {
  let s = pending.get(chatId);
  if (!s) {
    s = { history: [], meta: [] };
    pending.set(chatId, s);
  }
  return s;
}

export function enqueueHistoryOp(chatId: string, op: HistoryOp) {
  const s = slot(chatId);
  s.history.push(op);
  if (s.history.length > MAX_OPS_PER_CHAT) {
    s.history.splice(0, s.history.length - MAX_OPS_PER_CHAT);
    logger.warn("ChatOutbox", "Pending history ops capped (Redis flush lagging)", { chatId });
  }
}

export function enqueueMetaPatch(chatId: string, patch: MetaPatch) {
  const s = slot(chatId);
  s.meta.push(patch);
  if (s.meta.length > MAX_OPS_PER_CHAT) s.meta.splice(0, s.meta.length - MAX_OPS_PER_CHAT);
}

export function enqueueFeedOp(op: FeedOp) {
  pendingFeed.push(op);
  if (pendingFeed.length > MAX_OPS_PER_CHAT)
    pendingFeed.splice(0, pendingFeed.length - MAX_OPS_PER_CHAT);
}

export function getPendingHistoryOps(chatId: string): HistoryOp[] {
  return pending.get(chatId)?.history.slice() || [];
}

export function getPendingMetaPatches(chatId: string): MetaPatch[] {
  return pending.get(chatId)?.meta.slice() || [];
}

export function listChatsWithPendingMeta(): string[] {
  return Array.from(pending.entries())
    .filter(([, s]) => s.meta.length > 0)
    .map(([cid]) => cid);
}

export function getPendingFeedOps(): FeedOp[] {
  return pendingFeed.slice();
}

export function hasPendingOutbox(chatId?: string): boolean {
  if (chatId) {
    const s = pending.get(chatId);
    return Boolean(s && (s.history.length > 0 || s.meta.length > 0));
  }
  return pending.size > 0 || pendingFeed.length > 0;
}

/** Zero-Trace: drops every locally queued write for purged chats (all aliases). */
export function discardOutboxForChats(chatIds: string[]) {
  const ids = new Set(chatIds);
  for (const cid of ids) pending.delete(cid);
  pendingFeed = pendingFeed.filter((op) => !(op.type === "add" && ids.has(op.item.chatId)));
}

async function flushOnce(chatIds?: string[]): Promise<number> {
  const targets = (
    chatIds ? chatIds.filter((c) => pending.has(c)) : Array.from(pending.keys())
  ).filter((cid) => hasPendingOutbox(cid));
  let flushed = 0;

  for (let i = 0; i < targets.length; i += CHATS_PER_COMMIT) {
    const chunk = targets.slice(i, i + CHATS_PER_COMMIT);
    const batch: ChatOpsBatch[] = chunk.map((chatId) => {
      const s = pending.get(chatId)!;
      return { chatId, historyOps: s.history.slice(), metaPatches: s.meta.slice() };
    });
    try {
      await commitChatOps(batch);
    } catch (err) {
      logger.warn("ChatOutbox", "Chat flush failed; ops kept for next tick", { err: String(err) });
      continue;
    }
    for (const b of batch) {
      const s = pending.get(b.chatId);
      if (!s) continue;
      const doneHistory = new Set(b.historyOps);
      const doneMeta = new Set(b.metaPatches);
      s.history = s.history.filter((op) => !doneHistory.has(op));
      s.meta = s.meta.filter((p) => !doneMeta.has(p));
      if (s.history.length === 0 && s.meta.length === 0) pending.delete(b.chatId);
      flushed++;
    }
  }

  if (pendingFeed.length > 0) {
    const ops = pendingFeed.slice();
    try {
      await commitFeedOps(ops);
      const done = new Set(ops);
      pendingFeed = pendingFeed.filter((op) => !done.has(op));
    } catch (err) {
      logger.warn("ChatOutbox", "Live feed flush failed; ops kept", { err: String(err) });
    }
  }
  return flushed;
}

/** Serialized flush of pending ops (all chats, or only the given chats + the live feed). */
export function flushChatOutbox(chatIds?: string[]): Promise<number> {
  const run = flushChain.then(() => flushOnce(chatIds));
  flushChain = run.catch(() => undefined);
  return run;
}

export function resetChatOutboxForTest() {
  pending.clear();
  pendingFeed = [];
}
