import { logger } from "../logger";
import { ChatHistoryEntry, ChatMeta } from "../types";
import { casUpdate, DELETE, KEEP } from "./cas";
import { commitChatOps } from "./chat-commit";
import { flushChatOutbox, getPendingMetaPatches, listChatsWithPendingMeta } from "./chat-outbox";
import { submitChatOps, submitFeedOps } from "./chat-writer";
import {
  applyMetaPatches,
  buildDefaultChatMeta,
  FeedOp,
  isNumericOrPlaceholderName,
  MetaPatch,
  opTimestamp,
} from "./history-merge";
import { isWorkerProcess } from "./process-role";
import { isSafeRecordKey, readKeyStrict, redisExec, STORE_KEYS } from "./redis-core";

const WORKER_META_SNAPSHOT_TTL_MS = 10_000;
let workerMetaSnapshot: { at: number; map: Map<string, ChatMeta> } | null = null;

function toRecord(map: Map<string, ChatMeta>): Record<string, ChatMeta> {
  const out: Record<string, ChatMeta> = Object.create(null);
  for (const [k, v] of map.entries()) if (isSafeRecordKey(k)) out[k] = v;
  return out;
}

async function loadMetaHash(): Promise<Map<string, ChatMeta>> {
  const raw = (await redisExec<string[]>(["HGETALL", STORE_KEYS.chatsMetaHash])) || [];
  const map = new Map<string, ChatMeta>();
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const cid = raw[i];
    if (!cid || !isSafeRecordKey(cid)) continue;
    try {
      map.set(cid, JSON.parse(raw[i + 1]) as ChatMeta);
    } catch (err) {
      logger.warn("IraStore", "Skipping corrupt chatMeta hash entry", { cid, err: String(err) });
    }
  }
  if (map.size > 0) return map;

  // One-time migration from the legacy single-blob key.
  const legacy = await readKeyStrict<Record<string, ChatMeta>>(STORE_KEYS.chatsMetaLegacy, {});
  const entries = Object.entries(legacy).filter(([k, v]) => isSafeRecordKey(k) && v);
  for (let i = 0; i < entries.length; i += 40) {
    const args: string[] = ["HSET", STORE_KEYS.chatsMetaHash];
    for (const [k, v] of entries.slice(i, i + 40)) args.push(k, JSON.stringify(v));
    await redisExec(args);
  }
  return new Map(entries);
}

function overlayPending(chatId: string, base: ChatMeta | null): ChatMeta | null {
  if (!isWorkerProcess()) return base;
  const patches = getPendingMetaPatches(chatId);
  return patches.length > 0 ? applyMetaPatches(base, chatId, patches) : base;
}

export async function getAllChatMeta(forceRefresh = false): Promise<Record<string, ChatMeta>> {
  let map: Map<string, ChatMeta>;
  const now = Date.now();
  if (
    isWorkerProcess() &&
    !forceRefresh &&
    workerMetaSnapshot &&
    now - workerMetaSnapshot.at < WORKER_META_SNAPSHOT_TTL_MS
  ) {
    map = new Map(workerMetaSnapshot.map);
  } else {
    map = await loadMetaHash();
    if (isWorkerProcess()) workerMetaSnapshot = { at: now, map: new Map(map) };
  }

  if (isWorkerProcess()) {
    for (const cid of listChatsWithPendingMeta()) {
      const merged = overlayPending(cid, map.get(cid) || null);
      if (merged) map.set(cid, merged);
    }
  }
  return toRecord(map);
}

export async function countChatMeta(): Promise<number> {
  return (await redisExec<number>(["HLEN", STORE_KEYS.chatsMetaHash])) || 0;
}

export async function getChatMeta(chatId: string): Promise<ChatMeta | null> {
  if (!isSafeRecordKey(chatId)) return null;
  const raw = await redisExec<string>(["HGET", STORE_KEYS.chatsMetaHash, chatId]);
  let base: ChatMeta | null = null;
  if (raw) {
    try {
      base = JSON.parse(raw) as ChatMeta;
    } catch (err) {
      logger.warn("IraStore", "Corrupt single chatMeta entry", { chatId, err: String(err) });
    }
  }
  return overlayPending(chatId, base);
}

/** Patches one chat's metadata atomically (never overwrites concurrent dashboard edits). */
export async function upsertChatMeta(
  chatId: string,
  patch: Partial<Omit<ChatMeta, "chatId">>,
  flushImmediately = true
): Promise<ChatMeta> {
  if (!isSafeRecordKey(chatId)) throw new Error("Invalid chatId");
  const set: MetaPatch["set"] = { ...patch };
  delete (set as Partial<ChatMeta>).updatedAt;
  const metaPatch: MetaPatch = { set, at: opTimestamp() };
  const res = await submitChatOps(chatId, { meta: [metaPatch] }, flushImmediately);
  const fromCommit = res?.meta.get(chatId);
  if (fromCommit) return fromCommit;
  return (await getChatMeta(chatId)) || buildDefaultChatMeta(chatId, new Date().toISOString());
}

/** Passive live-reader bookkeeping: count++, preview, and live feed — zero extra reads. */
export async function recordContinuousChatRead(params: {
  messageId: string;
  chatId: string;
  chatName: string;
  isGroup: boolean;
  senderName: string;
  fromMe: boolean;
  text: string;
  timestampISO: string;
}): Promise<void> {
  if (!isSafeRecordKey(params.chatId)) return;
  const at = opTimestamp();
  await submitChatOps(params.chatId, {
    meta: [
      {
        set: {
          name: params.chatName,
          isGroup: params.isGroup,
          lastMessagePreview: params.text.slice(0, 140),
          lastSenderName: params.senderName,
          lastMessageAt: params.timestampISO,
        },
        incMessageCount: 1,
        at,
      },
    ],
  });
  await submitFeedOps([
    {
      type: "add",
      at,
      item: {
        id: params.messageId,
        chatId: params.chatId,
        chatName: params.chatName,
        isGroup: params.isGroup,
        senderName: params.senderName,
        fromMe: params.fromMe,
        text: params.text.slice(0, 260),
        timestamp: params.timestampISO,
      },
    },
  ]);
}

/** Re-derives `lastMessagePreview` after message deletes (or clears it when history is empty). */
export async function refreshChatPreview(
  chatId: string,
  lastEntries: ChatHistoryEntry[]
): Promise<void> {
  const meta = await getChatMeta(chatId);
  if (!meta) return;
  const last = lastEntries[lastEntries.length - 1];
  const patch: MetaPatch = last
    ? {
        set: {
          lastMessagePreview: last.text.slice(0, 140),
          lastSenderName: last.senderName,
          lastMessageAt: last.timestamp,
        },
        at: opTimestamp(),
      }
    : { set: {}, unset: ["lastMessagePreview", "lastSenderName"], at: opTimestamp() };
  await submitChatOps(chatId, { meta: [patch] }, true);
}

export async function healStoredChatsAndFeed(
  resolveName: (chatId: string, isGroup: boolean) => string | undefined,
  humanizeDossier?: (text: string, participantNames?: Record<string, string>) => string
): Promise<{ chatsHealed: number; dossiersHealed: number; feedHealed: number }> {
  if (isWorkerProcess()) await flushChatOutbox();
  const allMeta = await getAllChatMeta(true);
  let chatsHealed = 0;
  let dossiersHealed = 0;
  const batch: Array<{ chatId: string; historyOps: []; metaPatches: MetaPatch[] }> = [];
  const feedOps: FeedOp[] = [];
  const at = opTimestamp();

  for (const [cid, meta] of Object.entries(allMeta)) {
    const set: MetaPatch["set"] = {};
    if (!meta.isGroup && isNumericOrPlaceholderName(meta.name)) {
      const better = resolveName(cid, false);
      if (better && better !== meta.name) {
        set.name = better;
        chatsHealed++;
        feedOps.push({ type: "renameChat", chatId: cid, chatName: better, at });
      }
    }
    if (humanizeDossier && meta.historySummary) {
      const cleaned = humanizeDossier(meta.historySummary, meta.participantNames);
      if (cleaned !== meta.historySummary) {
        set.historySummary = cleaned;
        dossiersHealed++;
      }
    }
    if (Object.keys(set).length > 0)
      batch.push({ chatId: cid, historyOps: [], metaPatches: [{ set, at }] });
  }

  for (let i = 0; i < batch.length; i += 20) await commitChatOps(batch.slice(i, i + 20));
  await submitFeedOps(feedOps, true);
  workerMetaSnapshot = null;
  return { chatsHealed, dossiersHealed, feedHealed: feedOps.length };
}

/** Removes empty 0-message phantom stubs, re-checking atomically that they are still empty. */
export async function pruneEmptyPhantomChats(): Promise<number> {
  if (isWorkerProcess()) await flushChatOutbox();
  const all = await getAllChatMeta(true);
  const isEmpty = (m: ChatMeta | null) =>
    Boolean(m) &&
    (!m!.messageCount || m!.messageCount === 0) &&
    !m!.lastMessageAt &&
    !m!.historySummary;
  const emptyIds = Object.entries(all)
    .filter(([cid, m]) => isSafeRecordKey(cid) && isEmpty(m))
    .map(([cid]) => cid);

  let removed = 0;
  for (let i = 0; i < emptyIds.length; i += 40) {
    const fields = emptyIds.slice(i, i + 40);
    removed += await casUpdate<number>(
      { keys: [], hash: { key: STORE_KEYS.chatsMetaHash, fields } },
      (snap) => {
        let count = 0;
        const plan = fields.map((_, idx) => {
          const raw = snap.hashFields[idx];
          const meta = raw ? (JSON.parse(raw) as ChatMeta) : null;
          if (!isEmpty(meta)) return KEEP;
          count++;
          return DELETE;
        });
        return { plan: { keys: [], hashFields: plan }, result: count };
      }
    );
  }
  workerMetaSnapshot = null;
  return removed;
}

export function invalidateWorkerMetaSnapshot() {
  workerMetaSnapshot = null;
}
