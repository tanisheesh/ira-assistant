import { jidNormalizedUser } from "@whiskeysockets/baileys";
import { setAntiBanPausedLocal } from "../lib/anti-ban";
import { flushContactBook } from "../lib/contacts";
import { checkAndAutoPostNewIntrobotPRs } from "../lib/github";
import { logger as appLogger, sanitizeLogValue } from "../lib/logger";
import { compactAndCleanMemories } from "../lib/memory";
import {
  checkAndSendFocusExpiryDigest,
  checkAndSendMorningBrief,
  processDueReminders,
} from "../lib/scheduler";
import {
  countChatMeta,
  flushDirtyChatHistories,
  getAssistantSettings,
  getLastMemoryCompactAt,
  renewWorkerLock,
  setLastMemoryCompactAt,
} from "../lib/store";
import { DeafGuardDeps, runDeafGuardTick } from "./deaf-guard";
import { scheduleWorkerReconnect } from "./reconnect";
import { publishWorkerStatus } from "./worker-status";
import { ws } from "./worker-state";

const WEEKLY_COMPACT_INTERVAL_MS = 7 * 24 * 3600_000;
const UNRESPONSIVE_PROBE_AFTER_MS = 15 * 60_000;
let memoryCompactInFlight = false;

function ownerJidOrNull(): string | null {
  const id = ws.activeSocket?.user?.id;
  return id ? jidNormalizedUser(id) : null;
}

async function reminderTick() {
  if (!ws.hasWorkerLock || ws.isShuttingDown) return;
  const fired = await processDueReminders();
  for (const r of fired) {
    console.log(`⏰ [Reminder Fired] -> ${r.targetChatName || r.chatName}: ${r.taskDescription}`);
  }
}

/** Fast lock renewal (enables <3s deploy handoff). */
async function lockTick() {
  if (ws.isShuttingDown) return;
  const settings = await getAssistantSettings(true);
  setAntiBanPausedLocal(settings.paused);
  if (!ws.hasWorkerLock) return;
  if (await renewWorkerLock(ws.instanceId, 25)) return;
  console.warn("🛡️ Lost distributed worker lock! Closing socket and retrying in standby.");
  ws.hasWorkerLock = false;
  ws.connectionOpen = false;
  const retired = ws.activeSocket;
  ws.activeSocket = null; // detach first: a retired socket's close never drives recovery
  retired?.end(new Error("Lock lost"));
  scheduleWorkerReconnect(5000);
}

/** Continuous outbox flush + status publish when counters changed. */
async function flushTick() {
  if (ws.isShuttingDown) return;
  const flushed = await flushDirtyChatHistories();
  await flushContactBook();
  if (flushed === 0 && !ws.statusMetricsDirty) return;
  ws.statusMetricsDirty = false;
  if (ws.activeSocket?.user) {
    const settings = await getAssistantSettings();
    await publishWorkerStatus(
      { state: "connected", paused: settings.paused, activeChatsCount: await countChatMeta() },
      settings.paused
    );
  }
  if (flushed > 0) {
    console.log(
      `👁️ [Continuous Reader] Synced ${flushed} chat(s) • Total read: ${ws.totalMessagesRead}`
    );
  }
}

/** A socket that emitted nothing for 15 min gets a cheap probe; a failed probe forces reconnect. */
async function probeUnresponsiveSocket() {
  const sock = ws.activeSocket;
  if (!sock || Date.now() - ws.lastSocketEventAt <= UNRESPONSIVE_PROBE_AFTER_MS) return;
  try {
    await sock.sendPresenceUpdate("unavailable");
    ws.lastSocketEventAt = Date.now();
  } catch (probeErr) {
    appLogger.warn("IraWorker", "Watchdog: socket unresponsive, forcing reconnect", {
      err: sanitizeLogValue(probeErr, 120),
    });
    sock.end(new Error("Watchdog timeout"));
  }
}

async function minuteTick(deafDeps: DeafGuardDeps) {
  if (ws.isShuttingDown) return;
  const ownerJid = ownerJidOrNull();
  if (!ownerJid) return;
  void checkAndSendMorningBrief(ownerJid);
  void checkAndSendFocusExpiryDigest(ownerJid);

  // Weekly memory hygiene (timestamp persisted in Redis → survives redeploys).
  if (
    !memoryCompactInFlight &&
    Date.now() - (await getLastMemoryCompactAt()) > WEEKLY_COMPACT_INTERVAL_MS
  ) {
    memoryCompactInFlight = true;
    await setLastMemoryCompactAt(Date.now());
    void compactAndCleanMemories().finally(() => {
      memoryCompactInFlight = false;
    });
  }

  await probeUnresponsiveSocket();
  await runDeafGuardTick(deafDeps);

  // Heartbeat + live receive health, so the dashboard never freezes and shows deaf state.
  const [activeChatsCount, settings] = await Promise.all([countChatMeta(), getAssistantSettings()]);
  await publishWorkerStatus(
    { state: "connected", paused: settings.paused, activeChatsCount },
    settings.paused
  );
}

async function prWatcherTick() {
  const ownerJid = ownerJidOrNull();
  if (!ws.hasWorkerLock || ws.isShuttingDown || !ownerJid) return;
  await checkAndAutoPostNewIntrobotPRs(ownerJid);
}

function every(ms: number, label: string, fn: () => Promise<void>) {
  setInterval(() => {
    fn().catch((err: unknown) =>
      appLogger.warn("IraWorker", `${label} failed`, { err: sanitizeLogValue(err, 160) })
    );
  }, ms);
}

export function startBackgroundTimers(deafDeps: DeafGuardDeps) {
  every(5_000, "Reminder tick", reminderTick);
  every(10_000, "Lock renewal tick", lockTick);
  every(12_000, "Outbox flush tick", flushTick);
  every(60_000, "Minute tick", () => minuteTick(deafDeps));
  every(120_000, "PR watcher tick", prWatcherTick);
  setTimeout(() => {
    prWatcherTick().catch((err: unknown) =>
      appLogger.warn("GitHubPRWatcher", "Initial check failed", { err: String(err) })
    );
  }, 20_000);
}
