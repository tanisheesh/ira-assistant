import { ChatHistoryEntry } from "../types";
import { historyKey, parseTomb, tombKey } from "./chat-commit";
import { refreshChatPreview } from "./chat-meta-store";
import { getPendingHistoryOps } from "./chat-outbox";
import { listLiveFeed } from "./live-feed-store";
import { submitChatOps, submitFeedOps } from "./chat-writer";
import { applyHistoryOps, HistoryOp, MAX_MESSAGES_PER_CHAT, opTimestamp } from "./history-merge";
import { isWorkerProcess } from "./process-role";
import { isSafeRecordKey, redisExec } from "./redis-core";
import { deleteSentMessages } from "./sent-messages";

function assertChatId(chatId: string) {
  if (!isSafeRecordKey(chatId)) throw new Error("Invalid chatId");
}

/**
 * Reads the authoritative chat history from Redis (never a stale per-instance copy) and,
 * on the worker, overlays writes still waiting in the outbox.
 */
export async function getChatHistory(chatId: string, limit = 30): Promise<ChatHistoryEntry[]> {
  if (!isSafeRecordKey(chatId)) return [];
  const [raw, tombRaw] =
    (await redisExec<(string | null)[]>(["MGET", historyKey(chatId), tombKey(chatId)])) || [];
  const base = raw ? (JSON.parse(raw) as ChatHistoryEntry[]) : [];
  const pendingOps = isWorkerProcess() ? getPendingHistoryOps(chatId) : [];
  const merged =
    pendingOps.length > 0
      ? applyHistoryOps(base, pendingOps, { tombstoneMs: parseTomb(tombRaw ?? null) })
      : base;
  return merged.slice(-limit);
}

export async function appendChatHistory(
  chatId: string,
  entry: ChatHistoryEntry,
  flushImmediately = false
): Promise<void> {
  assertChatId(chatId);
  await submitChatOps(
    chatId,
    { history: [{ type: "upsert", entry, at: opTimestamp() }] },
    flushImmediately
  );
}

/**
 * Re-keys a locally generated history id (e.g. `<trigger>:reply`) to the real WhatsApp
 * `sent.key.id`, so deleting/revoking Ira's message on WhatsApp removes the exact entry.
 */
export async function rekeyChatHistoryEntry(
  chatId: string,
  fromId: string,
  toId: string
): Promise<void> {
  if (!fromId || !toId || fromId === toId) return;
  assertChatId(chatId);
  await submitChatOps(chatId, {
    history: [{ type: "rekey", from: fromId, to: toId, at: opTimestamp() }],
  });
}

/** Applies a WhatsApp message edit to the stored entry + live feed (no re-trigger). */
export async function editChatHistoryEntry(
  chatId: string,
  messageId: string,
  text: string
): Promise<void> {
  if (!messageId || !text) return;
  assertChatId(chatId);
  const at = opTimestamp();
  await submitChatOps(chatId, { history: [{ type: "editText", id: messageId, text, at }] });
  await submitFeedOps([{ type: "editText", id: messageId, text: text.slice(0, 260), at }]);
}

export async function removeChatHistoryEntries(
  chatId: string,
  ids: string[],
  flushImmediately = true
): Promise<void> {
  if (ids.length === 0) return;
  assertChatId(chatId);
  await submitChatOps(
    chatId,
    { history: [{ type: "remove", ids, at: opTimestamp() }] },
    flushImmediately
  );
}

export async function mergeHistoricalChatMessages(
  chatId: string,
  incoming: ChatHistoryEntry[]
): Promise<number> {
  if (incoming.length === 0) return 0;
  assertChatId(chatId);
  const at = opTimestamp();
  const sorted = incoming
    .slice()
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
    .slice(-MAX_MESSAGES_PER_CHAT);
  const ops: HistoryOp[] = sorted.map((entry) => ({ type: "upsert", entry, at }));
  await submitChatOps(chatId, { history: ops }, true);
  return incoming.length;
}

/**
 * Surgically removes deleted/revoked message(s) from every alias' history + the live feed,
 * then refreshes `lastMessagePreview` so deleted text leaves zero trace.
 */
export async function deleteMessagesFromChatStore(params: {
  chatIds: string[];
  messageIds: string[];
}): Promise<{ historyRemoved: number; feedRemoved: number; affectedChatIds: string[] }> {
  const ids = Array.from(new Set(params.messageIds.filter(Boolean)));
  if (ids.length === 0) return { historyRemoved: 0, feedRemoved: 0, affectedChatIds: [] };
  const idSet = new Set(ids);
  const chatIds = Array.from(new Set(params.chatIds.filter((c) => isSafeRecordKey(c))));
  await deleteSentMessages(chatIds, ids);

  let historyRemoved = 0;
  const affectedChatIds: string[] = [];
  for (const chatId of chatIds) {
    const before = await getChatHistory(chatId, MAX_MESSAGES_PER_CHAT);
    const matches = before.filter((e) => e.messageId && idSet.has(e.messageId)).length;
    if (matches === 0) continue;
    await removeChatHistoryEntries(chatId, ids, true);
    historyRemoved += matches;
    affectedChatIds.push(chatId);
  }

  for (const chatId of affectedChatIds) {
    await refreshChatPreview(chatId, await getChatHistory(chatId, 1));
  }

  const feedBefore = await listLiveFeed();
  const feedRemoved = feedBefore.filter((i) => idSet.has(i.id)).length;
  if (feedRemoved > 0) {
    await submitFeedOps([{ type: "removeIds", ids, at: opTimestamp() }], true);
  }

  return { historyRemoved, feedRemoved, affectedChatIds };
}
