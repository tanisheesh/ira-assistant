import "dotenv/config";
import os from "os";
import makeWASocket, {
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  WAMessage,
} from "@whiskeysockets/baileys";
import pino from "pino";
import QRCode from "qrcode";
import qrcodeTerminal from "qrcode-terminal";
import { transcribeAudioWithGroqWhisper } from "../lib/ai-client";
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
  linkLidAndPhone,
  loadContactBook,
  registerContactRecord,
  resolveFormattedPhone,
  resolveSavedDisplayName,
} from "../lib/contacts";
import {
  HistoricalMessageRecord,
  ingestHistoricalBatch,
  maybeConnectNewMessagesToDossier,
} from "../lib/history-sync";
import { processIncomingMessage } from "../lib/ira-brain";
import { logger as appLogger, sanitizeLogValue } from "../lib/logger";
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
import { useHybridAuthState } from "../lib/redis-auth";
import {
  cancelFollowUpIfReplied,
  checkAndSendMorningBrief,
  processDueReminders,
  registerLocalWhatsAppSender,
} from "../lib/scheduler";
import {
  acquireWorkerLock,
  addMissedPing,
  appendActivityLog,
  flushDirtyChatHistories,
  getAllChatMeta,
  getAssistantSettings,
  getChatMeta,
  getFocusMode,
  getHistorySyncState,
  getWorkerStatus,
  healStoredChatsAndFeed,
  isRedisConfigured,
  recordContinuousChatRead,
  redisCommand,
  releaseWorkerLock,
  renewWorkerLock,
  updateHistorySyncState,
  updateWorkerStatus,
  upsertChatMeta,
} from "../lib/store";
import { createWorkerHttpServer } from "./http-bridge";
import { extractMessageDetails, isIgnoredChatJid } from "./message-extractor";

const logger = pino({ level: "silent" });
const workerStartTime = Date.now();
const instanceId = `${os.hostname()}-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;

let activeSocket: ReturnType<typeof makeWASocket> | null = null;
let activeClearSession: (() => Promise<void>) | null = null;
let isRelinkingFullSync = false;
let reconnectAttempts = 0;
let totalReconnects = 0;
let hasWorkerLock = false;
let isShuttingDown = false;
let lastSocketEventAt = Date.now();
let totalMessagesRead = 0;
let lastMessageReadAt: string | null = null;
let statusMetricsDirty = false;
let lastOnDemandBackfillAt = 0;
let lastContactUpsertAt = 0;
const backfilledThisSession = new Set<string>();
const focusAutoRepliedChats = new Map<string, number>();

const groupMetaCache = new Map<
  string,
  {
    name: string;
    participants: Record<string, string>;
    participantJids: string[];
    fetchedAt: number;
  }
>();
const GROUP_META_TTL_MS = 6 * 3600_000;

function resolveContactName(jid?: string | null, pushName?: string | null): string | undefined {
  if (jid && pushName && pushName.trim()) {
    registerContactRecord({ id: jid, notify: pushName.trim() });
  }
  if (jid) {
    const saved = resolveSavedDisplayName(jid);
    if (saved) return saved;
  }
  return pushName?.trim() && /[a-zA-Z]/.test(pushName) ? pushName.trim() : undefined;
}

/**
 * Pulls a fresh snapshot of Tanish's ENTIRE WhatsApp phonebook (`critical_unblock_low`)
 * with event-settle debounce (waits until contacts.upsert finishes streaming!) + heals
 * ALL numeric LID DM names AND numeric @LID mentions inside all 249 dossiers!
 */
async function syncPhonebookFromWhatsApp(sock: ReturnType<typeof makeWASocket>): Promise<{
  savedPhonebookNames: number;
  chatsHealed: number;
  dossiersHealed: number;
  feedHealed: number;
}> {
  try {
    console.log("📒 [Phonebook Sync] Resyncing saved contacts snapshot...");
    await sock.authState.keys.set({
      "app-state-sync-version": { critical_unblock_low: null },
    });
    await sock.resyncAppState(["critical_unblock_low"], true);

    // Event-settle debounce: wait until contacts.upsert stops arriving for 2s (max 12s)
    const waitStart = Date.now();
    await sleep(1800);
    while (Date.now() - lastContactUpsertAt < 1800 && Date.now() - waitStart < 12_000) {
      await sleep(500);
    }

    await flushContactBook();
    const healed = await healStoredChatsAndFeed(
      (cid) => resolveSavedDisplayName(cid) || resolveFormattedPhone(cid),
      (summary, pNames) => humanizeTextMentions(summary, pNames || {})
    );
    const stats = getContactBookStats();
    console.log(
      `📒 [Phonebook Sync] Done! savedNames=${stats.savedPhonebookNames}, chatsHealed=${healed.chatsHealed}, dossiersHealed=${healed.dossiersHealed}, feedHealed=${healed.feedHealed}`
    );
    return {
      savedPhonebookNames: stats.savedPhonebookNames,
      ...healed,
    };
  } catch (err) {
    console.warn("[Phonebook Sync] Error:", err);
    return {
      savedPhonebookNames: getContactBookStats().savedPhonebookNames,
      chatsHealed: 0,
      dossiersHealed: 0,
      feedHealed: 0,
    };
  }
}

const GROUP_HYDRATION_INTERVAL_MS = 24 * 3600_000;
const GROUP_HYDRATION_REDIS_KEY = "ira:worker:groups:hydratedAt";

async function hydrateAllParticipatingGroups(sock: ReturnType<typeof makeWASocket>) {
  try {
    // Anti-Ban Shield: avoid firing heavy groupFetchAllParticipating() IQ query on every reconnect!
    const existingMeta = await getAllChatMeta(false);
    const cachedGroups = Object.values(existingMeta).filter((m) => m.isGroup);
    if (cachedGroups.length > 0 && isRedisConfigured()) {
      const lastHydratedRaw = await redisCommand<string>(["GET", GROUP_HYDRATION_REDIS_KEY]);
      const lastHydratedMs = lastHydratedRaw ? Number(lastHydratedRaw) : 0;
      if (lastHydratedMs > 0 && Date.now() - lastHydratedMs < GROUP_HYDRATION_INTERVAL_MS) {
        // Hydrate RAM groupMetaCache from Redis with ZERO WhatsApp IQ traffic!
        for (const g of cachedGroups) {
          groupMetaCache.set(g.chatId, {
            name: g.name,
            participants: g.participantNames || {},
            participantJids: g.participantJids || [],
            fetchedAt: lastHydratedMs,
          });
        }
        console.log(
          `📚 Loaded ${cachedGroups.length} cached WhatsApp groups from Redis (0 IQ calls).`
        );
        return;
      }
    }

    const groups = await sock.groupFetchAllParticipating();
    let count = 0;
    for (const [jid, meta] of Object.entries(groups)) {
      if (!jid || !meta?.subject) continue;
      const participants: Record<string, string> = {};
      const participantJids: string[] = [];
      for (const p of meta.participants || []) {
        registerContactRecord({
          id: p.id,
          lid: p.lid,
          jid: p.jid,
          name: p.name,
          notify: p.notify,
          verifiedName: p.verifiedName,
        });
        const norm = normalizeJid(p.id);
        participantJids.push(norm);
        const bare = getBareIdFromJid(norm);
        const known =
          resolveSavedDisplayName(norm) ||
          resolveSavedDisplayName(p.lid) ||
          resolveSavedDisplayName(p.jid);
        if (known) {
          participants[norm] = known;
          participants[bare] = known;
        }
      }
      groupMetaCache.set(jid, {
        name: meta.subject,
        participants,
        participantJids,
        fetchedAt: Date.now(),
      });
      await upsertChatMeta(
        jid,
        {
          name: meta.subject,
          isGroup: true,
          participantNames: participants,
          participantJids,
        },
        false
      );
      count++;
    }
    await flushDirtyChatHistories();
    await flushContactBook();
    if (isRedisConfigured()) {
      await redisCommand(["SET", GROUP_HYDRATION_REDIS_KEY, String(Date.now()), "EX", 48 * 3600]);
    }
    console.log(`📚 Hydrated ${count} WhatsApp groups into live context registry.`);
  } catch (err) {
    console.warn("[IraWorker] Group hydration skipped:", err);
  }
}

async function resolveGroupInfo(
  sock: ReturnType<typeof makeWASocket>,
  chatId: string
): Promise<{
  name: string;
  participants: Record<string, string>;
  participantJids: string[];
}> {
  const cached = groupMetaCache.get(chatId);
  if (cached && Date.now() - cached.fetchedAt < GROUP_META_TTL_MS) {
    return {
      name: cached.name,
      participants: cached.participants,
      participantJids: cached.participantJids,
    };
  }

  try {
    const meta = await sock.groupMetadata(chatId);
    const participants: Record<string, string> = {};
    const participantJids: string[] = [];
    for (const p of meta.participants || []) {
      registerContactRecord({
        id: p.id,
        lid: p.lid,
        jid: p.jid,
        name: p.name,
        notify: p.notify,
        verifiedName: p.verifiedName,
      });
      const norm = normalizeJid(p.id);
      participantJids.push(norm);
      const bare = getBareIdFromJid(norm);
      const known =
        resolveSavedDisplayName(norm) ||
        resolveSavedDisplayName(p.lid) ||
        resolveSavedDisplayName(p.jid);
      if (known) {
        participants[norm] = known;
        participants[bare] = known;
      }
    }
    const entry = {
      name: meta.subject || `Group (${chatId.slice(0, 8)})`,
      participants,
      participantJids,
      fetchedAt: Date.now(),
    };
    groupMetaCache.set(chatId, entry);
    await upsertChatMeta(
      chatId,
      {
        name: entry.name,
        isGroup: true,
        participantNames: participants,
        participantJids,
      },
      false
    );
    return { name: entry.name, participants, participantJids };
  } catch {
    return {
      name: cached?.name || `Group (${chatId.slice(0, 8)})`,
      participants: cached?.participants || {},
      participantJids: cached?.participantJids || [],
    };
  }
}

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

/**
 * Helper to download a WhatsApp audio or image media buffer safely (caps at 12MB)
 */
async function downloadMediaBufferSafe(
  msgObj: WAMessage,
  sock: ReturnType<typeof makeWASocket>
): Promise<Buffer | null> {
  try {
    const buf = (await downloadMediaMessage(
      msgObj,
      "buffer",
      {},
      {
        logger,
        reuploadRequest: sock.updateMediaMessage,
      }
    )) as Buffer;
    if (!buf || buf.length === 0 || buf.length > 12 * 1024 * 1024) return null;
    return buf;
  } catch (err) {
    console.warn("[IraMedia] Media download failed:", err);
    return null;
  }
}

async function startWhatsAppWorker() {
  if (isShuttingDown) return;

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
    setTimeout(() => {
      startWhatsAppWorker().catch(console.error);
    }, 5000);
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

  console.log("==========================================================");
  console.log(`🚀 Starting ${assistantName} 24/7 WhatsApp Assistant Worker (${instanceId})`);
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

  const { state, saveCreds, clearSession } = await useHybridAuthState();
  activeClearSession = clearSession;
  const { version } = await fetchLatestBaileysVersion();

  const isInitialPairing = !Boolean(state.creds.me?.id);
  const sock = makeWASocket({
    version,
    logger,
    auth: state,
    printQRInTerminal: false,
    browser: getAuthenticBrowserTuple(),
    // Anti-Ban Shield: only request full A-to-Z history during initial QR pairing, not routine reconnects!
    syncFullHistory: isInitialPairing,
    shouldSyncHistoryMessage: () => isInitialPairing,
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
    lastContactUpsertAt = Date.now();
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
    lastContactUpsertAt = Date.now();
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
      if (ch.name && !ch.id.endsWith("@g.us")) {
        registerContactRecord({ id: ch.id, name: ch.name });
      }
      if (ch.name) {
        void upsertChatMeta(ch.id, { name: ch.name, isGroup: ch.id.endsWith("@g.us") }, false);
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
        void upsertChatMeta(g.id, { name: g.subject, isGroup: true }, false);
      }
    }
  });

  sock.ev.on(
    "messaging-history.set",
    async ({ chats, contacts, messages: histMessages, isLatest, progress, syncType }) => {
      lastSocketEventAt = Date.now();
      const ownerName = getOwnerName();
      const ownerJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined;

      if (contacts && contacts.length > 0) {
        lastContactUpsertAt = Date.now();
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
          if (!isGroup && ch.name) {
            registerContactRecord({ id: cid, name: ch.name });
          }
          const resolvedName =
            ch.name ||
            (isGroup
              ? groupMetaCache.get(cid)?.name || `Group (${cid.slice(0, 8)})`
              : resolveSavedDisplayName(cid) || getBareIdFromJid(cid));
          await upsertChatMeta(cid, { name: resolvedName, isGroup }, false);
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

        const rawTs = Number(hm.messageTimestamp || 0);
        const tsIso = rawTs > 0 ? new Date(rawTs * 1000).toISOString() : new Date().toISOString();

        const chatName = isGroup
          ? groupMetaCache.get(chatId)?.name || `Group (${chatId.slice(0, 8)})`
          : resolveSavedDisplayName(chatId) ||
            resolveContactName(chatId, fromMe ? undefined : hm.pushName) ||
            getBareIdFromJid(chatId);

        batch.push({
          messageId: hm.key?.id || `hist_${rawTs}_${Math.random().toString(36).slice(2, 6)}`,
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
      }
    }
  );

  sock.ev.on("connection.update", async (update) => {
    lastSocketEventAt = Date.now();
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log("\n📱 Scan this QR Code from your WhatsApp (Linked Devices):\n");
      qrcodeTerminal.generate(qr, { small: true });

      try {
        const qrDataUrl = await QRCode.toDataURL(qr, { width: 300, margin: 2 });
        await updateWorkerStatus({
          state: "qr_ready",
          qrDataUrl,
          uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
          antiBan: getAntiBanMetrics(),
        });
      } catch {
        // ignore
      }
    }

    if (connection === "open") {
      reconnectAttempts = 0;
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
      activeSocket = null;
      const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output
        ?.statusCode;

      console.warn(`⚠️ WhatsApp closed (status=${statusCode}, attempt=${reconnectAttempts + 1})`);

      await updateWorkerStatus({
        state: "disconnected",
        qrDataUrl: null,
        uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
        reconnectCount: totalReconnects,
        totalMessagesRead,
        lastMessageReadAt,
        antiBan: getAntiBanMetrics(),
      });

      if (isShuttingDown || isRelinkingFullSync) return;

      if (statusCode === DisconnectReason.connectionReplaced) {
        console.warn("🛡️ Connection replaced (440). Pausing 60s...");
        setTimeout(() => {
          startWhatsAppWorker().catch(console.error);
        }, 60_000);
        return;
      }

      if (statusCode === DisconnectReason.loggedOut) {
        console.warn("Session logged out (401). Clearing auth state for fresh QR...");
        await clearSession();
        reconnectAttempts = 0;
      }

      const isQrWaitingTimeout =
        statusCode === DisconnectReason.timedOut && !Boolean(state.creds.me?.id);
      const delayMs = isQrWaitingTimeout ? 6000 : computeReconnectDelayMs(reconnectAttempts);
      if (!isQrWaitingTimeout) {
        reconnectAttempts++;
        totalReconnects++;
      }
      console.log(`🔄 Reconnecting in ${(delayMs / 1000).toFixed(1)}s...`);

      setTimeout(() => {
        startWhatsAppWorker().catch(console.error);
      }, delayMs);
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
        if (!markMessageProcessed(msgId)) continue;

        const details = extractMessageDetails(msg.message);
        const hasAnyContent = Boolean(
          details.text.trim() || details.mediaMarker || details.hasAudio || details.hasImage
        );
        if (!hasAnyContent) continue;
        if (details.text && isAssistantOwnOutput(details.text)) continue;

        const fromMe = Boolean(msg.key.fromMe);
        const isGroup = chatId.endsWith("@g.us");

        const msgTimestampMs =
          typeof msg.messageTimestamp === "number" ? msg.messageTimestamp * 1000 : Date.now();
        const msgTimestampIso = new Date(msgTimestampMs).toISOString();

        // Bug #3 Fix: Messages from `append` OR older than 90s are historical catch-up -> NEVER auto-reply!
        const isHistoricalCatchup = type !== "notify" || Date.now() - msgTimestampMs > 90_000;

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

        // 🎙️ Voice Note Transcription (Groq Whisper FREE!):
        // - If Tanish sends a live voice note -> transcribe so he can speak "Ira remind..." directly!
        // - If Tanish quotes someone's voice note & writes "ira" -> transcribe the quoted voice note!
        let voiceTranscript: string | undefined;
        let quotedVoiceTranscript: string | undefined;
        let imageBase64: string | undefined;
        let imageMimeType: string | undefined;

        if (!isHistoricalCatchup && fromMe && details.hasAudio) {
          const buf = await downloadMediaBufferSafe(msg, sock);
          if (buf) {
            const tr = await transcribeAudioWithGroqWhisper(buf, details.audioMimeType);
            if (tr) {
              voiceTranscript = tr;
              console.log(`🎙️ [Whisper Voice Command] "${tr.slice(0, 90)}"`);
            }
          }
        }

        if (
          !isHistoricalCatchup &&
          fromMe &&
          details.quotedHasAudio &&
          details.quotedMsg &&
          /\bira\b/i.test(details.text || "")
        ) {
          const syntheticQuoted = {
            key: {
              remoteJid: chatId,
              id: details.quotedStanzaId || `q_${msgId}`,
              participant: details.quotedSenderJid,
            },
            message: details.quotedMsg,
          } as WAMessage;
          const buf = await downloadMediaBufferSafe(syntheticQuoted, sock);
          if (buf) {
            const tr = await transcribeAudioWithGroqWhisper(
              buf,
              details.quotedMsg.audioMessage?.mimetype || "audio/ogg"
            );
            if (tr) {
              quotedVoiceTranscript = tr;
              console.log(`🎙️ [Whisper Quoted Voice] "${tr.slice(0, 90)}"`);
            }
          }
        }

        // 📸 Image / Screenshot Vision (when Tanish invokes Ira with an image or quoting an image!)
        const invokesIraText =
          /\bira\b/i.test(details.text || "") ||
          (!isGroup &&
            ((ownerJid && normalizeJid(chatId) === ownerJid) ||
              (ownerLid && normalizeJid(chatId) === ownerLid)));

        if (!isHistoricalCatchup && fromMe && invokesIraText) {
          if (details.hasImage) {
            const buf = await downloadMediaBufferSafe(msg, sock);
            if (buf) {
              imageBase64 = buf.toString("base64");
              imageMimeType = details.imageMimeType;
            }
          } else if (details.quotedHasImage && details.quotedMsg) {
            const syntheticQuoted = {
              key: {
                remoteJid: chatId,
                id: details.quotedStanzaId || `qi_${msgId}`,
                participant: details.quotedSenderJid,
              },
              message: details.quotedMsg,
            } as WAMessage;
            const buf = await downloadMediaBufferSafe(syntheticQuoted, sock);
            if (buf) {
              imageBase64 = buf.toString("base64");
              imageMimeType = details.quotedImageMime;
            }
          }
        }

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

        const quotedSenderName = details.quotedSenderJid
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
              void sock.fetchMessageHistory(50, msg.key, msg.messageTimestamp).catch((histErr) => {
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
          await sendSafeWhatsAppMessage({
            chatId,
            text: result.replyText,
            mentions: result.mentions,
            // Bug #9 Fix: Quote the triggering message in busy groups so replies stay anchored!
            quotedMsg: result.shouldQuoteOriginal ? msg : undefined,
            bypassPauseCheck:
              result.actionTaken === "pause_assistant" || result.actionTaken === "resume_assistant",
          });
        }
      } catch (err) {
        console.error("[IraWorker] Error processing message:", err);
      }
    }
  });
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

let lastWeeklyCompactAt = 0;

setInterval(async () => {
  if (isShuttingDown) return;
  try {
    if (activeSocket?.user) {
      const ownerJid = jidNormalizedUser(activeSocket.user.id);

      // ☀️ Daily Morning Brief check (8:30 AM IST)
      void checkAndSendMorningBrief(ownerJid);

      // 🧠 Weekly automatic Memory Hygiene Compactor
      if (Date.now() - lastWeeklyCompactAt > 7 * 24 * 3600_000) {
        lastWeeklyCompactAt = Date.now();
        void compactAndCleanMemories();
      }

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

      reconnectAttempts = 0;
      backfilledThisSession.clear();

      setTimeout(() => {
        isRelinkingFullSync = false;
        startWhatsAppWorker().catch((err) =>
          appLogger.error("IraWorker", "Relink restart failed", err)
        );
      }, 2000);

      return {
        message: "Session reset for Full A-to-Z History Sync! Fresh QR will appear in ~3s.",
      };
    } catch (err) {
      isRelinkingFullSync = false;
      throw err;
    }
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
  console.log(`\n🛑 Received ${signal}. Flushing buffers & releasing lock immediately...`);
  try {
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
  console.log(`🌐 Ira Worker HTTP Health & Bridge listening on 0.0.0.0:${port}`);
  startWhatsAppWorker().catch(console.error);
});
