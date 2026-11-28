import { logger } from "../logger";
import {
  AssistantSettings,
  FocusModeState,
  HistorySyncState,
  MissedPing,
  MorningBriefConfig,
  PersonaProfile,
  WorkerConnectionStatus,
} from "../types";

export const STORE_KEYS = {
  reminders: "ira:reminders:v2",
  reminderLockPrefix: "ira:rem:lock:v2:",
  tasks: "ira:tasks:v2",
  memories: "ira:memories:v2",
  lastMemoryCompactAt: "ira:memories:last_compact_at:v2",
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

export const DEFAULT_PERSONA: PersonaProfile = {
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

export const DEFAULT_WORKER_STATUS: WorkerConnectionStatus = {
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

export const DEFAULT_SETTINGS: AssistantSettings = {
  paused: false,
  updatedAt: new Date().toISOString(),
};

export const DEFAULT_FOCUS_MODE: FocusModeState = {
  active: false,
  reason: "",
  untilISO: null,
  autoReplyInDms: false,
  startedAt: null,
};

export const DEFAULT_MORNING_BRIEF: MorningBriefConfig = {
  enabled: true,
  hour: 8,
  minute: 30,
  lastSentDate: null,
};

export const DEFAULT_HISTORY_SYNC: HistorySyncState = {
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

export async function readKey<T>(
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

export async function writeKey<T>(key: string, value: T): Promise<void> {
  l1Cache.set(key, { value, loadedAt: Date.now() });
  const serialized = JSON.stringify(value);

  if (isRedisConfigured()) {
    await redisCommand(["SET", key, serialized]);
  } else {
    memoryKvStore.set(key, serialized);
  }
}

export async function deleteKey(key: string): Promise<void> {
  l1Cache.delete(key);
  memoryKvStore.delete(key);
  if (isRedisConfigured()) {
    await redisCommand(["DEL", key]);
  }
}

export async function acquireWorkerLock(
  instanceId: string,
  ttlSeconds = 25
): Promise<{ acquired: boolean; currentOwner: string | null }> {
  if (!isRedisConfigured()) {
    return { acquired: true, currentOwner: instanceId };
  }

  const res = await redisCommand<string | null>([
    "SET",
    STORE_KEYS.workerLock,
    instanceId,
    "NX",
    "EX",
    ttlSeconds,
  ]);
  if (res === "OK") {
    return { acquired: true, currentOwner: instanceId };
  }

  const existing = await redisCommand<string | null>(["GET", STORE_KEYS.workerLock]);
  if (existing === instanceId) {
    await redisCommand(["EXPIRE", STORE_KEYS.workerLock, ttlSeconds]);
    return { acquired: true, currentOwner: instanceId };
  }

  return { acquired: false, currentOwner: existing };
}

export async function renewWorkerLock(instanceId: string, ttlSeconds = 25): Promise<boolean> {
  if (!isRedisConfigured()) return true;
  const existing = await redisCommand<string | null>(["GET", STORE_KEYS.workerLock]);
  if (!existing || existing === instanceId) {
    await redisCommand(["SET", STORE_KEYS.workerLock, instanceId, "EX", ttlSeconds]);
    return true;
  }
  return false;
}

export async function releaseWorkerLock(instanceId: string): Promise<void> {
  if (!isRedisConfigured()) return;
  const existing = await redisCommand<string | null>(["GET", STORE_KEYS.workerLock]);
  if (existing === instanceId) {
    await redisCommand(["DEL", STORE_KEYS.workerLock]);
  }
}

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
    `${STORE_KEYS.reminderLockPrefix}${reminderId}`,
    "1",
    "NX",
    "EX",
    ttlSeconds,
  ]);
  return res === "OK";
}

export async function getAssistantSettings(forceRefresh = false): Promise<AssistantSettings> {
  return readKey<AssistantSettings>(STORE_KEYS.settings, DEFAULT_SETTINGS, forceRefresh, 3000);
}

export async function setAssistantPaused(paused: boolean): Promise<AssistantSettings> {
  const next: AssistantSettings = { paused, updatedAt: new Date().toISOString() };
  await writeKey(STORE_KEYS.settings, next);
  return next;
}

export async function getFocusMode(forceRefresh = false): Promise<FocusModeState> {
  const state = await readKey<FocusModeState>(
    STORE_KEYS.focusMode,
    DEFAULT_FOCUS_MODE,
    forceRefresh,
    3000
  );
  if (state.active && state.untilISO && new Date(state.untilISO).getTime() <= Date.now()) {
    const expired: FocusModeState = { ...state, active: false };
    await writeKey(STORE_KEYS.focusMode, expired);
    return expired;
  }
  return state;
}

export async function setFocusMode(patch: Partial<FocusModeState>): Promise<FocusModeState> {
  const cur = await getFocusMode(true);
  const next: FocusModeState = { ...cur, ...patch };
  await writeKey(STORE_KEYS.focusMode, next);
  return next;
}

export async function listMissedPings(): Promise<MissedPing[]> {
  return readKey<MissedPing[]>(STORE_KEYS.missedPings, [], true);
}

export async function addMissedPing(ping: Omit<MissedPing, "id">): Promise<void> {
  const all = await listMissedPings();
  all.unshift({ id: `ping_${Date.now().toString(36)}`, ...ping });
  await writeKey(STORE_KEYS.missedPings, all.slice(0, 60));
}

export async function clearMissedPings(): Promise<void> {
  await writeKey(STORE_KEYS.missedPings, []);
}

export async function deleteMissedPingsByChatIds(chatIds: string[]): Promise<number> {
  if (chatIds.length === 0) return 0;
  const targetSet = new Set(chatIds);
  const all = await listMissedPings();
  const next = all.filter((p) => !targetSet.has(p.chatId));
  const removed = all.length - next.length;
  if (removed > 0) await writeKey(STORE_KEYS.missedPings, next);
  return removed;
}

export async function getMorningBriefConfig(forceRefresh = false): Promise<MorningBriefConfig> {
  return readKey<MorningBriefConfig>(
    STORE_KEYS.morningBrief,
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
  await writeKey(STORE_KEYS.morningBrief, next);
  return next;
}

export async function getLastMemoryCompactAt(forceRefresh = false): Promise<number> {
  const raw = await readKey<{ timestamp: number }>(
    STORE_KEYS.lastMemoryCompactAt,
    { timestamp: 0 },
    forceRefresh,
    60_000
  );
  return typeof raw.timestamp === "number" ? raw.timestamp : 0;
}

export async function setLastMemoryCompactAt(timestamp = Date.now()): Promise<void> {
  await writeKey(STORE_KEYS.lastMemoryCompactAt, { timestamp });
}
