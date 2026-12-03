import { getAntiBanMetrics } from "../lib/anti-ban";
import { loadContactBook, resolveFormattedPhone, resolveSavedDisplayName } from "../lib/contacts";
import { clearStoredAuthState, getAuthStoreStats } from "../lib/redis-auth";
import { logger as appLogger, sanitizeLogValue } from "../lib/logger";
import { getBareIdFromJid, humanizeTextMentions } from "../lib/mentions";
import { healStoredChatsAndFeed, updateHistorySyncState } from "../lib/store";
import { syncPhonebookFromWhatsApp } from "./group-sync";
import { WorkerBridgeDeps } from "./http-bridge";
import { summarizeReceiveHealth } from "./receive-monitor";
import { clearScheduledReconnect, scheduleWorkerReconnect } from "./reconnect";
import { SafeSendPayload } from "./send-dispatcher";
import { summarizeWorkerHealth } from "./health-status";
import { getReceiveHealth, publishWorkerStatus } from "./worker-status";
import { uptimeSeconds, ws } from "./worker-state";

/** Logs out (or force-ends) the live socket and wipes the stored auth state. */
async function logoutAndClear(label: string) {
  const sock = ws.activeSocket;
  ws.activeSocket = null; // detach first: this socket's close must not schedule a reconnect
  ws.connectionOpen = false;
  if (sock) {
    try {
      await sock.logout();
    } catch (logoutErr) {
      appLogger.warn("IraWorker", `Logout failed (${label}); ending socket`, {
        err: sanitizeLogValue(logoutErr, 120),
      });
      sock.end(new Error(label));
    }
  }
  // Works even when startup failed on unreadable creds (no auth handle was ever loaded).
  if (ws.auth) await ws.auth.clearSession();
  else await clearStoredAuthState();
  ws.reconnectAttempts = 0;
  ws.backfilledThisSession.clear();
  ws.needsRelink = false;
  ws.deafReason = null;
}

export function createBridgeHandlers(
  send: (payload: SafeSendPayload) => Promise<boolean>
): WorkerBridgeDeps {
  return {
    getHealthPayload: () => {
      const connected = Boolean(ws.activeSocket?.user);
      const receive = getReceiveHealth();
      const { readFailures, writeFailures, encrypted } = getAuthStoreStats();
      return {
        ok: true,
        ...summarizeWorkerHealth({
          connected,
          hasWorkerLock: ws.hasWorkerLock,
          deafSuspect: receive.deafSuspect,
          needsRelink: receive.needsRelink,
          authReadFailures: readFailures,
          authWriteFailures: writeFailures,
          authEncrypted: encrypted,
        }),
        service: "ira-whatsapp-worker",
        instanceId: ws.instanceId,
        hasWorkerLock: ws.hasWorkerLock,
        connected,
        totalMessagesRead: ws.totalMessagesRead,
        lastMessageReadAt: ws.lastMessageReadAt,
        uptimeSeconds: uptimeSeconds(),
        reconnectCount: ws.totalReconnects,
        antiBan: getAntiBanMetrics(),
        receive: { ...receive, drops: summarizeReceiveHealth(ws.receive).totals.drops },
        authStore: { readFailures, writeFailures, encrypted },
        timestamp: new Date().toISOString(),
      };
    },
    isConnected: () => Boolean(ws.activeSocket?.user),
    onSyncContacts: async () => {
      if (!ws.activeSocket) return { synced: false };
      return syncPhonebookFromWhatsApp(ws.activeSocket);
    },
    onHealDossiers: async () => {
      await loadContactBook(true);
      return healStoredChatsAndFeed(
        (cid) => resolveSavedDisplayName(cid) || resolveFormattedPhone(cid),
        (summary, pNames) => humanizeTextMentions(summary, pNames || {})
      );
    },
    onRelinkFullSync: async () => {
      clearScheduledReconnect();
      ws.isManuallyDisconnected = false;
      ws.isRelinkingFullSync = true;
      try {
        await updateHistorySyncState({
          phase: "awaiting_qr",
          waSyncProgress: 0,
          totalMessagesReceived: 0,
          chatsQueuedForDigest: 0,
          chatsDigested: 0,
          memoriesExtracted: 0,
          styleSamplesLearned: 0,
          currentChatBeingRead: "Scan the fresh QR code to stream A-to-Z history",
          startedAt: new Date().toISOString(),
          completedAt: null,
        });
        await logoutAndClear("Relinking for full history sync");
        await publishWorkerStatus({ state: "connecting", qrDataUrl: null, pairingCode: null });
      } catch (err) {
        // Never leave the worker idle: a reconnect with logged-out creds hits 401 → clear → QR,
        // and the owner can simply press Link / New QR again.
        appLogger.error("IraWorker", "Relink failed; scheduling reconnect", err);
        scheduleWorkerReconnect(5000);
        throw err;
      } finally {
        ws.isRelinkingFullSync = false;
      }
      scheduleWorkerReconnect(400);
      return { message: "Generating fresh WhatsApp QR code..." };
    },
    onDisconnectWhatsApp: async () => {
      clearScheduledReconnect();
      ws.isManuallyDisconnected = true;
      ws.isRelinkingFullSync = false;
      await logoutAndClear("Owner disconnected WhatsApp");
      await publishWorkerStatus({
        state: "disconnected",
        qrDataUrl: null,
        pairingCode: null,
        ownerJid: null,
        ownerLid: null,
        ownerName: null,
      });
      return {
        message: "WhatsApp disconnected & session cleared. Click 'Link / New QR' whenever ready.",
      };
    },
    onHealSession: async (jid) => {
      if (!ws.auth) return { evicted: 0 };
      const evicted = jid.endsWith("@g.us")
        ? await ws.auth.evictGroupSenderKeys(jid)
        : await ws.auth.evictSessionByPrefix(getBareIdFromJid(jid));
      // Baileys keeps its own in-memory Signal key cache; recreate the socket so the evicted
      // keys are re-read from Redis (i.e. truly gone) instead of being served from that cache.
      if (evicted > 0 && ws.activeSocket) {
        ws.activeSocket.end(new Error("Manual Signal repair"));
      }
      return { evicted, reconnecting: evicted > 0 };
    },
    onSendMessage: (payload) => send(payload),
  };
}
