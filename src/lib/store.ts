import fs from "fs";
import path from "path";
import {
  ActivityLog,
  AssistantSettings,
  ChatHistoryEntry,
  ChatMeta,
  ChatToneMode,
  HistorySyncState,
  LiveFeedItem,
  MemoryCategory,
  MemoryNote,
  PersonaProfile,
  ScheduledReminder,
  StyleSample,
  TaskItem,
  WorkerConnectionStatus,
} from "./types";

/**
 * Split-Key Persistent Store (Upstash Redis Free Tier + Local File Fallback)
 *
 * Continuous Reading Architecture:
 * - Every incoming & outgoing WhatsApp message updates RAM buffers in 0ms:
 *   1. `chatHistoryRam` (50 msgs/chat)
 *   2. `chatsMetaRam` (real group/contact names, messageCount, lastMessagePreview, tone)
 *   3. `liveFeedRam` (last 45 live messages across ALL WhatsApp chats)
 * - Dirty buffers flush cleanly to Upstash Redis every ~12s -> Live Dashboard sees
 *   continuous real-time reading while staying well inside Upstash Free Tier!
 */

const KEYS = {
  reminders: "ira:reminders:v2",
  tasks: "ira:tasks:v2",
  memories: "ira:memories:v2",
  persona: "ira:persona:v2",
  chatsMeta: "ira:chats:meta:v2",
  liveFeed: "ira:live:feed:v2",
  historySync: "ira:history:sync:v2",
  logs: "ira:logs:v2",
  workerStatus: "ira:worker:status:v2",
  settings: "ira:settings:v2",
  workerLock: "ira:worker:lock:v2",
  chatPrefix: "ira:chat:v2:",
} as const;

const DEFAULT_PERSONA: PersonaProfile = {
  voiceDna:
    "Casual, sharp, friendly Hinglish (Roman Hindi + English) vibe with friends—short punchy replies, words like 'bhai', 'haan', 'dekhlo', 'scene', 'kar lenge', minimal fluff, natural emojis. Switches automatically to crisp, polite, warm English in work/startup groups.",
  defaultTone:
    process.env.DEFAULT_TONE === "professional" ? "professional" : "casual",
  styleSamples: [],
  samplesSinceAnalysis: 0,
  lastAnalyzedAt: null,
  customRules: [
    "Always write Hinglish in Latin script (never Devanagari).",
    "Keep replies concise and human—never sound like a stiff corporate chatbot.",
  ],
};

const DEFAULT_WORKER_STATUS: WorkerConnectionStatus = {
  state: "disconnected",
  qrDataUrl: null,
  pairingCode: null,
  ownerJid: null,
  ownerName: null,
  lastHeartbeat: new Date().toISOString(),
  uptimeSeconds: 0,
  reconnectCount: 0,
  paused: false,
  totalMessagesRead: 0,
  activeChatsCount: 0,
  lastMessageReadAt: null,
};

const DEFAULT_SETTINGS: AssistantSettings = {
  paused: false,
  updatedAt: new Date().toISOString(),
};

const DEFAULT_HISTORY_SYNC: HistorySyncState = {
  phase: "idle",
  waSyncProgress: 0,
  totalMessagesReceived: 0,
  totalChatsDiscovered: 0,
  chatsQueuedForDigest: 0,
  chatsDigested: 0,
  memoriesExtracted: 0,
  styleSamplesLearned: 0,
  currentChatBeingRead: null,
  startedAt: null,
  completedAt: null,
  lastUpdatedAt: new Date().toISOString(),
};

export function isRedisConfigured(): boolean {
  return Boolean(
    process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN
  );
}

export async function redisCommand<T = unknown>(
  command: (string | number)[]
): Promise<T | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(command),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result: T };
    return data.result ?? null;
  } catch (err) {
    console.error("[IraStore] Redis command error:", err);
    return null;
  }
}

function getLocalStoreDir(): string {
  try {
    const dir = path.join(process.cwd(), ".data", "ira-store");
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
  } catch {
    const tmpDir = path.join("/tmp", "ira-store");
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    return tmpDir;
  }
}

function keyToFilename(key: string): string {
  return `${key.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`;
}

const l1Cache = new Map<string, { value: unknown; loadedAt: number }>();

async function readKey<T>(
  key: string,
  fallback: T,
  forceRefresh = false,
  ttlMs = 2000
): Promise<T> {
  const now = Date.now();
  const cached = l1Cache.get(key);
  if (!forceRefresh && cached && now - cached.loadedAt < ttlMs) {
    return cached.value as T;
  }

  if (isRedisConfigured()) {
    const raw = await redisCommand<string>(["GET", key]);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as T;
        l1Cache.set(key, { value: parsed, loadedAt: now });
        return parsed;
      } catch {
        // fallback below
      }
    }
  }

  try {
    const filePath = path.join(getLocalStoreDir(), keyToFilename(key));
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8")) as T;
      l1Cache.set(key, { value: parsed, loadedAt: now });
      return parsed;
    }
  } catch {
    // ignore
  }

  const cloned = structuredClone(fallback);
  l1Cache.set(key, { value: cloned, loadedAt: now });
  return cloned;
}

async function writeKey<T>(key: string, value: T): Promise<void> {
  l1Cache.set(key, { value, loadedAt: Date.now() });
  const serialized = JSON.stringify(value);

  try {
    const filePath = path.join(getLocalStoreDir(), keyToFilename(key));
    fs.writeFileSync(filePath, serialized, "utf-8");
  } catch {
    // ignore read-only fs in serverless
  }

  if (isRedisConfigured()) {
    await redisCommand(["SET", key, serialized]);
  }
}

// ==========================================================
// DISTRIBUTED WORKER LOCK
// ==========================================================

export async function acquireWorkerLock(
  instanceId: string,
  ttlSeconds = 90
): Promise<{ acquired: boolean; currentOwner: string | null }> {
  if (!isRedisConfigured()) {
    return { acquired: true, currentOwner: instanceId };
  }

  const res = await redisCommand<string | null>([
    "SET",
    KEYS.workerLock,
    instanceId,
    "NX",
    "EX",
    ttlSeconds,
  ]);
  if (res === "OK") {
    return { acquired: true, currentOwner: instanceId };
  }

  const existing = await redisCommand<string | null>(["GET", KEYS.workerLock]);
  if (existing === instanceId) {
    await redisCommand(["EXPIRE", KEYS.workerLock, ttlSeconds]);
    return { acquired: true, currentOwner: instanceId };
  }

  return { acquired: false, currentOwner: existing };
}

export async function renewWorkerLock(
  instanceId: string,
  ttlSeconds = 90
): Promise<boolean> {
  if (!isRedisConfigured()) return true;
  const existing = await redisCommand<string | null>(["GET", KEYS.workerLock]);
  if (!existing || existing === instanceId) {
    await redisCommand(["SET", KEYS.workerLock, instanceId, "EX", ttlSeconds]);
    return true;
  }
  return false;
}

export async function releaseWorkerLock(instanceId: string): Promise<void> {
  if (!isRedisConfigured()) return;
  const existing = await redisCommand<string | null>(["GET", KEYS.workerLock]);
  if (existing === instanceId) {
    await redisCommand(["DEL", KEYS.workerLock]);
  }
}

// ==========================================================
// SETTINGS & KILL SWITCH
// ==========================================================

export async function getAssistantSettings(
  forceRefresh = false
): Promise<AssistantSettings> {
  return readKey<AssistantSettings>(
    KEYS.settings,
    DEFAULT_SETTINGS,
    forceRefresh,
    3000
  );
}

export async function setAssistantPaused(
  paused: boolean
): Promise<AssistantSettings> {
  const next: AssistantSettings = {
    paused,
    updatedAt: new Date().toISOString(),
  };
  await writeKey(KEYS.settings, next);
  return next;
}

// ==========================================================
// REMINDERS
// ==========================================================

export async function listReminders(
  chatId?: string,
  status?: ScheduledReminder["status"]
): Promise<ScheduledReminder[]> {
  const all = await readKey<ScheduledReminder[]>(KEYS.reminders, [], true);
  return all.filter((r) => {
    if (chatId && r.chatId !== chatId && r.targetChatId !== chatId) return false;
    if (status && r.status !== status) return false;
    return true;
  });
}

export async function addReminder(
  reminder: ScheduledReminder
): Promise<ScheduledReminder> {
  const all = await readKey<ScheduledReminder[]>(KEYS.reminders, [], true);
  all.unshift(reminder);
  await writeKey(KEYS.reminders, all.slice(0, 300));
  return reminder;
}

export async function getDueReminders(
  now = new Date()
): Promise<ScheduledReminder[]> {
  const all = await readKey<ScheduledReminder[]>(KEYS.reminders, [], true);
  const nowMs = now.getTime();
  return all.filter(
    (r) => r.status === "pending" && new Date(r.triggerAt).getTime() <= nowMs
  );
}

export async function updateReminder(
  id: string,
  patch: Partial<ScheduledReminder>
): Promise<ScheduledReminder | null> {
  const all = await readKey<ScheduledReminder[]>(KEYS.reminders, [], true);
  const idx = all.findIndex((r) => r.id === id || r.id.startsWith(id));
  if (idx === -1) return null;
  all[idx] = { ...all[idx], ...patch };
  await writeKey(KEYS.reminders, all);
  return all[idx];
}

export async function updateReminderStatus(
  id: string,
  status: ScheduledReminder["status"],
  extra?: Partial<ScheduledReminder>
): Promise<ScheduledReminder | null> {
  return updateReminder(id, {
    ...extra,
    status,
    ...(status === "sent" ? { sentAt: new Date().toISOString() } : {}),
  });
}

// ==========================================================
// MASTER TASK LIST
// ==========================================================

export async function listTasks(
  chatId?: string,
  status?: TaskItem["status"]
): Promise<TaskItem[]> {
  const all = await readKey<TaskItem[]>(KEYS.tasks, [], true);
  return all.filter((t) => {
    if (chatId && chatId !== "all" && t.chatId !== chatId) return false;
    if (status && t.status !== status) return false;
    return true;
  });
}

export async function addTask(task: TaskItem): Promise<TaskItem> {
  const all = await readKey<TaskItem[]>(KEYS.tasks, [], true);
  all.unshift(task);
  await writeKey(KEYS.tasks, all.slice(0, 300));
  return task;
}

export async function updateTaskStatus(
  queryOrId: string,
  status: TaskItem["status"] | "delete",
  chatId?: string
): Promise<TaskItem | null> {
  const all = await readKey<TaskItem[]>(KEYS.tasks, [], true);
  const q = queryOrId.trim().toLowerCase();

  const scoped = all.filter(
    (t) => !chatId || chatId === "all" || t.chatId === chatId
  );

  let target: TaskItem | undefined;
  const numIdx = Number(q);
  if (!Number.isNaN(numIdx) && numIdx >= 1 && numIdx <= scoped.length) {
    target = scoped[numIdx - 1];
  } else {
    target = scoped.find(
      (t) =>
        t.id.toLowerCase() === q ||
        t.id.toLowerCase().startsWith(q) ||
        t.title.toLowerCase().includes(q)
    );
  }

  if (!target) return null;

  let nextList = all;
  if (status === "delete") {
    nextList = all.filter((t) => t.id !== target!.id);
  } else {
    target.status = status;
    if (status === "done") target.completedAt = new Date().toISOString();
  }

  await writeKey(KEYS.tasks, nextList);
  return target;
}

// ==========================================================
// 3-LAYER LONG-TERM MEMORIES
// ==========================================================

export async function listAllMemories(
  category?: MemoryCategory
): Promise<MemoryNote[]> {
  const all = await readKey<MemoryNote[]>(KEYS.memories, [], true);
  if (!category) return all;
  return all.filter((m) => m.category === category);
}

export async function upsertMemoryNote(note: MemoryNote): Promise<MemoryNote> {
  const all = await readKey<MemoryNote[]>(KEYS.memories, [], true);
  const normalizedKey = note.key.trim().toLowerCase();
  const idx = all.findIndex(
    (m) =>
      m.key.trim().toLowerCase() === normalizedKey &&
      (m.chatId || "") === (note.chatId || "")
  );

  if (idx !== -1) {
    all[idx] = {
      ...all[idx],
      ...note,
      id: all[idx].id,
      createdAt: all[idx].createdAt,
      updatedAt: new Date().toISOString(),
    };
  } else {
    all.unshift(note);
  }

  await writeKey(KEYS.memories, all.slice(0, 500));
  return idx !== -1 ? all[idx] : note;
}

export async function deleteMemoryNote(
  idOrQuery: string
): Promise<MemoryNote | null> {
  const all = await readKey<MemoryNote[]>(KEYS.memories, [], true);
  const q = idOrQuery.trim().toLowerCase();
  const target = all.find(
    (m) =>
      m.id.toLowerCase() === q ||
      m.key.toLowerCase() === q ||
      m.key.toLowerCase().includes(q) ||
      m.content.toLowerCase().includes(q)
  );
  if (!target) return null;

  const next = all.filter((m) => m.id !== target.id);
  await writeKey(KEYS.memories, next);
  return target;
}

// ==========================================================
// PERSONA & STYLE DNA
// ==========================================================

export async function getPersonaProfile(
  forceRefresh = false
): Promise<PersonaProfile> {
  const loaded = await readKey<Partial<PersonaProfile>>(
    KEYS.persona,
    DEFAULT_PERSONA,
    forceRefresh,
    5000
  );
  return {
    ...DEFAULT_PERSONA,
    ...loaded,
    styleSamples: Array.isArray(loaded.styleSamples) ? loaded.styleSamples : [],
    customRules: Array.isArray(loaded.customRules)
      ? loaded.customRules
      : DEFAULT_PERSONA.customRules,
  };
}

export async function savePersonaProfile(
  patch: Partial<PersonaProfile>
): Promise<PersonaProfile> {
  const current = await getPersonaProfile(true);
  const updated: PersonaProfile = {
    ...current,
    ...patch,
  };
  await writeKey(KEYS.persona, updated);
  return updated;
}

export async function appendStyleSample(sample: StyleSample): Promise<PersonaProfile> {
  const current = await getPersonaProfile();
  if (
    current.styleSamples.some(
      (s) => s.text.toLowerCase() === sample.text.toLowerCase()
    )
  ) {
    return current;
  }
  const nextSamples = [sample, ...current.styleSamples].slice(0, 80);
  const updated: PersonaProfile = {
    ...current,
    styleSamples: nextSamples,
    samplesSinceAnalysis: (current.samplesSinceAnalysis || 0) + 1,
  };
  await writeKey(KEYS.persona, updated);
  return updated;
}

// ==========================================================
// CONTINUOUS CHAT METADATA + LIVE FEED + RAM RING BUFFER
// ==========================================================

let chatsMetaRam: Record<string, ChatMeta> | null = null;
let chatsMetaDirty = false;

let liveFeedRam: LiveFeedItem[] | null = null;
let liveFeedDirty = false;
const MAX_LIVE_FEED = 50;

const chatHistoryRam = new Map<string, ChatHistoryEntry[]>();
const dirtyChatIds = new Set<string>();
const MAX_MESSAGES_PER_CHAT = 60;

export async function getAllChatMeta(
  forceRefresh = false
): Promise<Record<string, ChatMeta>> {
  if (!forceRefresh && chatsMetaRam) {
    return chatsMetaRam;
  }
  chatsMetaRam = await readKey<Record<string, ChatMeta>>(
    KEYS.chatsMeta,
    {},
    forceRefresh,
    5000
  );
  return chatsMetaRam;
}

export async function getChatMeta(chatId: string): Promise<ChatMeta | null> {
  const all = await getAllChatMeta();
  return all[chatId] || null;
}

export async function upsertChatMeta(
  chatId: string,
  patch: Partial<Omit<ChatMeta, "chatId">>,
  flushImmediately = true
): Promise<ChatMeta> {
  const all = await getAllChatMeta(flushImmediately);
  const existing = all[chatId] || {
    chatId,
    name: chatId.endsWith("@g.us")
      ? `Group (${chatId.slice(0, 8)})`
      : "Direct Chat",
    isGroup: chatId.endsWith("@g.us"),
    tone: "auto" as ChatToneMode,
    participantNames: {},
    participantJids: [],
    messageCount: 0,
    updatedAt: new Date().toISOString(),
  };

  // Never overwrite a real saved name with a numeric LID/phone or generic placeholder!
  const isNumericOrPlaceholder = (s?: string) =>
    !s ||
    s === "Direct Chat" ||
    s.startsWith("Group (") ||
    /^\+?\d{7,}$/.test(s.replace(/[\s\-()]/g, ""));

  const nextName =
    patch.name &&
    (!isNumericOrPlaceholder(patch.name) || isNumericOrPlaceholder(existing.name))
      ? patch.name
      : existing.name;

  const merged: ChatMeta = {
    ...existing,
    ...patch,
    name: nextName,
    participantNames: {
      ...(existing.participantNames || {}),
      ...(patch.participantNames || {}),
    },
    participantJids:
      patch.participantJids && patch.participantJids.length > 0
        ? Array.from(
            new Set([
              ...(existing.participantJids || []),
              ...patch.participantJids,
            ])
          )
        : existing.participantJids || [],
    updatedAt: new Date().toISOString(),
  };

  all[chatId] = merged;
  chatsMetaRam = all;

  if (flushImmediately) {
    chatsMetaDirty = false;
    await writeKey(KEYS.chatsMeta, all);
  } else {
    chatsMetaDirty = true;
  }
  return merged;
}

/**
 * Records EVERY incoming/outgoing WhatsApp message into:
 * 1. `chatsMetaRam` (live chat count, last preview, real name)
 * 2. `liveFeedRam` (global continuous reader feed visible on Dashboard!)
 * Zero Redis blocking — flushed in batch every ~12s!
 */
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
    liveFeedRam = await readKey<LiveFeedItem[]>(KEYS.liveFeed, [], false, 5000);
  }

  // Deduplicate by messageId
  if (!liveFeedRam.some((item) => item.id === params.messageId)) {
    liveFeedRam.unshift({
      id: params.messageId,
      chatId: params.chatId,
      chatName: (chatsMetaRam?.[params.chatId]?.name) || params.chatName,
      isGroup: params.isGroup,
      senderName: params.senderName,
      fromMe: params.fromMe,
      text: params.text.slice(0, 260),
      timestamp: params.timestampISO,
    });
    if (liveFeedRam.length > MAX_LIVE_FEED) {
      liveFeedRam.length = MAX_LIVE_FEED;
    }
    liveFeedDirty = true;
  }
}

export async function listLiveFeed(): Promise<LiveFeedItem[]> {
  return readKey<LiveFeedItem[]>(KEYS.liveFeed, [], true);
}

/**
 * Heals all numeric/placeholder DM names in stored `chatsMeta` and `liveFeed`
 * using newly synced saved phonebook contact names.
 */
export async function healStoredChatsAndFeed(
  resolveName: (chatId: string, isGroup: boolean) => string | undefined
): Promise<{ chatsHealed: number; feedHealed: number }> {
  const isNumericOrPlaceholder = (s?: string) =>
    !s ||
    s === "Direct Chat" ||
    s.startsWith("Group (") ||
    /^\+?\d{7,}$/.test(s.replace(/[\s\-()]/g, ""));

  const allMeta = await getAllChatMeta(true);
  let chatsHealed = 0;
  for (const [cid, meta] of Object.entries(allMeta)) {
    if (meta.isGroup) continue;
    const better = resolveName(cid, false);
    if (better && better !== meta.name && isNumericOrPlaceholder(meta.name)) {
      allMeta[cid] = { ...meta, name: better, updatedAt: new Date().toISOString() };
      chatsHealed++;
    }
  }
  if (chatsHealed > 0) {
    chatsMetaRam = allMeta;
    chatsMetaDirty = false;
    await writeKey(KEYS.chatsMeta, allMeta);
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
    await writeKey(KEYS.liveFeed, feed);
  }

  return { chatsHealed, feedHealed };
}

export async function appendChatHistory(
  chatId: string,
  entry: ChatHistoryEntry,
  flushImmediately = false
): Promise<void> {
  let list = chatHistoryRam.get(chatId);
  if (!list) {
    list = await readKey<ChatHistoryEntry[]>(
      `${KEYS.chatPrefix}${chatId}`,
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
    Math.abs(
      new Date(last.timestamp).getTime() - new Date(entry.timestamp).getTime()
    ) < 2000
  ) {
    return;
  }

  list.push(entry);
  if (list.length > MAX_MESSAGES_PER_CHAT) {
    list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
  }

  dirtyChatIds.add(chatId);

  if (flushImmediately) {
    await flushDirtyChatHistories([chatId]);
  }
}

export async function mergeHistoricalChatMessages(
  chatId: string,
  incoming: ChatHistoryEntry[]
): Promise<number> {
  if (incoming.length === 0) return 0;

  let existing = chatHistoryRam.get(chatId);
  if (!existing) {
    existing = await readKey<ChatHistoryEntry[]>(
      `${KEYS.chatPrefix}${chatId}`,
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

  combined.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );

  const trimmed = combined.slice(-MAX_MESSAGES_PER_CHAT);
  chatHistoryRam.set(chatId, trimmed);
  dirtyChatIds.add(chatId);
  return incoming.length;
}

export async function getHistorySyncState(
  forceRefresh = false
): Promise<HistorySyncState> {
  const loaded = await readKey<Partial<HistorySyncState>>(
    KEYS.historySync,
    DEFAULT_HISTORY_SYNC,
    forceRefresh,
    3000
  );
  return {
    ...DEFAULT_HISTORY_SYNC,
    ...loaded,
  };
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
  await writeKey(KEYS.historySync, next);
  return next;
}

export async function getChatHistory(
  chatId: string,
  limit = 30
): Promise<ChatHistoryEntry[]> {
  let list = chatHistoryRam.get(chatId);
  if (!list) {
    list = await readKey<ChatHistoryEntry[]>(
      `${KEYS.chatPrefix}${chatId}`,
      [],
      true,
      5000
    );
    chatHistoryRam.set(chatId, list);
  }
  return list.slice(-limit);
}

export async function flushDirtyChatHistories(
  specificChatIds?: string[]
): Promise<number> {
  const targets = specificChatIds
    ? specificChatIds.filter((id) => dirtyChatIds.has(id))
    : Array.from(dirtyChatIds);

  let flushed = 0;
  for (const chatId of targets) {
    const list = chatHistoryRam.get(chatId);
    if (list) {
      await writeKey(`${KEYS.chatPrefix}${chatId}`, list);
      dirtyChatIds.delete(chatId);
      flushed++;
    }
  }

  if (!specificChatIds && chatsMetaDirty && chatsMetaRam) {
    await writeKey(KEYS.chatsMeta, chatsMetaRam);
    chatsMetaDirty = false;
  }

  if (!specificChatIds && liveFeedDirty && liveFeedRam) {
    await writeKey(KEYS.liveFeed, liveFeedRam);
    liveFeedDirty = false;
  }

  return flushed;
}

// ==========================================================
// ACTIVITY LOGS & WORKER STATUS
// ==========================================================

export async function appendActivityLog(
  log: Omit<ActivityLog, "id" | "timestamp">
): Promise<void> {
  const all = await readKey<ActivityLog[]>(KEYS.logs, [], false, 5000);
  all.unshift({
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    ...log,
  });
  await writeKey(KEYS.logs, all.slice(0, 120));
}

export async function listActivityLogs(): Promise<ActivityLog[]> {
  return readKey<ActivityLog[]>(KEYS.logs, [], true);
}

export async function getWorkerStatus(): Promise<WorkerConnectionStatus> {
  const loaded = await readKey<Partial<WorkerConnectionStatus>>(
    KEYS.workerStatus,
    DEFAULT_WORKER_STATUS,
    true
  );
  return {
    ...DEFAULT_WORKER_STATUS,
    ...loaded,
  };
}

export async function updateWorkerStatus(
  patch: Partial<WorkerConnectionStatus>
): Promise<WorkerConnectionStatus> {
  const current = await getWorkerStatus();
  const next: WorkerConnectionStatus = {
    ...current,
    ...patch,
    lastHeartbeat: new Date().toISOString(),
  };
  await writeKey(KEYS.workerStatus, next);
  return next;
}

export async function loadDashboardSnapshot() {
  const [
    reminders,
    tasks,
    memories,
    persona,
    chatsMeta,
    liveFeed,
    historySync,
    logs,
    workerStatus,
    settings,
  ] = await Promise.all([
    listReminders(),
    listTasks("all"),
    listAllMemories(),
    getPersonaProfile(true),
    getAllChatMeta(true),
    listLiveFeed(),
    getHistorySyncState(true),
    listActivityLogs(),
    getWorkerStatus(),
    getAssistantSettings(true),
  ]);

  return {
    reminders,
    tasks,
    memories,
    persona,
    chatsMeta,
    liveFeed,
    historySync,
    logs,
    workerStatus,
    settings,
  };
}
