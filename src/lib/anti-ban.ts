import { AntiBanMetrics } from "./types";

/**
 * 6-Layer Anti-Ban Shield for WhatsApp Personal Accounts
 *
 * Layer 1: Authentic Desktop Chrome Browser Fingerprint (never advertises "Bot"/"AI")
 * Layer 2: Human-Like Reading Pause + Proportional Typing Indicator + Reminder Staggering
 * Layer 3: Sliding Window Rate Limiter (6/min, 40/hr) + Per-Chat 3s Cooldown + Circuit Breaker
 * Layer 4: Triple Loop Deduplication (sentMessageIds + processedMessageIds + signature guard)
 * Layer 5: Smart Exponential Backoff Reconnects (never spams WhatsApp auth servers)
 * Layer 6: Instant Kill Switch (`paused`) + Distributed Single-Instance Worker Lock
 */

const MAX_PER_MINUTE = Number(process.env.ANTIBAN_MAX_PER_MIN || 6);
const MAX_PER_HOUR = Number(process.env.ANTIBAN_MAX_PER_HOUR || 40);
const CHAT_COOLDOWN_MS = Number(process.env.ANTIBAN_CHAT_COOLDOWN_MS || 3000);

const sentTimestamps: number[] = [];
const lastChatSendAt = new Map<string, number>();
let lockSequence = 0;
const perChatQueues = new Map<string, { id: number; done: Promise<void> }>();
const sentMessageIds = new Set<string>();
const processedMessageIds = new Set<string>();

/**
 * Serializes outgoing sends per chat (async mutex) so two simultaneous commands
 * in the same group NEVER collide or bypass the 3s per-chat cooldown!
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

/**
 * Layer 1: Authentic standard Chrome browser tuple (never advertises "Bot" or "AI").
 * Uses Ubuntu Chrome (`WEB_BROWSER` subplatform) which works with `syncFullHistory: true`
 * without triggering WhatsApp's 428 Desktop subplatform rejection.
 */
export function getAuthenticBrowserTuple(): [string, string, string] {
  return ["Ubuntu", "Chrome", "22.04.4"];
}

/**
 * Random integer between min and max (inclusive)
 */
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
 * Layer 2b: Proportional typing simulation duration based on reply length (700ms - 2200ms)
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
    return false; // Already processed!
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
 * Layer 3: Enforces per-chat cooldown + sliding window velocity caps + circuit breaker.
 * If per-chat cooldown is still active, waits gracefully; if velocity cap hit, trips circuit breaker.
 */
export async function checkAndReserveSendSlot(
  chatId: string
): Promise<{ allowed: boolean; reason?: string }> {
  const now = Date.now();
  pruneOldTimestamps(now);

  if (localPausedState) {
    return { allowed: false, reason: "Assistant is paused (Kill Switch ON)" };
  }

  if (circuitTripped) {
    return {
      allowed: false,
      reason: `Anti-Ban circuit breaker active until ${new Date(circuitResetAt).toLocaleTimeString()}`,
    };
  }

  const oneMinAgo = now - 60_000;
  const sentLastMinute = sentTimestamps.filter((t) => t >= oneMinAgo).length;
  const sentLastHour = sentTimestamps.length;

  if (sentLastMinute >= MAX_PER_MINUTE) {
    circuitTripped = true;
    circuitResetAt = now + 90_000; // Cool down 90 seconds
    return {
      allowed: false,
      reason: `Per-minute safety cap reached (${sentLastMinute}/${MAX_PER_MINUTE}). Cooling down 90s.`,
    };
  }

  if (sentLastHour >= MAX_PER_HOUR) {
    circuitTripped = true;
    circuitResetAt = now + 10 * 60_000; // Cool down 10 minutes
    return {
      allowed: false,
      reason: `Hourly safety cap reached (${sentLastHour}/${MAX_PER_HOUR}). Cooling down 10m.`,
    };
  }

  // Per-chat cooldown: wait remaining milliseconds smoothly instead of dropping
  const lastInChat = lastChatSendAt.get(chatId) || 0;
  const elapsed = now - lastInChat;
  if (elapsed < CHAT_COOLDOWN_MS) {
    await sleep(CHAT_COOLDOWN_MS - elapsed + randomBetween(100, 350));
  }

  const reserveNow = Date.now();
  sentTimestamps.push(reserveNow);
  lastChatSendAt.set(chatId, reserveNow);
  lastSendIso = new Date(reserveNow).toISOString();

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
    sentLastHour: sentTimestamps.length,
    maxPerMinute: MAX_PER_MINUTE,
    maxPerHour: MAX_PER_HOUR,
    chatCooldownMs: CHAT_COOLDOWN_MS,
    circuitTripped,
    lastSendAt: lastSendIso,
    workerLockOwner: currentLockOwner,
  };
}
