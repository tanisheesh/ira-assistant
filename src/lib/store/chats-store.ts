import { logger } from "../logger";
import { ChatHistoryEntry, ChatMeta, ChatToneMode, HistorySyncState, LiveFeedItem } from "../types";
import {
  DEFAULT_HISTORY_SYNC,
  isRedisConfigured,
  isSafeRecordKey,
  readKey,
  redisCommand,
  STORE_KEYS,
  writeKey,
} from "./redis-core";

let chatsMetaRam: Map<string, ChatMeta> | null = null;
const dirtyMetaChatIds = new Set<string>();

let liveFeedRam: LiveFeedItem[] | null = null;
let liveFeedDirty = false;
const MAX_LIVE_FEED = 50;

const chatHistoryRam = new Map<string, ChatHistoryEntry[]>();
const dirtyChatIds = new Set<string>();
const MAX_MESSAGES_PER_CHAT = 60;

function chatsMetaMapToRecord(map: Map<string, ChatMeta>): Record<string, ChatMeta> {
  const out: Record<string, ChatMeta> = Object.create(null);
  for (const [k, v] of map.entries()) {
    if (isSafeRecordKey(k)) out[k] = v;
  }
  return out;
}

function recordToChatsMetaMap(record: Record<string, ChatMeta>): Map<string, ChatMeta> {
  const map = new Map<string, ChatMeta>();
  for (const [k, v] of Object.entries(record)) {
    if (isSafeRecordKey(k) && v) map.set(k, v);
  }
  return map;
}

const isNumericOrPlaceholder = (s?: string) =>
  !s ||
  s === "Direct Chat" ||
  s.startsWith("Group (") ||
  /^\+?\d{7,}$/.test(s.replace(/[\s\-()]/g, ""));

export async function getAllChatMeta(forceRefresh = false): Promise<Record<string, ChatMeta>> {
  if (!forceRefresh && chatsMetaRam) {
    return chatsMetaMapToRecord(chatsMetaRam);
  }

  if (isRedisConfigured()) {
    const rawHash = await redisCommand<string[]>(["HGETALL", STORE_KEYS.chatsMetaHash]);
    if (Array.isArray(rawHash) && rawHash.length >= 2) {
      const parsedMap = new Map<string, ChatMeta>();
      for (let i = 0; i < rawHash.length; i += 2) {
        const cid = rawHash[i];
        const val = rawHash[i + 1];
        if (!cid || !val || !isSafeRecordKey(cid)) continue;
        try {
          parsedMap.set(cid, JSON.parse(val) as ChatMeta);
        } catch (err) {
          logger.warn("IraStore", "Skipping corrupt chatMeta hash entry", {
            cid,
            err: String(err),
          });
        }
      }
      chatsMetaRam = parsedMap;
      return chatsMetaMapToRecord(chatsMetaRam);
    }

    const legacy = await readKey<Record<string, ChatMeta>>(
      STORE_KEYS.chatsMetaLegacy,
      {},
      true,
      5000
    );
    const map = recordToChatsMetaMap(legacy);
    const entries = Array.from(map.entries());
    if (entries.length > 0) {
      for (let i = 0; i < entries.length; i += 40) {
        const chunk = entries.slice(i, i + 40);
        const args: string[] = ["HSET", STORE_KEYS.chatsMetaHash];
        for (const [k, v] of chunk) args.push(k, JSON.stringify(v));
        await redisCommand(args);
      }
    }
    chatsMetaRam = map;
    return chatsMetaMapToRecord(chatsMetaRam);
  }

  const stored = await readKey<Record<string, ChatMeta>>(
    STORE_KEYS.chatsMetaLegacy,
    {},
    forceRefresh,
    5000
  );
  chatsMetaRam = recordToChatsMetaMap(stored);
  return chatsMetaMapToRecord(chatsMetaRam);
}

export async function getChatMeta(chatId: string): Promise<ChatMeta | null> {
  if (!isSafeRecordKey(chatId)) return null;
  if (chatsMetaRam?.has(chatId)) return chatsMetaRam.get(chatId) || null;
  if (isRedisConfigured()) {
    const raw = await redisCommand<string>(["HGET", STORE_KEYS.chatsMetaHash, chatId]);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as ChatMeta;
        if (chatsMetaRam) chatsMetaRam.set(chatId, parsed);
        return parsed;
      } catch (err) {
        logger.warn("IraStore", "Corrupt single chatMeta entry", { chatId, err: String(err) });
      }
    }
  }
  const all = await getAllChatMeta();
  return all[chatId] || null;
}

export async function upsertChatMeta(
  chatId: string,
  patch: Partial<Omit<ChatMeta, "chatId">>,
  flushImmediately = true
): Promise<ChatMeta> {
  let existing: ChatMeta | null = null;
  if (flushImmediately && isRedisConfigured()) {
    const raw = await redisCommand<string>(["HGET", STORE_KEYS.chatsMetaHash, chatId]);
    if (raw) {
      try {
        existing = JSON.parse(raw) as ChatMeta;
      } catch {
        existing = null;
      }
    }
  }
  if (!existing) {
    const all = await getAllChatMeta(false);
    existing = all[chatId] || null;
  }

  const base: ChatMeta = existing || {
    chatId,
    name: chatId.endsWith("@g.us") ? `Group (${chatId.slice(0, 8)})` : "Direct Chat",
    isGroup: chatId.endsWith("@g.us"),
    tone: "auto" as ChatToneMode,
    participantNames: {},
    participantJids: [],
    messageCount: 0,
    updatedAt: new Date().toISOString(),
  };

  const nextName =
    patch.name && (!isNumericOrPlaceholder(patch.name) || isNumericOrPlaceholder(base.name))
      ? patch.name
      : base.name;

  const merged: ChatMeta = {
    ...base,
    ...patch,
    name: nextName,
    participantNames: {
      ...(base.participantNames || {}),
      ...(patch.participantNames || {}),
    },
    participantJids:
      patch.participantJids && patch.participantJids.length > 0
        ? Array.from(new Set([...(base.participantJids || []), ...patch.participantJids]))
        : base.participantJids || [],
    updatedAt: new Date().toISOString(),
  };

  if (!isSafeRecordKey(chatId)) throw new Error("Invalid chatId");
  if (!chatsMetaRam) chatsMetaRam = new Map<string, ChatMeta>();
  chatsMetaRam.set(chatId, merged);

  if (flushImmediately) {
    dirtyMetaChatIds.delete(chatId);
    if (isRedisConfigured()) {
      await redisCommand(["HSET", STORE_KEYS.chatsMetaHash, chatId, JSON.stringify(merged)]);
    } else {
      await writeKey(STORE_KEYS.chatsMetaLegacy, chatsMetaMapToRecord(chatsMetaRam));
    }
  } else {
    dirtyMetaChatIds.add(chatId);
  }
  return merged;
}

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
  const allMeta = await getAllChatMeta(false);
  const existing = allMeta[params.chatId];
  const prevCount = existing?.messageCount || 0;

  await upsertChatMeta(
    params.chatId,
    {
      name: params.chatName,
      isGroup: params.isGroup,
      messageCount: prevCount + 1,
      lastMessagePreview: params.text.slice(0, 140),
      lastSenderName: params.senderName,
      lastMessageAt: params.timestampISO,
    },
    false
  );

  if (!liveFeedRam) {
    liveFeedRam = await readKey<LiveFeedItem[]>(STORE_KEYS.liveFeed, [], false, 5000);
  }

  if (!liveFeedRam.some((item) => item.id === params.messageId)) {
    liveFeedRam.unshift({
      id: params.messageId,
      chatId: params.chatId,
      chatName: chatsMetaRam?.get(params.chatId)?.name || params.chatName,
      isGroup: params.isGroup,
      senderName: params.senderName,
      fromMe: params.fromMe,
      text: params.text.slice(0, 260),
      timestamp: params.timestampISO,
    });
    if (liveFeedRam.length > MAX_LIVE_FEED) liveFeedRam.length = MAX_LIVE_FEED;
    liveFeedDirty = true;
  }
}

export async function listLiveFeed(): Promise<LiveFeedItem[]> {
  return readKey<LiveFeedItem[]>(STORE_KEYS.liveFeed, [], true);
}

export async function healStoredChatsAndFeed(
  resolveName: (chatId: string, isGroup: boolean) => string | undefined,
  humanizeDossier?: (text: string, participantNames?: Record<string, string>) => string
): Promise<{ chatsHealed: number; dossiersHealed: number; feedHealed: number }> {
  const allMeta = await getAllChatMeta(true);
  let chatsHealed = 0;
  let dossiersHealed = 0;
  const toSave: Array<[string, ChatMeta]> = [];

  for (const [cid, meta] of Object.entries(allMeta)) {
    let changed = false;
    const nextMeta = { ...meta };

    if (!meta.isGroup && isNumericOrPlaceholder(meta.name)) {
      const better = resolveName(cid, false);
      if (better && better !== meta.name) {
        nextMeta.name = better;
        chatsHealed++;
        changed = true;
      }
    }

    if (humanizeDossier && meta.historySummary) {
      const cleanedSummary = humanizeDossier(meta.historySummary, meta.participantNames);
      if (cleanedSummary !== meta.historySummary) {
        nextMeta.historySummary = cleanedSummary;
        dossiersHealed++;
        changed = true;
      }
    }

    if (changed) {
      nextMeta.updatedAt = new Date().toISOString();
      allMeta[cid] = nextMeta;
      toSave.push([cid, nextMeta]);
    }
  }

  if (toSave.length > 0) {
    chatsMetaRam = recordToChatsMetaMap(allMeta);
    if (isRedisConfigured()) {
      for (let i = 0; i < toSave.length; i += 40) {
        const chunk = toSave.slice(i, i + 40);
        const args: string[] = ["HSET", STORE_KEYS.chatsMetaHash];
        for (const [k, v] of chunk) args.push(k, JSON.stringify(v));
        await redisCommand(args);
      }
    } else {
      await writeKey(STORE_KEYS.chatsMetaLegacy, chatsMetaMapToRecord(chatsMetaRam));
    }
  }

  const feed = await listLiveFeed();
  let feedHealed = 0;
  for (const item of feed) {
    if (!item.isGroup && isNumericOrPlaceholder(item.chatName)) {
      const better = resolveName(item.chatId, false);
      if (better && better !== item.chatName) {
        item.chatName = better;
        feedHealed++;
      }
    }
  }
  if (feedHealed > 0) {
    liveFeedRam = feed;
    liveFeedDirty = false;
    await writeKey(STORE_KEYS.liveFeed, feed);
  }

  return { chatsHealed, dossiersHealed, feedHealed };
}

export async function appendChatHistory(
  chatId: string,
  entry: ChatHistoryEntry,
  flushImmediately = false
): Promise<void> {
  let list = chatHistoryRam.get(chatId);
  if (!list) {
    list = await readKey<ChatHistoryEntry[]>(
      `${STORE_KEYS.chatPrefix}${chatId}`,
      [],
      false,
      60_000
    );
    chatHistoryRam.set(chatId, list);
  }

  const last = list[list.length - 1];
  if (
    last &&
    last.text === entry.text &&
    last.senderJid === entry.senderJid &&
    Math.abs(new Date(last.timestamp).getTime() - new Date(entry.timestamp).getTime()) < 2000
  ) {
    return;
  }

  list.push(entry);
  if (list.length > MAX_MESSAGES_PER_CHAT) {
    list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
  }

  dirtyChatIds.add(chatId);
  if (flushImmediately) await flushDirtyChatHistories([chatId]);
}

export async function mergeHistoricalChatMessages(
  chatId: string,
  incoming: ChatHistoryEntry[]
): Promise<number> {
  if (incoming.length === 0) return 0;

  let existing = chatHistoryRam.get(chatId);
  if (!existing) {
    existing = await readKey<ChatHistoryEntry[]>(
      `${STORE_KEYS.chatPrefix}${chatId}`,
      [],
      false,
      60_000
    );
  }

  const seen = new Set<string>();
  const combined: ChatHistoryEntry[] = [];
  for (const m of [...existing, ...incoming]) {
    const sig = `${m.timestamp.slice(0, 19)}|${m.senderJid}|${m.text.slice(0, 80)}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    combined.push(m);
  }

  combined.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  chatHistoryRam.set(chatId, combined.slice(-MAX_MESSAGES_PER_CHAT));
  dirtyChatIds.add(chatId);
  return incoming.length;
}

export async function getHistorySyncState(forceRefresh = false): Promise<HistorySyncState> {
  const loaded = await readKey<Partial<HistorySyncState>>(
    STORE_KEYS.historySync,
    DEFAULT_HISTORY_SYNC,
    forceRefresh,
    3000
  );
  return { ...DEFAULT_HISTORY_SYNC, ...loaded };
}

export async function updateHistorySyncState(
  patch: Partial<HistorySyncState>
): Promise<HistorySyncState> {
  const current = await getHistorySyncState(false);
  const next: HistorySyncState = {
    ...current,
    ...patch,
    lastUpdatedAt: new Date().toISOString(),
  };
  await writeKey(STORE_KEYS.historySync, next);
  return next;
}

export async function getChatHistory(chatId: string, limit = 30): Promise<ChatHistoryEntry[]> {
  let list = chatHistoryRam.get(chatId);
  if (!list) {
    list = await readKey<ChatHistoryEntry[]>(`${STORE_KEYS.chatPrefix}${chatId}`, [], true, 5000);
    chatHistoryRam.set(chatId, list);
  }
  return list.slice(-limit);
}

export async function flushDirtyChatHistories(specificChatIds?: string[]): Promise<number> {
  const targets = specificChatIds
    ? specificChatIds.filter((id) => dirtyChatIds.has(id))
    : Array.from(dirtyChatIds);

  let flushed = 0;
  for (const chatId of targets) {
    const list = chatHistoryRam.get(chatId);
    if (list) {
      await writeKey(`${STORE_KEYS.chatPrefix}${chatId}`, list);
      dirtyChatIds.delete(chatId);
      flushed++;
    }
  }

  if (!specificChatIds && dirtyMetaChatIds.size > 0 && chatsMetaRam) {
    const dirtyEntries = Array.from(dirtyMetaChatIds)
      .map((cid) => [cid, chatsMetaRam?.get(cid)] as const)
      .filter((entry): entry is readonly [string, ChatMeta] => Boolean(entry[1]));
    dirtyMetaChatIds.clear();

    if (dirtyEntries.length > 0) {
      if (isRedisConfigured()) {
        for (let i = 0; i < dirtyEntries.length; i += 40) {
          const chunk = dirtyEntries.slice(i, i + 40);
          const args: string[] = ["HSET", STORE_KEYS.chatsMetaHash];
          for (const [cid, meta] of chunk) args.push(cid, JSON.stringify(meta));
          await redisCommand(args);
        }
      } else {
        await writeKey(STORE_KEYS.chatsMetaLegacy, chatsMetaMapToRecord(chatsMetaRam));
      }
    }
  }

  if (!specificChatIds && liveFeedDirty && liveFeedRam) {
    await writeKey(STORE_KEYS.liveFeed, liveFeedRam);
    liveFeedDirty = false;
  }

  return flushed;
}
