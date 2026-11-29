import { ChatMeta, LiveFeedItem } from "../types";
import { casUpdate, CasNext, DELETE, KEEP } from "./cas";
import { historyKey, tombKey } from "./chat-commit";
import { discardOutboxForChats } from "./chat-outbox";
import { opTimestamp } from "./history-merge";
import { invalidateWorkerMetaSnapshot } from "./chat-meta-store";
import { isSafeRecordKey, redisExec, STORE_KEYS } from "./redis-core";

/** Tombstones outlive any realistic outbox flush lag across processes. */
const TOMBSTONE_TTL_SECONDS = 15 * 60;

const CLEARED_META_FIELDS: Array<keyof ChatMeta> = [
  "lastMessagePreview",
  "lastSenderName",
  "lastMessageAt",
  "historySummary",
  "historyDigestedAt",
  "historyMessagesIndexed",
];

/**
 * Zero-Trace purge of chat history, live feed and chat meta for every alias, safe across
 * processes: a tombstone is written FIRST, so any write queued earlier by another process
 * (e.g. the worker outbox) is dropped at flush time instead of resurrecting the chat.
 * - `clear`: wipes messages + feed + dossier/preview, keeps the chat entry with count 0
 * - `delete`: removes the chat entry entirely
 */
export async function purgeChatFromStore(
  rawChatIds: string[],
  mode: "clear" | "delete"
): Promise<{ historyCleared: number; feedRemoved: number; metaAffected: number }> {
  const chatIds = Array.from(new Set(rawChatIds.filter((c) => isSafeRecordKey(c))));
  if (chatIds.length === 0) return { historyCleared: 0, feedRemoved: 0, metaAffected: 0 };

  const purgedAt = opTimestamp();
  for (const cid of chatIds) {
    await redisExec(["SET", tombKey(cid), String(purgedAt), "EX", TOMBSTONE_TTL_SECONDS]);
  }
  discardOutboxForChats(chatIds);
  invalidateWorkerMetaSnapshot();

  const targetSet = new Set(chatIds);
  const keys = [...chatIds.map(historyKey), STORE_KEYS.liveFeed];
  const nowIso = new Date().toISOString();

  const res = await casUpdate(
    { keys, hash: { key: STORE_KEYS.chatsMetaHash, fields: chatIds } },
    (snap) => {
      let historyCleared = 0;
      const keyPlan: CasNext[] = chatIds.map((_, i) => {
        if (snap.keys[i] === null) return KEEP;
        historyCleared++;
        return DELETE;
      });

      const feedRaw = snap.keys[chatIds.length];
      const feed = feedRaw ? (JSON.parse(feedRaw) as LiveFeedItem[]) : [];
      const nextFeed = feed.filter((item) => !targetSet.has(item.chatId));
      const feedRemoved = feed.length - nextFeed.length;
      keyPlan.push(feedRemoved > 0 ? JSON.stringify(nextFeed) : KEEP);

      let metaAffected = 0;
      const hashPlan: CasNext[] = chatIds.map((_, i) => {
        const raw = snap.hashFields[i];
        if (!raw) return KEEP;
        metaAffected++;
        if (mode === "delete") return DELETE;
        const cleared: ChatMeta = {
          ...(JSON.parse(raw) as ChatMeta),
          messageCount: 0,
          updatedAt: nowIso,
        };
        for (const f of CLEARED_META_FIELDS) delete cleared[f];
        return JSON.stringify(cleared);
      });

      return {
        plan: { keys: keyPlan, hashFields: hashPlan },
        result: { historyCleared, feedRemoved, metaAffected },
      };
    }
  );

  // Purge again locally in case ops were queued while the CAS was in flight.
  discardOutboxForChats(chatIds);
  return res;
}
