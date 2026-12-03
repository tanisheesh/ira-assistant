import makeWASocket, { makeCacheableSignalKeyStore, proto } from "@whiskeysockets/baileys";
import { getAuthenticBrowserTuple, setWorkerLockOwnerLabel } from "../lib/anti-ban";
import { loadContactBook } from "../lib/contacts";
import { logger as appLogger, sanitizeLogValue } from "../lib/logger";
import { getAssistantName } from "../lib/mentions";
import { HybridAuthHandle, useHybridAuthState } from "../lib/redis-auth";
import { registerLocalWhatsAppSender } from "../lib/scheduler";
import { acquireWorkerLock, getHistorySyncState, getWorkerStatus } from "../lib/store";
import { createBaileysLogger } from "./baileys-logger";
import { registerConnectionHandler } from "./connection-handler";
import { registerContactListeners } from "./contact-listeners";
import { getCachedGroupMetadata } from "./group-sync";
import { registerHistoryListener } from "./history-listener";
import { registerLiveReader } from "./live-reader";
import { resetForNewSocket } from "./receive-monitor";
import {
  clearScheduledReconnect,
  resolveWhatsAppWebVersion,
  scheduleWorkerReconnect,
} from "./reconnect";
import { SafeSendPayload } from "./send-dispatcher";
import { getSentMessage } from "./sent-message-store";
import { publishWorkerStatus } from "./worker-status";
import { ws } from "./worker-state";
import { registerZeroTraceListeners } from "./zero-trace-listeners";

const FRESH_RELINK_WINDOW_MS = 60 * 60_000;
const baileysLogger = createBaileysLogger();

/** Full history sync ONLY on initial pairing / post-QR restart / a fresh relink — never routine reconnects. */
async function shouldAllowHistorySync(isInitialPairing: boolean): Promise<boolean> {
  if (isInitialPairing || ws.pendingPostPairingHistorySync) return true;
  const hist = await getHistorySyncState(false);
  const startedMs = hist.startedAt ? Date.parse(hist.startedAt) : 0;
  return (
    (hist.phase === "awaiting_qr" || hist.phase === "receiving") &&
    startedMs > 0 &&
    Date.now() - startedMs < FRESH_RELINK_WINDOW_MS
  );
}

async function restoreCounters() {
  const prev = await getWorkerStatus();
  if (prev.totalMessagesRead && prev.totalMessagesRead > ws.totalMessagesRead) {
    ws.totalMessagesRead = prev.totalMessagesRead;
  }
  if (prev.lastMessageReadAt && !ws.lastMessageReadAt)
    ws.lastMessageReadAt = prev.lastMessageReadAt;
}

async function endPreviousSocket() {
  const retired = ws.activeSocket;
  ws.activeSocket = null; // detach first: a retired socket's close never drives recovery
  if (retired) {
    try {
      retired.end(new Error("Replacing previous socket"));
    } catch (endErr) {
      appLogger.warn("IraWorker", "Ending previous socket failed", {
        err: sanitizeLogValue(endErr, 120),
      });
    }
  }
  ws.connectionOpen = false;
  if (ws.auth) await ws.auth.flushAuthWrites();
}

/** Creates the WhatsApp socket (one at a time) under the distributed worker lock. */
/** Background one-shot: encrypts legacy plaintext auth values (CAS-guarded, retried next boot). */
async function encryptLegacyAuthState(auth: HybridAuthHandle) {
  try {
    await auth.encryptLegacyValues();
  } catch (err) {
    appLogger.warn("IraAuthStore", "Auth state encryption pass failed; retrying next boot", {
      err: sanitizeLogValue(err, 160),
    });
  }
}

export async function startWhatsAppWorker(send: (payload: SafeSendPayload) => Promise<boolean>) {
  if (ws.isShuttingDown || ws.isStartingWorker) return;
  clearScheduledReconnect();
  ws.isStartingWorker = true;
  try {
    await endPreviousSocket();

    // Fast 25s TTL lock → <3s deploy handoff (standby retries every 5s).
    const lock = await acquireWorkerLock(ws.instanceId, 25);
    setWorkerLockOwnerLabel(lock.currentOwner);
    if (!lock.acquired) {
      ws.hasWorkerLock = false;
      appLogger.warn("IraWorker", "Standby: another worker owns the session; retrying in 5s", {
        owner: lock.currentOwner,
      });
      await publishWorkerStatus({ state: "standby", qrDataUrl: null });
      scheduleWorkerReconnect(5000);
      return;
    }
    ws.hasWorkerLock = true;

    await loadContactBook(true);
    await restoreCounters();
    const version = await resolveWhatsAppWebVersion();
    appLogger.info("IraWorker", `Starting ${getAssistantName()} WhatsApp worker`, {
      instance: ws.instanceId,
      waVersion: version.join("."),
    });
    await publishWorkerStatus({ state: "connecting", qrDataUrl: null });

    // Throws on a Redis error (never silently falls back to fresh creds) → retried below.
    const auth = await useHybridAuthState();
    ws.auth = auth;
    const { state } = auth;
    const allowHistorySync = await shouldAllowHistorySync(!state.creds.me?.id);

    // Last check before the socket exists (no await between here and makeWASocket): the lock
    // may have been lost, or the owner may have disconnected, while we were loading.
    if (ws.isShuttingDown || ws.isManuallyDisconnected) return;
    if (!ws.hasWorkerLock) {
      scheduleWorkerReconnect(5000);
      return;
    }

    resetForNewSocket(ws.receive);
    ws.historyIngestAllowed = allowHistorySync;
    const sock = makeWASocket({
      version,
      logger: baileysLogger,
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, baileysLogger) },
      msgRetryCounterCache: ws.msgRetryCounterCache,
      getMessage: getSentMessage,
      cachedGroupMetadata: getCachedGroupMetadata,
      enableAutoSessionRecreation: true,
      enableRecentMessageCache: true,
      transactionOpts: { maxCommitRetries: 5, delayBetweenTriesMs: 500 },
      defaultQueryTimeoutMs: 60_000,
      keepAliveIntervalMs: 25_000,
      printQRInTerminal: false,
      browser: getAuthenticBrowserTuple(),
      // Anti-Ban: full history only during pairing / fresh relink, NEVER routine reconnects.
      syncFullHistory: allowHistorySync,
      // Passive history notifications (push names, recent, LID↔PN mappings) are always accepted:
      // Baileys 7 needs them for LID session mappings. Only FULL history is pairing/relink-only.
      shouldSyncHistoryMessage: ({ syncType }) =>
        allowHistorySync || syncType !== proto.HistorySync.HistorySyncType.FULL,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
    });
    ws.activeSocket = sock;
    ws.lastSocketEventAt = Date.now();
    void encryptLegacyAuthState(auth);

    registerLocalWhatsAppSender(({ chatId, text, mentions }) => send({ chatId, text, mentions }));
    sock.ev.on("creds.update", () => {
      auth
        .saveCreds()
        .catch((err: unknown) => appLogger.error("IraWorker", "Saving WhatsApp creds failed", err));
    });
    registerContactListeners(sock);
    registerZeroTraceListeners(sock);
    registerHistoryListener(sock);
    registerConnectionHandler(sock, {
      hasCreds: () => Boolean(state.creds.me?.id),
      clearSession: auth.clearSession,
    });
    registerLiveReader(sock, { baileysLogger, send });
  } catch (err) {
    appLogger.error("IraWorker", "Worker start failed; retrying in 15s", err);
    scheduleWorkerReconnect(15_000);
  } finally {
    ws.isStartingWorker = false;
  }
}
