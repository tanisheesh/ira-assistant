import { logger } from "./logger";
import {
  ActivityLog,
  AssistantSettings,
  ChatHistoryEntry,
  ChatMeta,
  ChatToneMode,
  ExpenseItem,
  FocusModeState,
  HistorySyncState,
  LiveFeedItem,
  MemoryCategory,
  MemoryNote,
  MissedPing,
  MorningBriefConfig,
  PersonaProfile,
  ScheduledReminder,
  StyleSample,
  TaskItem,
  WorkerConnectionStatus,
} from "./types";

/**
 * Atomic Split-Key Persistent Store (Upstash Redis + Local File Fallback)
 *
 * Hardened Upgrades:
 * - `AbortSignal.timeout(6000)` on every Redis REST call (zero indefinite hangs!)
 * - Atomic `SET NX EX` lock for reminders (`acquireReminderFireLock`) -> ZERO double-fires!
 * - Atomic Redis Hash (`ira:chats:meta:h:v2`) for `chatsMeta` -> Dashboard renames/tones
 *   NEVER overwrite or collide with Render Worker's continuous chat reader flushes!
 * - Persistent keys for Expenses, Focus Mode, Missed Pings, and Morning Brief Config.
 */

const KEYS = {
  reminders: "ira:reminders:v2",
  reminderLockPrefix: "ira:rem:lock:v2:",
  tasks: "ira:tasks:v2",
  memories: "ira:memories:v2",
  expenses: "ira:expenses:v2",
  focusMode: "ira:focus:v2",
  missedPings: "ira:missed:pings:v2",
  morningBrief: "ira:morning:brief:v2",
  persona: "ira:persona:v2",
  chatsMetaLegacy: "ira:chats:meta:v2",
  chatsMetaHash: "ira:chats:meta:h:v2",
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
    "Warm, sharp urban Indian English with effortless Hinglish cadence—short punchy replies, respectful 'Bhaiya' for seniors, witty banter with peers, zero robotic fluff.",
  defaultTone: process.env.DEFAULT_TONE === "professional" ? "professional" : "casual",
  styleSamples: [],
  samplesSinceAnalysis: 0,
  lastAnalyzedAt: null,
  customRules: [
    "Always write in Latin script (English or Roman Hinglish, never Devanagari).",
    "Always take Tanish's side in groups and speak with female Hinglish grammar.",
  ],
};

const DEFAULT_WORKER_STATUS: WorkerConnectionStatus = {
  state: "disconnected",
  qrDataUrl: null,
  pairingCode: null,
  ownerJid: null,
  ownerLid: null,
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

const DEFAULT_FOCUS_MODE: FocusModeState = {
  active: false,
  reason: "",
  untilISO: null,
  autoReplyInDms: false,
  startedAt: null,
};

const DEFAULT_MORNING_BRIEF: MorningBriefConfig = {
  enabled: true,
  hour: 8,
  minute: 30,
  lastSentDate: null,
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
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

export async function redisCommand<T = unknown>(command: (string | number)[]): Promise<T | null> {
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
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result: T };
    return data.result ?? null;
  } catch (err) {
    logger.error("IraStore", "Redis command failed", err);
    return null;
  }
}

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function isSafeRecordKey(key: string): boolean {
  return Boolean(key) && !FORBIDDEN_KEYS.has(key);
}

const l1Cache = new Map<string, { value: unknown; loadedAt: number }>();
const memoryKvStore = new Map<string, string>();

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
      } catch (err) {
        logger.warn("IraStore", "Failed to parse Redis payload", { key, err: String(err) });
      }
    }
  } else {
    const rawMem = memoryKvStore.get(key);
    if (rawMem) {
      try {
        const parsed = JSON.parse(rawMem) as T;
        l1Cache.set(key, { value: parsed, loadedAt: now });
        return parsed;
      } catch (err) {
        logger.warn("IraStore", "Failed to parse memory store payload", { key, err: String(err) });
      }
    }
  }

  const cloned = structuredClone(fallback);
  l1Cache.set(key, { value: cloned, loadedAt: now });
  return cloned;
}

async function writeKey<T>(key: string, value: T): Promise<void> {
  l1Cache.set(key, { value, loadedAt: Date.now() });
  const serialized = JSON.stringify(value);

  if (isRedisConfigured()) {
    await redisCommand(["SET", key, serialized]);
  } else {
    memoryKvStore.set(key, serialized);
  }
}

// ==========================================================
// DISTRIBUTED WORKER LOCK (Fast 25s TTL -> <3s deploy handoff!)
// ==========================================================

export async function acquireWorkerLock(
  instanceId: string,
  ttlSeconds = 25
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

export async function renewWorkerLock(instanceId: string, ttlSeconds = 25): Promise<boolean> {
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
// ATOMIC REMINDER FIRE LOCK (Guarantees ZERO Double-Fires!)
// ==========================================================

const localRemFireLocks = new Map<string, number>();

export async function acquireReminderFireLock(
  reminderId: string,
  ttlSeconds = 60
): Promise<boolean> {
  const now = Date.now();
  const localExp = localRemFireLocks.get(reminderId);
  if (localExp && localExp > now) return false;
  localRemFireLocks.set(reminderId, now + ttlSeconds * 1000);

  if (!isRedisConfigured()) return true;

  const res = await redisCommand<string | null>([
    "SET",
    `${KEYS.reminderLockPrefix}${reminderId}`,
    "1",
    "NX",
    "EX",
    ttlSeconds,
  ]);
  return res === "OK";
}

// ==========================================================
// SETTINGS & KILL SWITCH
// ==========================================================

export async function getAssistantSettings(forceRefresh = false): Promise<AssistantSettings> {
  return readKey<AssistantSettings>(KEYS.settings, DEFAULT_SETTINGS, forceRefresh, 3000);
}

export async function setAssistantPaused(paused: boolean): Promise<AssistantSettings> {
  const next: AssistantSettings = {
    paused,
    updatedAt: new Date().toISOString(),
  };
  await writeKey(KEYS.settings, next);
  return next;
}

// ==========================================================
// FOCUS MODE & MISSED PINGS + MORNING BRIEF CONFIG
// ==========================================================

export async function getFocusMode(forceRefresh = false): Promise<FocusModeState> {
  const state = await readKey<FocusModeState>(
    KEYS.focusMode,
    DEFAULT_FOCUS_MODE,
    forceRefresh,
    3000
  );
  // Auto-expire focus mode if untilISO has passed
  if (state.active && state.untilISO && new Date(state.untilISO).getTime() <= Date.now()) {
    const expired: FocusModeState = { ...state, active: false };
    await writeKey(KEYS.focusMode, expired);
    return expired;
  }
  return state;
}

export async function setFocusMode(patch: Partial<FocusModeState>): Promise<FocusModeState> {
  const cur = await getFocusMode(true);
  const next: FocusModeState = { ...cur, ...patch };
  await writeKey(KEYS.focusMode, next);
  return next;
}

export async function listMissedPings(): Promise<MissedPing[]> {
  return readKey<MissedPing[]>(KEYS.missedPings, [], true);
}

export async function addMissedPing(ping: Omit<MissedPing, "id">): Promise<void> {
  const all = await listMissedPings();
  all.unshift({
    id: `ping_${Date.now().toString(36)}`,
    ...ping,
  });
  await writeKey(KEYS.missedPings, all.slice(0, 60));
}

export async function clearMissedPings(): Promise<void> {
  await writeKey(KEYS.missedPings, []);
}

export async function getMorningBriefConfig(forceRefresh = false): Promise<MorningBriefConfig> {
  return readKey<MorningBriefConfig>(
    KEYS.morningBrief,
    DEFAULT_MORNING_BRIEF,
    forceRefresh,
    10_000
  );
}

export async function updateMorningBriefConfig(
  patch: Partial<MorningBriefConfig>
): Promise<MorningBriefConfig> {
  const cur = await getMorningBriefConfig(true);
  const next: MorningBriefConfig = { ...cur, ...patch };
  await writeKey(KEYS.morningBrief, next);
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
    if (chatId && chatId !== "all" && r.chatId !== chatId && r.targetChatId !== chatId) {
      return false;
    }
    if (status && r.status !== status) return false;
    return true;
  });
}

export async function addReminder(reminder: ScheduledReminder): Promise<ScheduledReminder> {
  const all = await readKey<ScheduledReminder[]>(KEYS.reminders, [], true);
  all.unshift(reminder);
  await writeKey(KEYS.reminders, all.slice(0, 300));
  return reminder;
}

export async function getDueReminders(now = new Date()): Promise<ScheduledReminder[]> {
  const all = await readKey<ScheduledReminder[]>(KEYS.reminders, [], true);
  const nowMs = now.getTime();
  return all.filter((r) => r.status === "pending" && new Date(r.triggerAt).getTime() <= nowMs);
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

export async function listTasks(chatId?: string, status?: TaskItem["status"]): Promise<TaskItem[]> {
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

  const scoped = all.filter((t) => !chatId || chatId === "all" || t.chatId === chatId);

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
// GROUP EXPENSE / SPLIT LEDGER
// ==========================================================

export async function listExpenses(
  chatId?: string,
  status?: ExpenseItem["status"]
): Promise<ExpenseItem[]> {
  const all = await readKey<ExpenseItem[]>(KEYS.expenses, [], true);
  return all.filter((e) => {
    if (chatId && chatId !== "all" && e.chatId !== chatId) return false;
    if (status && e.status !== status) return false;
    return true;
  });
}

export async function addExpense(expense: ExpenseItem): Promise<ExpenseItem> {
  const all = await readKey<ExpenseItem[]>(KEYS.expenses, [], true);
  all.unshift(expense);
  await writeKey(KEYS.expenses, all.slice(0, 300));
  return expense;
}

export async function settleExpense(
  idOrPerson: string,
  chatId?: string
): Promise<ExpenseItem | null> {
  const all = await readKey<ExpenseItem[]>(KEYS.expenses, [], true);
  const q = idOrPerson.trim().toLowerCase();
  const target = all.find(
    (e) =>
      e.status === "open" &&
      (!chatId || chatId === "all" || e.chatId === chatId) &&
      (e.id.toLowerCase() === q ||
        e.personName.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q))
  );
  if (!target) return null;
  target.status = "settled";
  target.settledAt = new Date().toISOString();
  await writeKey(KEYS.expenses, all);
  return target;
}

// ==========================================================
// 3-LAYER LONG-TERM MEMORIES
// ==========================================================

export async function listAllMemories(category?: MemoryCategory): Promise<MemoryNote[]> {
  const all = await readKey<MemoryNote[]>(KEYS.memories, [], true);
  if (!category) return all;
  return all.filter((m) => m.category === category);
}

export async function replaceAllMemories(memories: MemoryNote[]): Promise<void> {
  await writeKey(KEYS.memories, memories.slice(0, 500));
}

export async function upsertMemoryNote(note: MemoryNote): Promise<MemoryNote> {
  const all = await readKey<MemoryNote[]>(KEYS.memories, [], true);
  const normalizedKey = note.key.trim().toLowerCase();
  const idx = all.findIndex(
    (m) => m.key.trim().toLowerCase() === normalizedKey && (m.chatId || "") === (note.chatId || "")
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

export async function deleteMemoryNote(idOrQuery: string): Promise<MemoryNote | null> {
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

export async function getPersonaProfile(forceRefresh = false): Promise<PersonaProfile> {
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

export async function savePersonaProfile(patch: Partial<PersonaProfile>): Promise<PersonaProfile> {
  const current = await getPersonaProfile(true);
  const updated: PersonaProfile = { ...current, ...patch };
  await writeKey(KEYS.persona, updated);
  return updated;
}

export async function appendStyleSample(sample: StyleSample): Promise<PersonaProfile> {
  const current = await getPersonaProfile();
  if (current.styleSamples.some((s) => s.text.toLowerCase() === sample.text.toLowerCase())) {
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
// ATOMIC PER-CHAT METADATA (Redis Hash) + LIVE FEED + CHAT RING BUFFER
// ==========================================================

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
    if (isSafeRecordKey(k)) {
      out[k] = v;
    }
  }
  return out;
}

function recordToChatsMetaMap(record: Record<string, ChatMeta>): Map<string, ChatMeta> {
  const map = new Map<string, ChatMeta>();
  for (const [k, v] of Object.entries(record)) {
    if (isSafeRecordKey(k) && v) {
      map.set(k, v);
    }
  }
  return map;
}

/**
 * Reads all ChatMeta atomically from Redis Hash (`ira:chats:meta:h:v2`),
 * seamlessly migrating once from legacy `ira:chats:meta:v2` JSON blob if needed!
 */
export async function getAllChatMeta(forceRefresh = false): Promise<Record<string, ChatMeta>> {
  if (!forceRefresh && chatsMetaRam) {
    return chatsMetaMapToRecord(chatsMetaRam);
  }

  if (isRedisConfigured()) {
    const rawHash = await redisCommand<string[]>(["HGETALL", KEYS.chatsMetaHash]);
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

    // One-time seamless migration from legacy single JSON key into atomic Redis Hash
    const legacy = await readKey<Record<string, ChatMeta>>(KEYS.chatsMetaLegacy, {}, true, 5000);
    const map = recordToChatsMetaMap(legacy);
    const entries = Array.from(map.entries());
    if (entries.length > 0) {
      for (let i = 0; i < entries.length; i += 40) {
        const chunk = entries.slice(i, i + 40);
        const args: string[] = ["HSET", KEYS.chatsMetaHash];
        for (const [k, v] of chunk) {
          args.push(k, JSON.stringify(v));
        }
        await redisCommand(args);
      }
    }
    chatsMetaRam = map;
    return chatsMetaMapToRecord(chatsMetaRam);
  }

  const stored = await readKey<Record<string, ChatMeta>>(
    KEYS.chatsMetaLegacy,
    {},
    forceRefresh,
    5000
  );
  chatsMetaRam = recordToChatsMetaMap(stored);
  return chatsMetaMapToRecord(chatsMetaRam);
}

export async function getChatMeta(chatId: string): Promise<ChatMeta | null> {
  if (!isSafeRecordKey(chatId)) return null;
  if (chatsMetaRam?.has(chatId)) {
    return chatsMetaRam.get(chatId) || null;
  }
  if (isRedisConfigured()) {
    const raw = await redisCommand<string>(["HGET", KEYS.chatsMetaHash, chatId]);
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
  // Atomic single-chat read from Redis Hash when flushing immediately (zero collision across Vercel & Render!)
  let existing: ChatMeta | null = null;
  if (flushImmediately && isRedisConfigured()) {
    const raw = await redisCommand<string>(["HGET", KEYS.chatsMetaHash, chatId]);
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

  const isNumericOrPlaceholder = (s?: string) =>
    !s ||
    s === "Direct Chat" ||
    s.startsWith("Group (") ||
    /^\+?\d{7,}$/.test(s.replace(/[\s\-()]/g, ""));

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

  if (!isSafeRecordKey(chatId)) {
    throw new Error("Invalid chatId");
  }
  if (!chatsMetaRam) chatsMetaRam = new Map<string, ChatMeta>();
  chatsMetaRam.set(chatId, merged);

  if (flushImmediately) {
    dirtyMetaChatIds.delete(chatId);
    if (isRedisConfigured()) {
      await redisCommand(["HSET", KEYS.chatsMetaHash, chatId, JSON.stringify(merged)]);
    } else {
      await writeKey(KEYS.chatsMetaLegacy, chatsMetaMapToRecord(chatsMetaRam));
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
    liveFeedRam = await readKey<LiveFeedItem[]>(KEYS.liveFeed, [], false, 5000);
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
 * Heals all numeric/placeholder DM names AND numeric @LID mentions inside dossiers
 * across `chatsMeta` and `liveFeed`.
 */
export async function healStoredChatsAndFeed(
  resolveName: (chatId: string, isGroup: boolean) => string | undefined,
  humanizeDossier?: (text: string, participantNames?: Record<string, string>) => string
): Promise<{ chatsHealed: number; dossiersHealed: number; feedHealed: number }> {
  const isNumericOrPlaceholder = (s?: string) =>
    !s ||
    s === "Direct Chat" ||
    s.startsWith("Group (") ||
    /^\+?\d{7,}$/.test(s.replace(/[\s\-()]/g, ""));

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
        const args: string[] = ["HSET", KEYS.chatsMetaHash];
        for (const [k, v] of chunk) {
          args.push(k, JSON.stringify(v));
        }
        await redisCommand(args);
      }
    } else {
      await writeKey(KEYS.chatsMetaLegacy, chatsMetaMapToRecord(chatsMetaRam));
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
    await writeKey(KEYS.liveFeed, feed);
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
    list = await readKey<ChatHistoryEntry[]>(`${KEYS.chatPrefix}${chatId}`, [], false, 60_000);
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
    existing = await readKey<ChatHistoryEntry[]>(`${KEYS.chatPrefix}${chatId}`, [], false, 60_000);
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

  const trimmed = combined.slice(-MAX_MESSAGES_PER_CHAT);
  chatHistoryRam.set(chatId, trimmed);
  dirtyChatIds.add(chatId);
  return incoming.length;
}

export async function getHistorySyncState(forceRefresh = false): Promise<HistorySyncState> {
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

export async function getChatHistory(chatId: string, limit = 30): Promise<ChatHistoryEntry[]> {
  let list = chatHistoryRam.get(chatId);
  if (!list) {
    list = await readKey<ChatHistoryEntry[]>(`${KEYS.chatPrefix}${chatId}`, [], true, 5000);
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
      await writeKey(`${KEYS.chatPrefix}${chatId}`, list);
      dirtyChatIds.delete(chatId);
      flushed++;
    }
  }

  // Flush ONLY dirty chatMeta entries atomically via Redis HSET (zero full-map overwrite!)
  if (!specificChatIds && dirtyMetaChatIds.size > 0 && chatsMetaRam) {
    const dirtyEntries = Array.from(dirtyMetaChatIds)
      .map((cid) => [cid, chatsMetaRam?.get(cid)] as const)
      .filter((entry): entry is readonly [string, ChatMeta] => Boolean(entry[1]));
    dirtyMetaChatIds.clear();

    if (dirtyEntries.length > 0) {
      if (isRedisConfigured()) {
        for (let i = 0; i < dirtyEntries.length; i += 40) {
          const chunk = dirtyEntries.slice(i, i + 40);
          const args: string[] = ["HSET", KEYS.chatsMetaHash];
          for (const [cid, meta] of chunk) {
            args.push(cid, JSON.stringify(meta));
          }
          await redisCommand(args);
        }
      } else {
        await writeKey(KEYS.chatsMetaLegacy, chatsMetaMapToRecord(chatsMetaRam));
      }
    }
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

export async function appendActivityLog(log: Omit<ActivityLog, "id" | "timestamp">): Promise<void> {
  const all = await readKey<ActivityLog[]>(KEYS.logs, [], false, 5000);
  all.unshift({
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    ...log,
  });
  await writeKey(KEYS.logs, all.slice(0, 150));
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
    expenses,
    memories,
    persona,
    chatsMeta,
    liveFeed,
    historySync,
    logs,
    workerStatus,
    settings,
    focusMode,
    missedPings,
    morningBrief,
  ] = await Promise.all([
    listReminders(),
    listTasks("all"),
    listExpenses("all"),
    listAllMemories(),
    getPersonaProfile(true),
    getAllChatMeta(true),
    listLiveFeed(),
    getHistorySyncState(true),
    listActivityLogs(),
    getWorkerStatus(),
    getAssistantSettings(true),
    getFocusMode(true),
    listMissedPings(),
    getMorningBriefConfig(true),
  ]);

  return {
    reminders,
    tasks,
    expenses,
    memories,
    persona,
    chatsMeta,
    liveFeed,
    historySync,
    logs,
    workerStatus,
    settings,
    focusMode,
    missedPings,
    morningBrief,
  };
}
