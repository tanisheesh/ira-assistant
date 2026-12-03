import { DisconnectReason, jidNormalizedUser } from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import qrcodeTerminal from "qrcode-terminal";
import { computeReconnectDelayMs } from "../lib/anti-ban";
import {
  getContactBookStats,
  linkLidAndPhone,
  resolveFormattedPhone,
  resolveSavedDisplayName,
} from "../lib/contacts";
import { logger as appLogger, sanitizeLogValue } from "../lib/logger";
import { getAssistantName, getOwnerName, humanizeTextMentions } from "../lib/mentions";
import { sendOwnerPushNotification } from "../lib/push";
import {
  countChatMeta,
  healStoredChatsAndFeed,
  pruneEmptyPhantomChats,
  updateHistorySyncState,
} from "../lib/store";
import { hydrateAllParticipatingGroups, syncPhonebookFromWhatsApp } from "./group-sync";
import { markConnected, markPendingNotificationsReceived } from "./receive-monitor";
import { scheduleWorkerReconnect } from "./reconnect";
import { publishWorkerStatus } from "./worker-status";
import { WorkerSocket, ws } from "./worker-state";

async function onQr(qr: string) {
  ws.pendingPostPairingHistorySync = true;
  appLogger.info("IraWorker", "QR ready: scan it from WhatsApp → Linked Devices");
  qrcodeTerminal.generate(qr, { small: true });
  try {
    const qrDataUrl = await QRCode.toDataURL(qr, { width: 300, margin: 2 });
    await Promise.all([
      publishWorkerStatus({ state: "qr_ready", qrDataUrl }),
      updateHistorySyncState({
        phase: "awaiting_qr",
        startedAt: new Date().toISOString(),
        completedAt: null,
      }),
    ]);
    void sendOwnerPushNotification({
      title: "Ira needs WhatsApp QR scan",
      body: "Open Ira Command Center to relink your WhatsApp session.",
      tag: "ira-qr-needed",
      url: "/",
    });
  } catch (err) {
    appLogger.warn("IraWorker", "Failed to publish QR code status", {
      err: sanitizeLogValue(err, 120),
    });
  }
}

async function onOpen(sock: WorkerSocket) {
  ws.reconnectAttempts = 0;
  ws.connectedAtMs = Date.now();
  ws.connectionOpen = true;
  ws.preferLiveWaVersion = false;
  markConnected(ws.receive, ws.connectedAtMs);
  if (ws.pendingPostPairingHistorySync) {
    setTimeout(() => {
      ws.pendingPostPairingHistorySync = false;
    }, 4 * 60_000);
  }
  const ownerJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : null;
  const ownerLid = sock.user?.lid ? jidNormalizedUser(sock.user.lid) : null;
  const ownerName = sock.user?.name || getOwnerName();
  if (ownerLid && ownerJid) linkLidAndPhone(ownerLid, ownerJid);

  // Owner name and JIDs are PII: log only that the session is up.
  appLogger.info("IraWorker", `${getAssistantName()} connected to WhatsApp`, {
    hasLid: Boolean(ownerLid),
  });

  if (getContactBookStats().savedPhonebookNames < 50) {
    await syncPhonebookFromWhatsApp(sock);
  } else {
    // Heal any legacy numeric IDs inside dossiers silently on boot.
    void healStoredChatsAndFeed(
      (cid) => resolveSavedDisplayName(cid) || resolveFormattedPhone(cid),
      (summary, pNames) => humanizeTextMentions(summary, pNames || {})
    );
  }

  await hydrateAllParticipatingGroups(sock);
  const prunedEmpty = await pruneEmptyPhantomChats();
  if (prunedEmpty > 0) {
    appLogger.info("IraWorker", "Pruned empty 0-message phantom chats", { count: prunedEmpty });
  }
  await publishWorkerStatus({
    state: "connected",
    qrDataUrl: null,
    pairingCode: null,
    ownerJid,
    ownerLid,
    ownerName,
    activeChatsCount: await countChatMeta(),
  });
}

async function onClose(
  sock: WorkerSocket,
  statusCode: number | undefined,
  hasCreds: boolean,
  clearSession: () => Promise<void>
) {
  // Only the CURRENT socket drives recovery. Sockets retired on purpose (replacement, lock loss,
  // logout, shutdown) are detached from `ws.activeSocket` before `end()`, so their late close
  // events can never tear down a replacement.
  if (ws.activeSocket !== sock) return;
  ws.activeSocket = null;
  ws.connectionOpen = false;
  appLogger.warn("IraWorker", "WhatsApp connection closed", {
    status: statusCode,
    attempt: ws.reconnectAttempts + 1,
  });

  // Flush in-flight Signal ratchet updates BEFORE reconnecting (prevents Bad MAC on recycles).
  if (ws.auth) await ws.auth.flushAuthWrites();

  // A replacement may have started while we awaited; it owns status and recovery now.
  const superseded = () => ws.activeSocket !== null || ws.isStartingWorker;
  if (superseded()) return;

  const isQrWaitingTimeout = statusCode === DisconnectReason.timedOut && !hasCreds;
  await publishWorkerStatus({
    state: isQrWaitingTimeout ? "connecting" : "disconnected",
    qrDataUrl: null,
  });

  if (ws.isShuttingDown || ws.isRelinkingFullSync || ws.isManuallyDisconnected || superseded()) {
    return;
  }

  if (statusCode === DisconnectReason.connectionReplaced) {
    appLogger.warn("IraWorker", "Connection replaced (440); pausing 60s");
    scheduleWorkerReconnect(60_000);
    return;
  }
  if (statusCode === 405) {
    // WhatsApp rejected the client version: retry with the live WhatsApp Web version.
    ws.preferLiveWaVersion = true;
  }
  if (statusCode === DisconnectReason.loggedOut) {
    appLogger.warn("IraWorker", "Session logged out (401); clearing auth state for a fresh QR");
    await clearSession();
    ws.reconnectAttempts = 0;
  }

  const delayMs = isQrWaitingTimeout ? 2500 : computeReconnectDelayMs(ws.reconnectAttempts);
  if (!isQrWaitingTimeout) {
    ws.reconnectAttempts++;
    ws.totalReconnects++;
  }
  appLogger.info("IraWorker", "Reconnecting", { delaySeconds: (delayMs / 1000).toFixed(1) });
  scheduleWorkerReconnect(delayMs);
}

export function registerConnectionHandler(
  sock: WorkerSocket,
  opts: { hasCreds: () => boolean; clearSession: () => Promise<void> }
) {
  sock.ev.on("connection.update", async (update) => {
    ws.lastSocketEventAt = Date.now();
    const { connection, lastDisconnect, qr, receivedPendingNotifications } = update;
    try {
      if (qr) await onQr(qr);
      if (receivedPendingNotifications === true && ws.activeSocket === sock) {
        markPendingNotificationsReceived(ws.receive);
      }
      if (connection === "open") await onOpen(sock);
      if (connection === "close") {
        const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output
          ?.statusCode;
        await onClose(sock, statusCode, opts.hasCreds(), opts.clearSession);
      }
    } catch (err) {
      appLogger.error("IraWorker", "connection.update handler failed", err);
      if (connection === "close" && ws.activeSocket === null && !ws.isStartingWorker) {
        scheduleWorkerReconnect(computeReconnectDelayMs(ws.reconnectAttempts));
      }
    }
  });
}
