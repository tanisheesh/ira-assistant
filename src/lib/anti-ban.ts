import { isRedisConfigured, redisCommand } from "./store";
import { AntiBanMetrics } from "./types";

/**
 * 6-Layer Anti-Ban Shield for WhatsApp Personal Accounts
 *
 * Layer 1: Authentic Desktop Chrome Browser Fingerprint (never advertises "Bot"/"AI")
 * Layer 2: Human-Like Reading Pause + Proportional Typing Indicator + Reminder Staggering
 * Layer 3: Redis-Persisted Sliding Velocity Caps (5/min, 35/hr, 150/day) + 4s Per-Chat Cooldown + Circuit Breaker
 * Layer 4: Triple Loop Deduplication (sentMessageIds + processedMessageIds + signature guard)
 * Layer 5: Smart Exponential Backoff Reconnects (never spams WhatsApp auth servers)
 * Layer 6: Instant Kill Switch (`paused`) + Distributed Single-Instance Worker Lock
 */

function getMaxPerMinute(): number {
  return Number(process.env.ANTIBAN_MAX_PER_MIN || 5);
}

function getMaxPerHour(): number {
  return Number(process.env.ANTIBAN_MAX_PER_HOUR || 35);
}

function getMaxPerDay(): number {
  return Number(process.env.ANTIBAN_MAX_PER_DAY || 150);
}

function getChatCooldownMs(): number {
  return Number(process.env.ANTIBAN_CHAT_COOLDOWN_MS || 4000);
}

const sentTimestamps: number[] = [];
const lastChatSendAt = new Map<string, number>();
let lockSequence = 0;
const perChatQueues = new Map<string, { id: number; done: Promise<void> }>();
const sentMessageIds = new Set<string>();
const processedMessageIds = new Set<string>();

let cachedRedisHourlyCount = 0;
let cachedRedisDailyCount = 0;
let cachedDayKey = "";
let memoryDailyCount = 0;

function getLocalDateHourKeys(): { dayKey: string; hourKey: string } {
  const tz = process.env.TIMEZONE || "Asia/Kolkata";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hour12: false,
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value])
  );
  const dayKey = `${parts.year}-${parts.month}-${parts.day}`;
  const hourKey = `${dayKey}-${parts.hour}`;
  return { dayKey, hourKey };
}

/**
 * Serializes outgoing sends per chat (async mutex) so two simultaneous commands
 * in the same group NEVER collide or bypass the per-chat cooldown!
 */
export async function runWithChatSendLock<T>(chatId: string, fn: () => Promise<T>): Promise<T> {
  const prev = perChatQueues.get(chatId)?.done || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((res) => {
    release = res;
  });
  const tokenId = ++lockSequence;
  const done = (async () => {
    await prev;
    await next;
  })();
  perChatQueues.set(chatId, { id: tokenId, done });

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (perChatQueues.get(chatId)?.id === tokenId) {
      perChatQueues.delete(chatId);
    }
  }
}

let circuitTripped = false;
let circuitResetAt = 0;
let lastSendIso: string | null = null;
let currentLockOwner: string | null = null;
let localPausedState = false;

export function setAntiBanPausedLocal(paused: boolean) {
  localPausedState = paused;
}

export function setWorkerLockOwnerLabel(owner: string | null) {
  currentLockOwner = owner;
}

export function resetAntiBanCountersForTest() {
  sentTimestamps.length = 0;
  lastChatSendAt.clear();
  cachedRedisHourlyCount = 0;
  cachedRedisDailyCount = 0;
  cachedDayKey = "";
  memoryDailyCount = 0;
  circuitTripped = false;
  circuitResetAt = 0;
  localPausedState = false;
}

/**
 * Layer 1: Authentic standard Chrome browser tuple (never advertises "Bot" or "AI").
 * Uses Ubuntu Chrome (`WEB_BROWSER` subplatform) which works cleanly with Baileys
 * without triggering WhatsApp's 428 Desktop subplatform rejection.
 */
export function getAuthenticBrowserTuple(): [string, string, string] {
  return ["Ubuntu", "Chrome", "22.04.4"];
}

export function randomBetween(minMs: number, maxMs: number): number {
  return Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Layer 2a: Realistic reading pause before typing starts (550ms - 1150ms)
 */
export function calculateReadingDelayMs(): number {
  return randomBetween(550, 1150);
}

/**
 * Layer 2b: Proportional typing simulation duration based on reply length (600ms - 2200ms)
 */
export function calculateTypingDelayMs(text: string): number {
  const base = Math.min(Math.max(text.length * 16, 700), 2100);
  const jitter = randomBetween(-120, 220);
  return Math.max(600, base + jitter);
}

/**
 * Layer 2c: Stagger delay when multiple scheduled reminders fire at the exact same minute
 */
export function calculateReminderStaggerMs(index: number): number {
  if (index <= 0) return 0;
  return randomBetween(4000, 7500);
}

/**
 * Layer 4: Loop Deduplication trackers
 */
export function markMessageSentByIra(messageId?: string | null) {
  if (!messageId) return;
  sentMessageIds.add(messageId);
  if (sentMessageIds.size > 1000) {
    const first = sentMessageIds.values().next().value;
    if (first) sentMessageIds.delete(first);
  }
}

export function wasMessageSentByIra(messageId?: string | null): boolean {
  if (!messageId) return false;
  return sentMessageIds.has(messageId);
}

export function markMessageProcessed(messageId?: string | null): boolean {
  if (!messageId) return true;
  if (processedMessageIds.has(messageId)) {
    return false;
  }
  processedMessageIds.add(messageId);
  if (processedMessageIds.size > 1500) {
    const first = processedMessageIds.values().next().value;
    if (first) processedMessageIds.delete(first);
  }
  return true;
}

function pruneOldTimestamps(now: number) {
  const oneHourAgo = now - 3600_000;
  while (sentTimestamps.length > 0 && sentTimestamps[0] < oneHourAgo) {
    sentTimestamps.shift();
  }
  if (circuitTripped && now >= circuitResetAt) {
    circuitTripped = false;
  }
}

/**
 * Layer 3: Enforces per-chat cooldown + Redis-persisted hourly & daily velocity caps + circuit breaker.
 * Persisting counters in Redis guarantees worker restarts NEVER wipe safety rate limits!
 */
export async function checkAndReserveSendSlot(
  chatId: string
): Promise<{ allowed: boolean; reason?: string }> {
  const now = Date.now();
  pruneOldTimestamps(now);

  const maxPerMin = getMaxPerMinute();
  const maxPerHour = getMaxPerHour();
  const maxPerDay = getMaxPerDay();
  const chatCooldownMs = getChatCooldownMs();

  if (localPausedState) {
    return { allowed: false, reason: "Assistant is paused (Kill Switch ON)" };
  }

  if (circuitTripped) {
    return {
      allowed: false,
      reason: `Anti-Ban circuit breaker active until ${new Date(circuitResetAt).toLocaleTimeString()}`,
    };
  }

  const { dayKey, hourKey } = getLocalDateHourKeys();
  if (cachedDayKey !== dayKey) {
    cachedDayKey = dayKey;
    memoryDailyCount = 0;
    cachedRedisDailyCount = 0;
  }

  const oneMinAgo = now - 60_000;
  const sentLastMinute = sentTimestamps.filter((t) => t >= oneMinAgo).length;
  let sentLastHour = sentTimestamps.length;
  let sentToday = memoryDailyCount;

  // Read persistent cross-restart hourly & daily counts from Redis when available
  if (isRedisConfigured()) {
    const [rHour, rDay] = await Promise.all([
      redisCommand<string | number>(["GET", `ira:antiban:hr:${hourKey}`]),
      redisCommand<string | number>(["GET", `ira:antiban:day:${dayKey}`]),
    ]);
    if (rHour !== null) {
      cachedRedisHourlyCount = Number(rHour) || 0;
      sentLastHour = Math.max(sentLastHour, cachedRedisHourlyCount);
    }
    if (rDay !== null) {
      cachedRedisDailyCount = Number(rDay) || 0;
      sentToday = Math.max(sentToday, cachedRedisDailyCount);
    }
  }

  if (sentLastMinute >= maxPerMin) {
    circuitTripped = true;
    circuitResetAt = now + 90_000;
    return {
      allowed: false,
      reason: `Per-minute safety cap reached (${sentLastMinute}/${maxPerMin}). Cooling down 90s.`,
    };
  }

  if (sentLastHour >= maxPerHour) {
    circuitTripped = true;
    circuitResetAt = now + 10 * 60_000;
    return {
      allowed: false,
      reason: `Hourly safety cap reached (${sentLastHour}/${maxPerHour}). Cooling down 10m.`,
    };
  }

  if (sentToday >= maxPerDay) {
    circuitTripped = true;
    circuitResetAt = now + 30 * 60_000;
    return {
      allowed: false,
      reason: `Daily safety cap reached (${sentToday}/${maxPerDay}). Pausing 30m.`,
    };
  }

  // Per-chat cooldown: wait remaining milliseconds smoothly instead of dropping
  const lastInChat = lastChatSendAt.get(chatId) || 0;
  const elapsed = now - lastInChat;
  if (elapsed < chatCooldownMs) {
    await sleep(chatCooldownMs - elapsed + randomBetween(150, 450));
  }

  const reserveNow = Date.now();
  sentTimestamps.push(reserveNow);
  lastChatSendAt.set(chatId, reserveNow);
  memoryDailyCount += 1;
  lastSendIso = new Date(reserveNow).toISOString();

  if (isRedisConfigured()) {
    const [nextHr, nextDay] = await Promise.all([
      redisCommand<number>(["INCR", `ira:antiban:hr:${hourKey}`]),
      redisCommand<number>(["INCR", `ira:antiban:day:${dayKey}`]),
    ]);
    if (nextHr === 1) {
      void redisCommand(["EXPIRE", `ira:antiban:hr:${hourKey}`, 2 * 3600]);
    }
    if (nextDay === 1) {
      void redisCommand(["EXPIRE", `ira:antiban:day:${dayKey}`, 36 * 3600]);
    }
    if (typeof nextHr === "number") cachedRedisHourlyCount = nextHr;
    if (typeof nextDay === "number") cachedRedisDailyCount = nextDay;
  }

  return { allowed: true };
}

/**
 * Layer 5: Exponential backoff reconnect delay (4s -> 10s -> 25s -> 60s -> 180s -> 300s cap)
 */
export function computeReconnectDelayMs(attempt: number): number {
  const schedule = [4000, 10000, 25000, 60000, 180000, 300000];
  const base = schedule[Math.min(Math.max(attempt, 0), schedule.length - 1)];
  const jitter = randomBetween(0, 2000);
  return base + jitter;
}

/**
 * Layer 6: Export live metrics for Dashboard & /health
 */
export function getAntiBanMetrics(pausedOverride?: boolean): AntiBanMetrics {
  const now = Date.now();
  pruneOldTimestamps(now);
  const oneMinAgo = now - 60_000;

  return {
    paused: pausedOverride ?? localPausedState,
    sentLastMinute: sentTimestamps.filter((t) => t >= oneMinAgo).length,
    sentLastHour: Math.max(sentTimestamps.length, cachedRedisHourlyCount),
    sentToday: Math.max(memoryDailyCount, cachedRedisDailyCount),
    maxPerMinute: getMaxPerMinute(),
    maxPerHour: getMaxPerHour(),
    maxPerDay: getMaxPerDay(),
    chatCooldownMs: getChatCooldownMs(),
    circuitTripped,
    lastSendAt: lastSendIso,
    workerLockOwner: currentLockOwner,
  };
}
