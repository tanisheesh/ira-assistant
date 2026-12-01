import "dotenv/config";
import os from "os";
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  WAMessage,
  WAMessageStubType,
} from "@whiskeysockets/baileys";
import pino from "pino";
import QRCode from "qrcode";
import qrcodeTerminal from "qrcode-terminal";
import {
  calculateReadingDelayMs,
  calculateTypingDelayMs,
  checkAndReserveSendSlot,
  computeReconnectDelayMs,
  getAntiBanMetrics,
  getAuthenticBrowserTuple,
  markMessageProcessed,
  markMessageSentByIra,
  runWithChatSendLock,
  setAntiBanPausedLocal,
  setWorkerLockOwnerLabel,
  sleep,
  wasMessageSentByIra,
} from "../lib/anti-ban";
import {
  flushContactBook,
  getContactBookStats,
  getLinkedChatJids,
  linkLidAndPhone,
  loadContactBook,
  registerContactRecord,
  resolveFormattedPhone,
  resolveSavedDisplayName,
} from "../lib/contacts";
import { validateProductionEnv } from "../lib/env";
import { checkAndAutoPostNewIntrobotPRs } from "../lib/github-pr";
import {
  HistoricalMessageRecord,
  ingestHistoricalBatch,
  maybeConnectNewMessagesToDossier,
} from "../lib/history-sync";
import { processIncomingMessage } from "../lib/ira-brain";
import { logger as appLogger, sanitizeLogValue } from "../lib/logger";
import { sendOwnerPushNotification } from "../lib/push";
import { compactAndCleanMemories, maybeLearnFromPassiveChat } from "../lib/memory";
import {
  appendAssistantSignature,
  getAssistantName,
  getBareIdFromJid,
  getOwnerName,
  humanizeTextMentions,
  isAssistantOwnOutput,
  normalizeJid,
} from "../lib/mentions";
import { createBoundedCacheStore, useHybridAuthState } from "../lib/redis-auth";
import {
  cancelFollowUpIfReplied,
  checkAndSendFocusExpiryDigest,
  checkAndSendMorningBrief,
  processDueReminders,
  registerLocalWhatsAppSender,
} from "../lib/scheduler";
import {
  acquireWorkerLock,
  addMissedPing,
  appendActivityLog,
  attachMessageIdToLastAssistantReply,
  deleteMessagesFromChatStore,
  flushDirtyChatHistories,
  getAllChatMeta,
  getAssistantSettings,
  getChatMeta,
  getFocusMode,
  getHistorySyncState,
  getLastMemoryCompactAt,
  getWorkerStatus,
  healStoredChatsAndFeed,
  pruneEmptyPhantomChats,
  purgeFullChatTrace,
  recordContinuousChatRead,
  releaseWorkerLock,
  renewWorkerLock,
  setLastMemoryCompactAt,
  updateHistorySyncState,
  updateWorkerStatus,
  upsertChatMeta,
} from "../lib/store";
import {
  groupMetaCache,
  hydrateAllParticipatingGroups,
  markContactUpsertReceived,
  resolveContactName,
  resolveGroupInfo,
  syncPhonebookFromWhatsApp,
} from "./group-sync";
import { createWorkerHttpServer } from "./http-bridge";
import { extractLiveMediaAttachments } from "./media-handler";
import {
  extractMessageDetails,
  isHistoricalCatchupMessage,
  isIgnoredChatJid,
  parseBaileysTimestampMs,
} from "./message-extractor";

const basePinoLogger = pino({ level: "silent" });
const workerStartTime = Date.now();
const instanceId = `${os.hostname()}-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;

let activeSocket: ReturnType<typeof makeWASocket> | null = null;
let activeClearSession: (() => Promise<void>) | null = null;
let activeFlushAuthWrites: (() => Promise<void>) | null = null;
let activeEvictSession: ((bareIdPrefix: string) => Promise<number>) | null = null;
let activeEvictGroupSenderKeys: ((groupChatId: string) => Promise<number>) | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let isStartingWorker = false;
const msgRetryCounterCache = createBoundedCacheStore(1000, 15 * 60_000);
const decryptFailureTracker = new Map<
  string,
  { count: number; firstAt: number; lastHealedAt: number }
>();
let isRelinkingFullSync = false;
let isManuallyDisconnected = false;
let pendingPostPairingHistorySync = false;
let reconnectAttempts = 0;
let totalReconnects = 0;
let hasWorkerLock = false;
let isShuttingDown = false;
let lastSocketEventAt = Date.now();
let connectedAtMs = 0;
let totalMessagesRead = 0;
let lastMessageReadAt: string | null = null;
let statusMetricsDirty = false;
let lastOnDemandBackfillAt = 0;
const backfilledThisSession = new Set<string>();
const focusAutoRepliedChats = new Map<string, number>();

/**
 * Silent Baileys logger wrapper that also intercepts WhatsApp's `clearChatAction`
 * App-State sync mutations (which Baileys parses in `processSyncAction` without emitting
 * a dedicated event) so "Clear Chat" on WhatsApp wipes Ira's trace in real time!
 */
function createBaileysLogger(): pino.Logger {
  const wrap = (inner: pino.Logger): pino.Logger =>
    new Proxy(inner, {
      get(target, prop, receiver) {
        if (prop === "child") {
          return (bindings: pino.Bindings) => wrap(target.child(bindings));
        }
        if (prop === "debug") {
          return (obj: unknown, msg?: string) => {
            if (
              msg === "unprocessable update" &&
              connectedAtMs > 0 &&
              Date.now() - connectedAtMs > 10_000 &&
              obj &&
              typeof obj === "object"
            ) {
              const rec = obj as {
                id?: string;
                syncAction?: {
                  index?: string[];
                  syncAction?: { value?: { clearChatAction?: unknown } };
                };
              };
              const isClearChat =
                Boolean(rec.syncAction?.syncAction?.value?.clearChatAction) ||
                rec.syncAction?.index?.[0] === "clearChat";
              const targetChatId = rec.id || rec.syncAction?.index?.[1];
              if (isClearChat && targetChatId && !isIgnoredChatJid(targetChatId)) {
                const aliases = getLinkedChatJids(targetChatId);
                void purgeFullChatTrace(aliases.length > 0 ? aliases : [targetChatId], "clear")
                  .then((res) => {
                    appLogger.info("ZeroTraceSync", "Cleared chat trace from WhatsApp Clear Chat", {
                      chatId: sanitizeLogValue(targetChatId, 50),
                      ...res,
                    });
                  })
                  .catch((err) => {
                    appLogger.warn("ZeroTraceSync", "Clear Chat purge failed", {
                      err: String(err),
                    });
                  });
              }
            }
          };
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === "function" ? val.bind(target) : val;
      },
    });
  return wrap(basePinoLogger);
}

const logger = createBaileysLogger();

/**
 * Anti-Ban Protected Outgoing WhatsApp Message Dispatcher (with Per-Chat Async Send Mutex + Optional Quoted Reply!)
 */
async function sendSafeWhatsAppMessage(payload: {
  chatId: string;
  text: string;
  mentions?: string[];
  quotedMsg?: WAMessage;
  bypassPauseCheck?: boolean;
}): Promise<boolean> {
  return runWithChatSendLock(payload.chatId, async () => {
    if (!activeSocket) return false;

    const settings = await getAssistantSettings();
    setAntiBanPausedLocal(payload.bypassPauseCheck ? false : settings.paused);

    const slot = await checkAndReserveSendSlot(payload.chatId);
    if (!slot.allowed) {
      appLogger.warn("AntiBan", "Blocked outgoing send", {
        chatId: sanitizeLogValue(payload.chatId, 80),
        reason: slot.reason || "rate_limit",
      });
      await appendActivityLog({
        type: "antiban",
        chatId: payload.chatId,
        output: `Blocked by Anti-Ban Shield: ${slot.reason}`,
      });
      return false;
    }

    try {
      await sleep(calculateReadingDelayMs());
      try {
        await activeSocket.sendPresenceUpdate("composing", payload.chatId);
      } catch (presenceErr) {
        appLogger.warn("IraWorker", "Presence composing update failed", {
          err: sanitizeLogValue(presenceErr, 80),
        });
      }
      await sleep(calculateTypingDelayMs(payload.text));

      const sent = await activeSocket.sendMessage(
        payload.chatId,
        {
          text: payload.text,
          mentions: payload.mentions && payload.mentions.length > 0 ? payload.mentions : undefined,
        },
        payload.quotedMsg ? { quoted: payload.quotedMsg } : undefined
      );

      if (sent?.key?.id) {
        markMessageSentByIra(sent.key.id);
        void attachMessageIdToLastAssistantReply(payload.chatId, sent.key.id);
      }

      try {
        await activeSocket.sendPresenceUpdate("paused", payload.chatId);
      } catch (presenceErr) {
        appLogger.warn("IraWorker", "Presence paused update failed", {
          err: sanitizeLogValue(presenceErr, 80),
        });
      }
      return true;
    } catch (err) {
      console.error("[IraWorker] Failed to send message:", err);
      return false;
    }
  });
}

function clearScheduledReconnect() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleWorkerReconnect(delayMs: number) {
  clearScheduledReconnect();
  if (isShuttingDown || isManuallyDisconnected) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startWhatsAppWorker().catch(console.error);
  }, delayMs);
}

async function resolveWhatsAppWebVersion(): Promise<[number, number, number]> {
  try {
    const live = await fetchLatestWaWebVersion({});
    if (live?.version && Array.isArray(live.version) && live.version.length === 3) {
      return live.version;
    }
  } catch (err) {
    appLogger.warn("IraWorker", "fetchLatestWaWebVersion failed; falling back to Baileys version", {
      err: String(err),
    });
  }
  const fallback = await fetchLatestBaileysVersion();
  return fallback.version;
}

async function startWhatsAppWorker() {
  if (isShuttingDown || isStartingWorker) return;
  clearScheduledReconnect();
  isStartingWorker = true;
  try {
    // Close any lingering socket before creating a fresh one (prevents parallel fighting sockets!)
    if (activeSocket) {
      try {
        activeSocket.end(new Error("Replacing previous socket"));
      } catch {
        // ignore
      }
      activeSocket = null;
    }
    if (activeFlushAuthWrites) {
      await activeFlushAuthWrites();
    }

    // Fast 25s TTL lock -> <3s deploy handoff (retrying every 5s in standby!)
    const lock = await acquireWorkerLock(instanceId, 25);
    setWorkerLockOwnerLabel(lock.currentOwner);

    if (!lock.acquired) {
      hasWorkerLock = false;
      console.warn(
        `🛡️ [Standby Mode] Another Ira worker (${lock.currentOwner}) owns the session. Retrying lock in 5s...`
      );
      await updateWorkerStatus({
        state: "standby",
        qrDataUrl: null,
        uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
        antiBan: getAntiBanMetrics(),
      });
      scheduleWorkerReconnect(5000);
      return;
    }

    hasWorkerLock = true;
    const assistantName = getAssistantName();

    await loadContactBook(true);

    const prevStatus = await getWorkerStatus();
    if (prevStatus.totalMessagesRead && prevStatus.totalMessagesRead > totalMessagesRead) {
      totalMessagesRead = prevStatus.totalMessagesRead;
    }
    if (prevStatus.lastMessageReadAt && !lastMessageReadAt) {
      lastMessageReadAt = prevStatus.lastMessageReadAt;
    }

    const version = await resolveWhatsAppWebVersion();
    console.log("==========================================================");
    console.log(
      `🚀 Starting ${assistantName} 24/7 WhatsApp Assistant Worker (${instanceId}) · WA ${version.join(".")}`
    );
    console.log("🔒 Strict Owner-Only • 🎙️ Whisper Voice • 📸 Vision • 🎯 Follow-Up Radar");
    console.log("==========================================================");

    await updateWorkerStatus({
      state: "connecting",
      qrDataUrl: null,
      uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
      reconnectCount: totalReconnects,
      totalMessagesRead,
      lastMessageReadAt,
      antiBan: getAntiBanMetrics(),
    });

    const {
      state,
      saveCreds,
      clearSession,
      flushAuthWrites,
      evictSessionByPrefix,
      evictGroupSenderKeys,
    } = await useHybridAuthState();
    activeClearSession = clearSession;
    activeFlushAuthWrites = flushAuthWrites;
    activeEvictSession = evictSessionByPrefix;
    activeEvictGroupSenderKeys = evictGroupSenderKeys;

    const isInitialPairing = !Boolean(state.creds.me?.id);
    const currentHistSync = await getHistorySyncState(false);
    const syncStartedMs = currentHistSync.startedAt ? Date.parse(currentHistSync.startedAt) : 0;
    const isFreshRelinkWindow =
      (currentHistSync.phase === "awaiting_qr" || currentHistSync.phase === "receiving") &&
      (!syncStartedMs || Date.now() - syncStartedMs < 60 * 60_000);
    const shouldAllowHistorySync =
      isInitialPairing || pendingPostPairingHistorySync || isFreshRelinkWindow;

    const sock = makeWASocket({
      version,
      logger,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger),
      },
      msgRetryCounterCache,
      printQRInTerminal: false,
      browser: getAuthenticBrowserTuple(),
      // Anti-Ban Shield: ONLY enable full history sync during initial QR pairing / post-QR 515 restart, NEVER routine reconnects!
      syncFullHistory: shouldAllowHistorySync,
      shouldSyncHistoryMessage: () => shouldAllowHistorySync,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
    });

    activeSocket = sock;
    lastSocketEventAt = Date.now();

    registerLocalWhatsAppSender(async ({ chatId, text, mentions }) => {
      return sendSafeWhatsAppMessage({ chatId, text, mentions });
    });

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("contacts.upsert", (contacts) => {
      markContactUpsertReceived();
      for (const c of contacts) {
        registerContactRecord({
          id: c.id,
          lid: c.lid,
          jid: c.jid,
          name: c.name,
          notify: c.notify,
          verifiedName: c.verifiedName,
        });
      }
    });

    sock.ev.on("contacts.update", (updates) => {
      markContactUpsertReceived();
      for (const c of updates) {
        registerContactRecord({
          id: c.id,
          lid: c.lid,
          jid: c.jid,
          name: c.name,
          notify: c.notify,
          verifiedName: c.verifiedName,
        });
      }
    });

    sock.ev.on("chats.phoneNumberShare", ({ lid, jid }) => {
      linkLidAndPhone(lid, jid);
    });

    sock.ev.on("chats.upsert", (chats) => {
      for (const ch of chats) {
        if (!ch.id || isIgnoredChatJid(ch.id)) continue;
        // Register saved names in phonebook only — never create empty 0-message phantom chats!
        if (ch.name && !ch.id.endsWith("@g.us")) {
          registerContactRecord({ id: ch.id, name: ch.name });
        }
      }
    });

    sock.ev.on("groups.upsert", (groups) => {
      for (const g of groups) {
        if (g.id && g.subject) {
          groupMetaCache.set(g.id, {
            name: g.subject,
            participants: {},
            participantJids: [],
            fetchedAt: Date.now(),
          });
        }
      }
    });

    // 🧹 ZERO-TRACE PRIVACY SYNC:
    // 1. Delete entire chat ("Delete chat" from WhatsApp chat screen) -> full nuclear wipe!
    sock.ev.on("chats.delete", async (deletedChatIds) => {
      for (const rawId of deletedChatIds) {
        if (!rawId || isIgnoredChatJid(rawId)) continue;
        const aliases = getLinkedChatJids(rawId);
        const res = await purgeFullChatTrace(aliases.length > 0 ? aliases : [rawId], "delete");
        appLogger.info("ZeroTraceSync", "Purged deleted WhatsApp chat", {
          chatId: sanitizeLogValue(rawId, 50),
          ...res,
        });
      }
    });

    // 2. Delete single message ("Delete for me") OR bulk clear (`all: true`)
    sock.ev.on("messages.delete", async (payload) => {
      try {
        if ("all" in payload && payload.all && payload.jid) {
          const aliases = getLinkedChatJids(payload.jid);
          const res = await purgeFullChatTrace(
            aliases.length > 0 ? aliases : [payload.jid],
            "clear"
          );
          appLogger.info("ZeroTraceSync", "Cleared all messages for chat", {
            chatId: sanitizeLogValue(payload.jid, 50),
            ...res,
          });
          return;
        }

        if ("keys" in payload && Array.isArray(payload.keys)) {
          const byChat = new Map<string, string[]>();
          for (const k of payload.keys) {
            if (!k?.id || !k?.remoteJid || isIgnoredChatJid(k.remoteJid)) continue;
            const normChat = normalizeJid(k.remoteJid);
            const list = byChat.get(normChat) || [];
            list.push(k.id);
            byChat.set(normChat, list);
          }
          for (const [cid, msgIds] of byChat.entries()) {
            const aliases = getLinkedChatJids(cid);
            const res = await deleteMessagesFromChatStore({
              chatIds: aliases.length > 0 ? aliases : [cid],
              messageIds: msgIds,
            });
            if (res.historyRemoved > 0 || res.feedRemoved > 0) {
              appLogger.info("ZeroTraceSync", "Removed deleted message(s)", {
                chatId: sanitizeLogValue(cid, 50),
                count: msgIds.length,
                ...res,
              });
            }
          }
        }
      } catch (err) {
        appLogger.warn("ZeroTraceSync", "messages.delete handler failed", { err: String(err) });
      }
    });

    // 3. Delete for everyone (`ProtocolMessage.Type.REVOKE`)
    sock.ev.on("messages.update", async (updates) => {
      try {
        const byChat = new Map<string, string[]>();
        for (const item of updates) {
          const isRevoke =
            item.update?.messageStubType === WAMessageStubType.REVOKE ||
            item.update?.message === null;
          if (!isRevoke) continue;
          const rawChat = item.key?.remoteJid;
          if (!rawChat || isIgnoredChatJid(rawChat)) continue;
          const normChat = normalizeJid(rawChat);
          const ids = [item.key?.id, item.update?.key?.id].filter((x): x is string => Boolean(x));
          if (ids.length === 0) continue;
          const list = byChat.get(normChat) || [];
          list.push(...ids);
          byChat.set(normChat, list);
        }
        for (const [cid, msgIds] of byChat.entries()) {
          const aliases = getLinkedChatJids(cid);
          const res = await deleteMessagesFromChatStore({
            chatIds: aliases.length > 0 ? aliases : [cid],
            messageIds: msgIds,
          });
          if (res.historyRemoved > 0 || res.feedRemoved > 0) {
            appLogger.info("ZeroTraceSync", "Removed revoked message(s)", {
              chatId: sanitizeLogValue(cid, 50),
              ...res,
            });
          }
        }
      } catch (err) {
        appLogger.warn("ZeroTraceSync", "messages.update revoke handler failed", {
          err: String(err),
        });
      }
    });

    sock.ev.on(
      "messaging-history.set",
      async ({ chats, contacts, messages: histMessages, isLatest, progress, syncType }) => {
        lastSocketEventAt = Date.now();
        const ownerName = getOwnerName();
        const ownerJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined;

        if (contacts && contacts.length > 0) {
          markContactUpsertReceived();
          for (const c of contacts) {
            registerContactRecord({
              id: c.id,
              lid: c.lid,
              jid: c.jid,
              name: c.name,
              notify: c.notify,
              verifiedName: c.verifiedName,
            });
          }
        }

        if (chats && chats.length > 0) {
          for (const ch of chats) {
            const cid = ch.id;
            if (!cid || isIgnoredChatJid(cid)) continue;
            const isGroup = cid.endsWith("@g.us");
            // Index contact names only — chats with actual messages are registered by ingestHistoricalBatch!
            if (!isGroup && ch.name) {
              registerContactRecord({ id: cid, name: ch.name });
            }
          }
        }
        await flushContactBook();

        if (!histMessages || histMessages.length === 0) {
          await flushDirtyChatHistories();
          return;
        }

        const batch: HistoricalMessageRecord[] = [];
        for (const hm of histMessages) {
          const chatId = hm.key?.remoteJid;
          if (!chatId || isIgnoredChatJid(chatId)) continue;
          const details = extractMessageDetails(hm.message);
          const bodyText = details.text || details.mediaMarker || "";
          if (!bodyText.trim() || isAssistantOwnOutput(bodyText)) continue;

          const fromMe = Boolean(hm.key?.fromMe);
          const isGroup = chatId.endsWith("@g.us");
          const senderJid = fromMe
            ? ownerJid || "me"
            : isGroup
              ? hm.key?.participant || "unknown"
              : chatId;
          const senderName = fromMe
            ? ownerName
            : resolveContactName(senderJid, hm.pushName) ||
              (senderJid !== "unknown" ? getBareIdFromJid(senderJid) : "Member");

          const tsMs = parseBaileysTimestampMs(hm.messageTimestamp);
          const tsIso = new Date(tsMs).toISOString();

          const chatName = isGroup
            ? groupMetaCache.get(chatId)?.name || `Group (${chatId.slice(0, 8)})`
            : resolveSavedDisplayName(chatId) ||
              resolveContactName(chatId, fromMe ? undefined : hm.pushName) ||
              getBareIdFromJid(chatId);

          batch.push({
            messageId: hm.key?.id || `hist_${tsMs}_${Math.random().toString(36).slice(2, 6)}`,
            chatId,
            chatName,
            isGroup,
            senderName,
            senderJid,
            fromMe,
            text: humanizeTextMentions(bodyText),
            timestampISO: tsIso,
          });
        }

        if (batch.length > 0) {
          totalMessagesRead += batch.length;
          statusMetricsDirty = true;
          const stats = await ingestHistoricalBatch({
            messages: batch,
            waSyncProgress: typeof progress === "number" ? progress : undefined,
            isLatest,
            source: "whatsapp_sync",
          });
          console.log(
            `📚 [A-to-Z History] type=${syncType ?? "?"} progress=${progress ?? "?"}% -> ${stats.messagesIngested} msgs across ${stats.chatsTouched} chats`
          );
          if (isLatest) {
            pendingPostPairingHistorySync = false;
          }
        }
      }
    );

    sock.ev.on("connection.update", async (update) => {
      lastSocketEventAt = Date.now();
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        pendingPostPairingHistorySync = true;
        console.log("\n📱 Scan this QR Code from your WhatsApp (Linked Devices):\n");
        qrcodeTerminal.generate(qr, { small: true });

        try {
          const qrDataUrl = await QRCode.toDataURL(qr, { width: 300, margin: 2 });
          await Promise.all([
            updateWorkerStatus({
              state: "qr_ready",
              qrDataUrl,
              uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
              antiBan: getAntiBanMetrics(),
            }),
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
        } catch {
          // ignore
        }
      }

      if (connection === "open") {
        reconnectAttempts = 0;
        connectedAtMs = Date.now();
        if (pendingPostPairingHistorySync) {
          setTimeout(() => {
            pendingPostPairingHistorySync = false;
          }, 4 * 60_000);
        }
        const ownerJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : null;
        const ownerLid = sock.user?.lid ? jidNormalizedUser(sock.user.lid) : null;
        const ownerName = sock.user?.name || getOwnerName();
        if (ownerLid && ownerJid) {
          linkLidAndPhone(ownerLid, ownerJid);
        }

        console.log(
          `\n✅ ${assistantName} connected as: ${ownerName} (${ownerJid}${ownerLid ? ` / ${ownerLid}` : ""})`
        );

        const cbStats = getContactBookStats();
        if (cbStats.savedPhonebookNames < 50) {
          await syncPhonebookFromWhatsApp(sock);
        } else {
          // Heal any legacy numeric IDs inside dossiers silently on boot
          void healStoredChatsAndFeed(
            (cid) => resolveSavedDisplayName(cid) || resolveFormattedPhone(cid),
            (summary, pNames) => humanizeTextMentions(summary, pNames || {})
          );
        }

        await hydrateAllParticipatingGroups(sock);
        const prunedEmpty = await pruneEmptyPhantomChats();
        if (prunedEmpty > 0) {
          appLogger.info("IraWorker", "Pruned empty 0-message phantom chats", {
            count: prunedEmpty,
          });
        }
        const allMeta = await getAllChatMeta();

        await updateWorkerStatus({
          state: "connected",
          qrDataUrl: null,
          pairingCode: null,
          ownerJid,
          ownerLid,
          ownerName,
          uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
          reconnectCount: totalReconnects,
          totalMessagesRead,
          activeChatsCount: Object.keys(allMeta).length,
          lastMessageReadAt,
          antiBan: getAntiBanMetrics(),
        });
      }

      if (connection === "close") {
        // Ignore stale close events from an already-replaced socket!
        if (activeSocket && activeSocket !== sock) return;
        activeSocket = null;
        const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output
          ?.statusCode;

        console.warn(`⚠️ WhatsApp closed (status=${statusCode}, attempt=${reconnectAttempts + 1})`);

        // Flush in-flight Signal ratchet updates BEFORE reconnecting (prevents Bad MAC on 500 recycles!)
        if (activeFlushAuthWrites) {
          await activeFlushAuthWrites();
        }

        const isQrWaitingTimeout =
          statusCode === DisconnectReason.timedOut && !Boolean(state.creds.me?.id);

        await updateWorkerStatus({
          state: isQrWaitingTimeout ? "connecting" : "disconnected",
          qrDataUrl: null,
          uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
          reconnectCount: totalReconnects,
          totalMessagesRead,
          lastMessageReadAt,
          antiBan: getAntiBanMetrics(),
        });

        if (isShuttingDown || isRelinkingFullSync || isManuallyDisconnected) return;

        if (statusCode === DisconnectReason.connectionReplaced) {
          console.warn("🛡️ Connection replaced (440). Pausing 60s...");
          scheduleWorkerReconnect(60_000);
          return;
        }

        if (statusCode === DisconnectReason.loggedOut) {
          console.warn("Session logged out (401). Clearing auth state for fresh QR...");
          await clearSession();
          reconnectAttempts = 0;
        }

        const delayMs = isQrWaitingTimeout ? 2500 : computeReconnectDelayMs(reconnectAttempts);
        if (!isQrWaitingTimeout) {
          reconnectAttempts++;
          totalReconnects++;
        }
        console.log(`🔄 Reconnecting in ${(delayMs / 1000).toFixed(1)}s...`);
        scheduleWorkerReconnect(delayMs);
      }
    });

    // CONTINUOUS LIVE READER + VOICE + VISION + FOLLOW-UP RADAR + FOCUS MODE
    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      lastSocketEventAt = Date.now();
      if (type !== "notify" && type !== "append") return;

      const ownerJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined;
      const ownerLid = sock.user?.lid ? jidNormalizedUser(sock.user.lid) : undefined;
      const ownerName = getOwnerName();

      for (const msg of messages) {
        try {
          const msgId = msg.key.id;
          const chatId = msg.key.remoteJid;
          if (!msgId || isIgnoredChatJid(chatId) || !chatId) continue;

          if (wasMessageSentByIra(msgId)) continue;

          // Self-heal Signal Bad MAC / MessageCounterError decrypt failures (CIPHERTEXT stub).
          // CRITICAL: Check CIPHERTEXT & content BEFORE markMessageProcessed(msgId), otherwise
          // the empty stub permanently blacklists the messageId and drops the decrypted retry!
          if (msg.messageStubType === WAMessageStubType.CIPHERTEXT && activeEvictSession) {
            const rawSender = msg.key.fromMe
              ? ownerLid || ownerJid || ""
              : msg.key.participant || msg.key.remoteJid || "";
            const bareSender = getBareIdFromJid(rawSender);
            if (bareSender) {
              const now = Date.now();
              const entry = decryptFailureTracker.get(bareSender) || {
                count: 0,
                firstAt: now,
                lastHealedAt: 0,
              };
              if (now - entry.firstAt > 120_000) {
                entry.count = 0;
                entry.firstAt = now;
              }
              entry.count++;
              if (entry.count >= 2 && now - entry.lastHealedAt > 300_000) {
                entry.lastHealedAt = now;
                entry.count = 0;
                let evicted = await activeEvictSession(bareSender);
                if (msg.key.fromMe && ownerJid && ownerLid) {
                  const otherBare =
                    bareSender === getBareIdFromJid(ownerLid)
                      ? getBareIdFromJid(ownerJid)
                      : getBareIdFromJid(ownerLid);
                  if (otherBare && otherBare !== bareSender) {
                    evicted += await activeEvictSession(otherBare);
                  }
                }
                if (chatId.endsWith("@g.us") && activeEvictGroupSenderKeys) {
                  evicted += await activeEvictGroupSenderKeys(chatId);
                }
                appLogger.warn("IraWorker", "Auto-evicted corrupted Signal session after Bad MAC", {
                  bareSender: sanitizeLogValue(bareSender, 32),
                  evicted,
                });
              }
              decryptFailureTracker.set(bareSender, entry);
            }
            continue;
          }

          const details = extractMessageDetails(msg.message);
          const hasAnyContent = Boolean(
            details.text.trim() || details.mediaMarker || details.hasAudio || details.hasImage
          );
          if (!hasAnyContent) continue;
          if (!markMessageProcessed(msgId)) continue;
          if (details.text && isAssistantOwnOutput(details.text)) continue;

          const fromMe = Boolean(msg.key.fromMe);
          const isGroup = chatId.endsWith("@g.us");

          const msgTimestampMs = parseBaileysTimestampMs(msg.messageTimestamp);
          const msgTimestampIso = new Date(msgTimestampMs).toISOString();

          // Distinguish offline catch-up from fresh live `fromMe` phone/desktop appends!
          const isHistoricalCatchup = isHistoricalCatchupMessage({
            upsertType: type,
            fromMe,
            msgTimestampMs,
            connectedAtMs,
          });

          // Cross-link LID <-> PN whenever WhatsApp provides both
          if (msg.key.senderLid && msg.key.senderPn) {
            linkLidAndPhone(msg.key.senderLid, msg.key.senderPn);
          }
          if (msg.key.participantLid && msg.key.participantPn) {
            linkLidAndPhone(msg.key.participantLid, msg.key.participantPn);
          }
          if (!isGroup && chatId.endsWith("@lid") && msg.key.senderPn && !fromMe) {
            linkLidAndPhone(chatId, msg.key.senderPn);
          }

          const senderJid = fromMe
            ? ownerJid || "me"
            : isGroup
              ? msg.key.participant || msg.key.participantLid || msg.key.participantPn || "unknown"
              : chatId;

          const senderName = fromMe
            ? ownerName
            : resolveContactName(senderJid, msg.pushName) ||
              resolveSavedDisplayName(msg.key.participantPn) ||
              resolveSavedDisplayName(msg.key.senderPn) ||
              resolveFormattedPhone(senderJid) ||
              (senderJid !== "unknown" ? getBareIdFromJid(senderJid) : "Member");

          let chatName = isGroup
            ? groupMetaCache.get(chatId)?.name || `Group (${chatId.slice(0, 8)})`
            : resolveSavedDisplayName(chatId) ||
              resolveContactName(chatId, fromMe ? undefined : msg.pushName) ||
              resolveFormattedPhone(chatId) ||
              ((ownerJid && normalizeJid(chatId) === ownerJid) ||
              (ownerLid && normalizeJid(chatId) === ownerLid)
                ? `${ownerName} (Self-Chat)`
                : getBareIdFromJid(chatId));

          const mentionNames: Record<string, string> = {};
          let groupParticipantJids: string[] = [];

          if (isGroup) {
            const cached = groupMetaCache.get(chatId);
            if (cached) {
              chatName = cached.name;
              Object.assign(mentionNames, cached.participants);
              groupParticipantJids = cached.participantJids;
            } else {
              const gInfo = await resolveGroupInfo(sock, chatId);
              chatName = gInfo.name;
              Object.assign(mentionNames, gInfo.participants);
              groupParticipantJids = gInfo.participantJids;
            }
            for (const pJid of groupParticipantJids) {
              const saved = resolveSavedDisplayName(pJid);
              if (saved) {
                mentionNames[pJid] = saved;
                mentionNames[getBareIdFromJid(pJid)] = saved;
              }
            }
          }

          for (const mJid of details.mentionedJids) {
            const norm = normalizeJid(mJid);
            const resolved = resolveContactName(norm);
            if (resolved) {
              mentionNames[norm] = resolved;
              mentionNames[getBareIdFromJid(norm)] = resolved;
            }
          }

          // 🎯 Follow-Up Radar: If someone else replied in a chat, auto-cancel any pending wait-for-reply reminder!
          if (!fromMe && !isHistoricalCatchup) {
            void cancelFollowUpIfReplied(chatId, senderJid, senderName);
          }

          // 💤 Focus Mode: Collect urgent DMs or group @Tanish mentions while Focus Mode is active!
          if (!fromMe && !isHistoricalCatchup) {
            const focus = await getFocusMode();
            if (focus.active) {
              const mentionsOwner = details.mentionedJids.some((mj) => {
                const norm = normalizeJid(mj);
                return (ownerJid && norm === ownerJid) || (ownerLid && norm === ownerLid);
              });
              if (!isGroup || mentionsOwner) {
                await addMissedPing({
                  chatId,
                  chatName,
                  senderName,
                  text: details.text || details.mediaMarker || "(media)",
                  timestamp: msgTimestampIso,
                  isMention: mentionsOwner,
                });
                void sendOwnerPushNotification({
                  title: `Focus Ping: ${senderName}`,
                  body: `${isGroup ? `[${chatName}] ` : ""}${(details.text || details.mediaMarker || "(media)").slice(0, 140)}`,
                  tag: `ira-focus-${chatId}`,
                  url: "/",
                });
                // Anti-Ban Safety: ONLY auto-reply to known saved phonebook contacts (never unknown numbers) with 12h cooldown!
                if (!isGroup && focus.autoReplyInDms && resolveSavedDisplayName(chatId)) {
                  const lastAuto = focusAutoRepliedChats.get(chatId) || 0;
                  if (Date.now() - lastAuto > 12 * 3600_000) {
                    focusAutoRepliedChats.set(chatId, Date.now());
                    const untilStr = focus.untilISO
                      ? ` till ${new Date(focus.untilISO).toLocaleTimeString("en-IN", { timeZone: process.env.TIMEZONE || "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true })}`
                      : "";
                    const awayText = appendAssistantSignature(
                      `Hey ${senderName}! ${ownerName} is currently ${focus.reason || "busy"}${untilStr}. I've noted your message and will flag it as soon as he's free! ✨`
                    );
                    void sendSafeWhatsAppMessage({ chatId, text: awayText });
                  }
                }
              }
            }
          }

          // 🎙️ Voice Note Transcription (Groq Whisper FREE) & 📸 Image/Screenshot Vision
          const { voiceTranscript, quotedVoiceTranscript, imageBase64, imageMimeType } =
            await extractLiveMediaAttachments({
              msg,
              msgId,
              chatId,
              isGroup,
              fromMe,
              isHistoricalCatchup,
              details,
              ownerJid,
              ownerLid,
              sock,
              baileysLogger: logger,
            });

          const displayBody = voiceTranscript
            ? `[Voice]: ${voiceTranscript}`
            : details.text || details.mediaMarker || "";
          const humanizedText = humanizeTextMentions(displayBody, mentionNames);

          totalMessagesRead++;
          lastMessageReadAt = msgTimestampIso;
          statusMetricsDirty = true;

          await recordContinuousChatRead({
            messageId: msgId,
            chatId,
            chatName,
            isGroup,
            senderName,
            fromMe,
            text: humanizedText,
            timestampISO: msgTimestampIso,
          });

          const normQuotedSender = details.quotedSenderJid
            ? normalizeJid(details.quotedSenderJid)
            : undefined;
          const isQuotedFromOwner = Boolean(
            normQuotedSender &&
            ((ownerJid && normQuotedSender === ownerJid) ||
              (ownerLid && normQuotedSender === ownerLid))
          );
          const quotedSenderName = isQuotedFromOwner
            ? ownerName
            : details.quotedSenderJid
              ? resolveContactName(details.quotedSenderJid)
              : undefined;

          // Run Ira Brain
          const result = await processIncomingMessage(
            {
              messageId: msgId,
              chatId,
              chatName,
              isGroup,
              senderJid,
              senderName,
              fromMe,
              text: details.text || details.mediaMarker || "",
              timestamp: msgTimestampMs,
              mentionedJids: details.mentionedJids,
              mentionNames,
              groupParticipantJids,
              quotedText: details.quotedText,
              quotedSenderJid: details.quotedSenderJid,
              quotedSenderName,
              quotedStanzaId: details.quotedStanzaId,
              ownerJid,
              ownerLid,
              voiceTranscript,
              quotedVoiceTranscript,
              imageBase64,
              imageMimeType,
              isHistoricalCatchup,
            },
            { mode: "whatsapp-socket" }
          );

          // Passive Continuous Memory + Rolling Dossier Connector
          if (!result.triggered && !isHistoricalCatchup && details.text.trim()) {
            void maybeLearnFromPassiveChat({
              chatId,
              chatName,
              latestText: details.text,
              fromMe,
            });
          }
          if (!isHistoricalCatchup && details.text.trim()) {
            void maybeConnectNewMessagesToDossier({
              chatId,
              chatName,
              isGroup,
            });
          }

          // Gentle on-demand history backfill (skipped once full A-to-Z sync is already completed!)
          if (
            !isHistoricalCatchup &&
            !backfilledThisSession.has(chatId) &&
            Date.now() - lastOnDemandBackfillAt > 30_000 &&
            typeof msg.messageTimestamp === "number"
          ) {
            const histState = await getHistorySyncState(false);
            if (histState.phase === "completed") {
              backfilledThisSession.add(chatId);
            } else {
              const existingMeta = await getChatMeta(chatId);
              if (!existingMeta?.backfillRequested && !existingMeta?.historyDigestedAt) {
                backfilledThisSession.add(chatId);
                lastOnDemandBackfillAt = Date.now();
                void upsertChatMeta(chatId, { backfillRequested: true }, false);
                void sock
                  .fetchMessageHistory(50, msg.key, msg.messageTimestamp)
                  .catch((histErr) => {
                    appLogger.warn("IraWorker", "On-demand history backfill skipped", {
                      chatId: sanitizeLogValue(chatId, 60),
                      err: sanitizeLogValue(histErr, 80),
                    });
                  });
              } else {
                backfilledThisSession.add(chatId);
              }
            }
          }

          if (result.triggered && result.replyText) {
            console.log(
              `⚡ [${assistantName} Reply in ${result.latencyMs}ms via ${result.modelUsed || "ai"}] -> "${chatName}" (${result.actionTaken})`
            );

            // Multi-topic anchor: if owner swipe-quoted a specific message, reply directly to THAT message!
            let anchorQuoteMsg: WAMessage | undefined;
            if (result.replyToQuotedTarget && details.quotedStanzaId && details.quotedMsg) {
              anchorQuoteMsg = {
                key: {
                  remoteJid: chatId,
                  id: details.quotedStanzaId,
                  fromMe: isQuotedFromOwner,
                  ...(isGroup && details.quotedSenderJid
                    ? { participant: details.quotedSenderJid }
                    : {}),
                },
                message: details.quotedMsg,
              } as WAMessage;
            } else if (result.shouldQuoteOriginal) {
              anchorQuoteMsg = msg;
            }

            await sendSafeWhatsAppMessage({
              chatId,
              text: result.replyText,
              mentions: result.mentions,
              quotedMsg: anchorQuoteMsg,
              bypassPauseCheck:
                result.actionTaken === "pause_assistant" ||
                result.actionTaken === "resume_assistant",
            });
          } else if (
            fromMe &&
            details.text &&
            new RegExp(`\\b${assistantName}\\b`, "i").test(details.text)
          ) {
            appLogger.info("IraWorker", "Skipped owner wake message", {
              upsertType: type,
              isHistoricalCatchup,
              paused: Boolean(result.paused),
              ageMs: Date.now() - msgTimestampMs,
              chatName: sanitizeLogValue(chatName, 40),
            });
          }
        } catch (err) {
          console.error("[IraWorker] Error processing message:", err);
        }
      }
    });
  } finally {
    isStartingWorker = false;
  }
}

// ==========================================================
// BACKGROUND TIMERS:
// 1. 5s Precision Reminder Ticker
// 2. 10s Fast Distributed Lock Renewal (enables <3s deploy handoff!)
// 3. 12s Continuous RAM-to-Redis Flush
// 4. 60s Watchdog + Daily Morning Brief + Weekly Memory Hygiene
// ==========================================================

setInterval(async () => {
  if (!hasWorkerLock || isShuttingDown) return;
  try {
    const fired = await processDueReminders();
    for (const r of fired) {
      console.log(`⏰ [Reminder Fired] -> ${r.targetChatName || r.chatName}: ${r.taskDescription}`);
    }
  } catch (err) {
    console.error("[IraWorker] Reminder ticker error:", err);
  }
}, 5000);

setInterval(async () => {
  if (isShuttingDown) return;
  try {
    const settings = await getAssistantSettings(true);
    setAntiBanPausedLocal(settings.paused);

    if (hasWorkerLock) {
      const renewed = await renewWorkerLock(instanceId, 25);
      if (!renewed) {
        console.warn("🛡️ Lost distributed worker lock! Closing socket gracefully.");
        hasWorkerLock = false;
        activeSocket?.end(new Error("Lock lost"));
        activeSocket = null;
      }
    }
  } catch {
    // ignore
  }
}, 10_000);

setInterval(async () => {
  if (isShuttingDown) return;
  try {
    const flushed = await flushDirtyChatHistories();
    await flushContactBook();
    if (flushed > 0 || statusMetricsDirty) {
      statusMetricsDirty = false;
      const allMeta = await getAllChatMeta();
      if (activeSocket?.user) {
        const settings = await getAssistantSettings();
        await updateWorkerStatus({
          state: "connected",
          paused: settings.paused,
          uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
          reconnectCount: totalReconnects,
          totalMessagesRead,
          activeChatsCount: Object.keys(allMeta).length,
          lastMessageReadAt,
          antiBan: getAntiBanMetrics(settings.paused),
        });
      }
      if (flushed > 0) {
        console.log(
          `👁️ [Continuous Reader] Synced ${flushed} active chat(s) • Total read: ${totalMessagesRead}`
        );
      }
    }
  } catch {
    // ignore
  }
}, 12_000);

let memoryCompactInFlight = false;
const WEEKLY_COMPACT_INTERVAL_MS = 7 * 24 * 3600_000;

setInterval(async () => {
  if (isShuttingDown) return;
  try {
    if (activeSocket?.user) {
      const ownerJid = jidNormalizedUser(activeSocket.user.id);

      // ☀️ Daily Morning Brief check (configured IST time)
      void checkAndSendMorningBrief(ownerJid);

      // 🔓 Focus Mode auto-expiry missed-pings digest
      void checkAndSendFocusExpiryDigest(ownerJid);

      // 🧠 Weekly automatic Memory Hygiene Compactor (persisted timestamp in Redis -> survives redeploys!)
      if (!memoryCompactInFlight) {
        const lastCompactAt = await getLastMemoryCompactAt();
        if (Date.now() - lastCompactAt > WEEKLY_COMPACT_INTERVAL_MS) {
          memoryCompactInFlight = true;
          await setLastMemoryCompactAt(Date.now());
          void compactAndCleanMemories().finally(() => {
            memoryCompactInFlight = false;
          });
        }
      }

      // 💓 Refresh live worker uptime & heartbeat in Redis every 60s so Dashboard never freezes at "0m"!
      const [allMeta, settings] = await Promise.all([getAllChatMeta(), getAssistantSettings()]);
      await updateWorkerStatus({
        state: "connected",
        paused: settings.paused,
        uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
        reconnectCount: totalReconnects,
        totalMessagesRead,
        activeChatsCount: Object.keys(allMeta).length,
        lastMessageReadAt,
        antiBan: getAntiBanMetrics(settings.paused),
      });

      // 🩺 Socket Watchdog
      if (Date.now() - lastSocketEventAt > 15 * 60_000) {
        try {
          await activeSocket.sendPresenceUpdate("unavailable");
          lastSocketEventAt = Date.now();
        } catch {
          console.warn("🩺 [Watchdog] Socket unresponsive — clean reconnect.");
          activeSocket?.end(new Error("Watchdog timeout"));
        }
      }
    }
  } catch {
    // ignore
  }
}, 60_000);

// 🐙 2-Minute Introbot PR Watcher (Tech Team reviewer posts + Private Self-Chat review/CI alerts)
setInterval(async () => {
  if (!hasWorkerLock || isShuttingDown || !activeSocket?.user) return;
  try {
    const ownerJid = jidNormalizedUser(activeSocket.user.id);
    await checkAndAutoPostNewIntrobotPRs(ownerJid);
  } catch (err) {
    appLogger.warn("GitHubPRWatcher", "Interval check failed", { err: String(err) });
  }
}, 120_000);

setTimeout(() => {
  if (hasWorkerLock && !isShuttingDown && activeSocket?.user) {
    const ownerJid = jidNormalizedUser(activeSocket.user.id);
    void checkAndAutoPostNewIntrobotPRs(ownerJid);
  }
}, 20_000);

// ==========================================================
// HTTP SERVER FOR KEEP-ALIVE (/health) & VERCEL BRIDGE
// ==========================================================

const port = Number(process.env.PORT || 4000);

const server = createWorkerHttpServer({
  getHealthPayload: () => ({
    ok: true,
    service: "ira-whatsapp-worker",
    instanceId,
    hasWorkerLock,
    connected: Boolean(activeSocket?.user),
    totalMessagesRead,
    lastMessageReadAt,
    uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
    reconnectCount: totalReconnects,
    antiBan: getAntiBanMetrics(),
    timestamp: new Date().toISOString(),
  }),
  isConnected: () => Boolean(activeSocket?.user),
  onSyncContacts: async () => {
    if (!activeSocket) return { synced: false };
    return syncPhonebookFromWhatsApp(activeSocket);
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
    isManuallyDisconnected = false;
    isRelinkingFullSync = true;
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

      if (activeSocket) {
        try {
          await activeSocket.logout();
        } catch {
          activeSocket.end(new Error("Relinking for full history sync"));
        }
        activeSocket = null;
      }

      if (activeClearSession) {
        await activeClearSession();
      }

      await updateWorkerStatus({
        state: "connecting",
        qrDataUrl: null,
        pairingCode: null,
        uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
        reconnectCount: totalReconnects,
        totalMessagesRead,
        lastMessageReadAt,
        antiBan: getAntiBanMetrics(),
      });

      reconnectAttempts = 0;
      backfilledThisSession.clear();
      isRelinkingFullSync = false;
      scheduleWorkerReconnect(400);

      return {
        message: "Generating fresh WhatsApp QR code...",
      };
    } catch (err) {
      isRelinkingFullSync = false;
      throw err;
    }
  },
  onDisconnectWhatsApp: async () => {
    clearScheduledReconnect();
    isManuallyDisconnected = true;
    isRelinkingFullSync = false;
    if (activeSocket) {
      try {
        await activeSocket.logout();
      } catch {
        try {
          activeSocket.end(new Error("Owner disconnected WhatsApp"));
        } catch {
          // ignore
        }
      }
      activeSocket = null;
    }
    if (activeClearSession) {
      await activeClearSession();
    }
    reconnectAttempts = 0;
    backfilledThisSession.clear();
    await updateWorkerStatus({
      state: "disconnected",
      qrDataUrl: null,
      pairingCode: null,
      ownerJid: null,
      ownerLid: null,
      ownerName: null,
      uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
      reconnectCount: totalReconnects,
      totalMessagesRead,
      lastMessageReadAt,
      antiBan: getAntiBanMetrics(),
    });
    return {
      message: "WhatsApp disconnected & session cleared. Click 'Link / New QR' whenever ready.",
    };
  },
  onSendMessage: (payload) => sendSafeWhatsAppMessage(payload),
});

process.on("unhandledRejection", (reason) => {
  console.error("[IraWorker] Unhandled Rejection:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[IraWorker] Uncaught Exception:", err);
});

async function gracefulShutdown(signal: string) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  clearScheduledReconnect();
  console.log(`\n🛑 Received ${signal}. Closing socket, settling keys & releasing lock...`);
  try {
    // Close WhatsApp socket FIRST so no in-flight Signal ratchet updates get truncated on exit!
    if (activeSocket) {
      try {
        activeSocket.end(new Error(`Graceful shutdown (${signal})`));
      } catch {
        // ignore
      }
      activeSocket = null;
    }
    await sleep(350);
    if (activeFlushAuthWrites) {
      await activeFlushAuthWrites();
    }
    await flushDirtyChatHistories();
    await flushContactBook();
    await releaseWorkerLock(instanceId);
  } catch {
    // ignore
  }
  process.exit(0);
}

process.on("SIGINT", () => void gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => void gracefulShutdown("SIGTERM"));

server.listen(port, "0.0.0.0", () => {
  const envCheck = validateProductionEnv();
  if (!envCheck.ok) {
    appLogger.warn("IraWorker", "Missing production env vars", {
      missing: envCheck.missing.join(", "),
    });
  }
  console.log(`🌐 Ira Worker HTTP Health & Bridge listening on 0.0.0.0:${port}`);
  startWhatsAppWorker().catch(console.error);
});
