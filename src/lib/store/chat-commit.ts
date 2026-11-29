import { ChatHistoryEntry, ChatMeta, LiveFeedItem } from "../types";
import { casUpdate, CasNext, KEEP } from "./cas";
import {
  applyFeedOps,
  applyHistoryOps,
  applyMetaPatches,
  FeedOp,
  HistoryOp,
  MetaPatch,
} from "./history-merge";
import { STORE_KEYS } from "./redis-core";

export interface ChatOpsBatch {
  chatId: string;
  historyOps: HistoryOp[];
  metaPatches: MetaPatch[];
}

export interface CommitResult {
  history: Map<string, ChatHistoryEntry[]>;
  meta: Map<string, ChatMeta | null>;
}

export function historyKey(chatId: string): string {
  return `${STORE_KEYS.chatPrefix}${chatId}`;
}

export function tombKey(chatId: string): string {
  return `${STORE_KEYS.chatTombPrefix}${chatId}`;
}

export function parseTomb(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  return JSON.parse(raw) as T;
}

/**
 * Atomically applies history ops + meta patches for a few chats in ONE compare-and-swap,
 * honouring Zero-Trace tombstones written by any process. Callers chunk large batches.
 */
export async function commitChatOps(batch: ChatOpsBatch[]): Promise<CommitResult> {
  const historyChats = batch.filter((b) => b.historyOps.length > 0);
  const metaChats = batch.filter((b) => b.metaPatches.length > 0);
  const tombChats = Array.from(new Set(batch.map((b) => b.chatId)));

  const keys = [...historyChats.map((b) => historyKey(b.chatId)), ...tombChats.map(tombKey)];
  const metaFields = metaChats.map((b) => b.chatId);

  return casUpdate<CommitResult>(
    {
      keys,
      hash:
        metaFields.length > 0 ? { key: STORE_KEYS.chatsMetaHash, fields: metaFields } : undefined,
    },
    (snap) => {
      const tombs = new Map<string, number | null>();
      tombChats.forEach((cid, i) => tombs.set(cid, parseTomb(snap.keys[historyChats.length + i])));

      const result: CommitResult = { history: new Map(), meta: new Map() };
      const keyPlan: CasNext[] = keys.map((): CasNext => KEEP);
      historyChats.forEach((b, i) => {
        const raw = snap.keys[i];
        const next = applyHistoryOps(parseJson<ChatHistoryEntry[]>(raw, []), b.historyOps, {
          tombstoneMs: tombs.get(b.chatId),
        });
        result.history.set(b.chatId, next);
        const serialized = JSON.stringify(next);
        if (serialized !== raw && !(raw === null && next.length === 0)) keyPlan[i] = serialized;
      });

      const nowIso = new Date().toISOString();
      const hashPlan: CasNext[] = metaChats.map((b, i) => {
        const raw = snap.hashFields[i];
        const base = parseJson<ChatMeta | null>(raw, null);
        const next = applyMetaPatches(base, b.chatId, b.metaPatches, {
          tombstoneMs: tombs.get(b.chatId),
          nowIso,
        });
        result.meta.set(b.chatId, next);
        if (!next || next === base) return KEEP;
        return JSON.stringify(next);
      });

      return { plan: { keys: keyPlan, hashFields: hashPlan }, result };
    }
  );
}

/** Atomically applies live-feed ops, dropping items of chats purged after the op was queued. */
export async function commitFeedOps(ops: FeedOp[]): Promise<LiveFeedItem[]> {
  const chatIds = Array.from(
    new Set(ops.flatMap((op) => (op.type === "add" ? [op.item.chatId] : [])))
  );
  const keys = [STORE_KEYS.liveFeed, ...chatIds.map(tombKey)];
  return casUpdate<LiveFeedItem[]>({ keys }, (snap) => {
    const tombs: Record<string, number> = {};
    chatIds.forEach((cid, i) => {
      const t = parseTomb(snap.keys[i + 1]);
      if (t !== null) tombs[cid] = t;
    });
    const raw = snap.keys[0];
    const next = applyFeedOps(parseJson<LiveFeedItem[]>(raw, []), ops, tombs);
    const serialized = JSON.stringify(next);
    const keyPlan: CasNext[] = [
      serialized === raw ? KEEP : serialized,
      ...chatIds.map((): CasNext => KEEP),
    ];
    return {
      plan: { keys: keyPlan },
      result: next,
    };
  });
}
