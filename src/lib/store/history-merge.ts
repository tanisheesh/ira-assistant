import { ChatHistoryEntry, ChatMeta, ChatToneMode, LiveFeedItem } from "../types";

/**
 * Pure, deterministic merge functions shared by every writer (Vercel write-through and the
 * worker outbox). Redis only ever stores their output via compare-and-swap.
 */

export const MAX_MESSAGES_PER_CHAT = 60;

/**
 * Sub-millisecond epoch timestamp for ops and tombstones, so "queued before purge" vs
 * "queued after purge" is never ambiguous within the same millisecond.
 */
export function opTimestamp(): number {
  return performance.timeOrigin + performance.now();
}
export const MAX_LIVE_FEED = 50;

export type HistoryOp =
  | { type: "upsert"; entry: ChatHistoryEntry; at: number }
  | { type: "remove"; ids: string[]; at: number }
  | { type: "rekey"; from: string; to: string; at: number }
  | { type: "editText"; id: string; text: string; at: number };

export interface MetaPatch {
  set: Partial<Omit<ChatMeta, "chatId" | "updatedAt">>;
  /** Clears these optional fields (e.g. dossier on Clear Chat). */
  unset?: Array<keyof ChatMeta>;
  incMessageCount?: number;
  /** Raises messageCount to at least this value (history-sync). */
  minMessageCount?: number;
  at: number;
}

export type FeedOp =
  | { type: "add"; item: LiveFeedItem; at: number }
  | { type: "removeIds"; ids: string[]; at: number }
  | { type: "removeChats"; chatIds: string[]; at: number }
  | { type: "renameChat"; chatId: string; chatName: string; at: number }
  | { type: "editText"; id: string; text: string; at: number };

function legacySignature(e: ChatHistoryEntry): string {
  return `${e.timestamp.slice(0, 19)}|${e.senderJid}|${e.text.slice(0, 80)}`;
}

function insertChronologically(list: ChatHistoryEntry[], entry: ChatHistoryEntry) {
  let i = list.length;
  while (i > 0 && list[i - 1].timestamp > entry.timestamp) i--;
  list.splice(i, 0, entry);
}

/**
 * Applies ordered history operations to a chat list:
 * - upsert: dedups by `messageId` (merging fields) or by legacy text signature when id-less
 * - inserts chronologically, caps at 60, drops ops older than a Zero-Trace tombstone.
 */
export function applyHistoryOps(
  base: ChatHistoryEntry[],
  ops: HistoryOp[],
  opts: { tombstoneMs?: number | null; cap?: number } = {}
): ChatHistoryEntry[] {
  const tomb = opts.tombstoneMs ?? null;
  const list = base.map((e) => ({ ...e }));

  for (const op of ops) {
    if (tomb !== null && op.at <= tomb) continue;

    if (op.type === "upsert") {
      const entry = op.entry;
      const idx = entry.messageId
        ? list.findIndex((e) => e.messageId === entry.messageId)
        : list.findIndex((e) => !e.messageId && legacySignature(e) === legacySignature(entry));
      if (idx !== -1) {
        list[idx] = { ...list[idx], ...entry };
        continue;
      }
      insertChronologically(list, { ...entry });
      continue;
    }

    if (op.type === "remove") {
      const ids = new Set(op.ids);
      for (let i = list.length - 1; i >= 0; i--) {
        const id = list[i].messageId;
        if (id && ids.has(id)) list.splice(i, 1);
      }
      continue;
    }

    if (op.type === "editText") {
      for (const e of list) if (e.messageId === op.id) e.text = op.text;
      continue;
    }

    for (const e of list) {
      if (e.messageId === op.from) e.messageId = op.to;
      if (e.quotedMessageId === op.from) e.quotedMessageId = op.to;
      if (e.triggerMessageId === op.from) e.triggerMessageId = op.to;
    }
  }

  const cap = opts.cap ?? MAX_MESSAGES_PER_CHAT;
  return list.length > cap ? list.slice(-cap) : list;
}

export function isNumericOrPlaceholderName(s?: string): boolean {
  return (
    !s ||
    s === "Direct Chat" ||
    s.startsWith("Group (") ||
    /^\+?\d{7,}$/.test(s.replace(/[\s\-()]/g, ""))
  );
}

export function buildDefaultChatMeta(chatId: string, nowIso: string): ChatMeta {
  const isGroup = chatId.endsWith("@g.us");
  return {
    chatId,
    name: isGroup ? `Group (${chatId.slice(0, 8)})` : "Direct Chat",
    isGroup,
    tone: "auto" as ChatToneMode,
    participantNames: {},
    participantJids: [],
    messageCount: 0,
    updatedAt: nowIso,
  };
}

/** Applies ordered meta patches; keeps real names over numeric/placeholder ones. */
export function applyMetaPatches(
  base: ChatMeta | null,
  chatId: string,
  patches: MetaPatch[],
  opts: { tombstoneMs?: number | null; nowIso?: string } = {}
): ChatMeta | null {
  const tomb = opts.tombstoneMs ?? null;
  const live = patches.filter((p) => tomb === null || p.at > tomb);
  if (live.length === 0) return base;

  const nowIso = opts.nowIso || new Date().toISOString();
  let cur: ChatMeta = base ? { ...base } : buildDefaultChatMeta(chatId, nowIso);

  for (const p of live) {
    const { name, participantNames, participantJids, ...rest } = p.set;
    const nextName =
      name && (!isNumericOrPlaceholderName(name) || isNumericOrPlaceholderName(cur.name))
        ? name
        : cur.name;
    cur = {
      ...cur,
      ...rest,
      name: nextName,
      participantNames: { ...(cur.participantNames || {}), ...(participantNames || {}) },
      participantJids:
        participantJids && participantJids.length > 0
          ? Array.from(new Set([...(cur.participantJids || []), ...participantJids]))
          : cur.participantJids || [],
    };
    for (const field of p.unset || []) {
      if (field !== "chatId" && field !== "name" && field !== "isGroup" && field !== "tone") {
        delete (cur as Partial<ChatMeta>)[field];
      }
    }
    if (p.minMessageCount !== undefined) {
      cur.messageCount = Math.max(cur.messageCount || 0, p.minMessageCount);
    }
    if (p.incMessageCount) cur.messageCount = (cur.messageCount || 0) + p.incMessageCount;
  }
  cur.chatId = chatId;
  cur.updatedAt = nowIso;
  return cur;
}

/** Applies feed ops (newest first, max 50), dropping items of tombstoned chats. */
export function applyFeedOps(
  base: LiveFeedItem[],
  ops: FeedOp[],
  tombstones: Record<string, number> = {}
): LiveFeedItem[] {
  let list = base.slice();
  for (const op of ops) {
    if (op.type === "add") {
      const tomb = tombstones[op.item.chatId];
      if (tomb !== undefined && op.at <= tomb) continue;
      if (list.some((i) => i.id === op.item.id)) continue;
      list.push(op.item);
    } else if (op.type === "removeIds") {
      const ids = new Set(op.ids);
      list = list.filter((i) => !ids.has(i.id));
    } else if (op.type === "removeChats") {
      const ids = new Set(op.chatIds);
      list = list.filter((i) => !ids.has(i.chatId));
    } else if (op.type === "editText") {
      list = list.map((i) => (i.id === op.id ? { ...i, text: op.text } : i));
    } else {
      list = list.map((i) => (i.chatId === op.chatId ? { ...i, chatName: op.chatName } : i));
    }
  }
  list.sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
  return list.slice(0, MAX_LIVE_FEED);
}
