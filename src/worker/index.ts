import "dotenv/config";
import http from "http";
import os from "os";
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  proto,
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
  setAntiBanPausedLocal,
  setWorkerLockOwnerLabel,
  sleep,
  wasMessageSentByIra,
} from "../lib/anti-ban";
import {
  HistoricalMessageRecord,
  ingestHistoricalBatch,
  maybeConnectNewMessagesToDossier,
} from "../lib/history-sync";
import { processIncomingMessage } from "../lib/ira-brain";
import { maybeLearnFromPassiveChat } from "../lib/memory";
import {
  getAssistantName,
  getBareIdFromJid,
  getOwnerName,
  isAssistantOwnOutput,
  normalizeJid,
} from "../lib/mentions";
import { useHybridAuthState } from "../lib/redis-auth";
import {
  processDueReminders,
  registerLocalWhatsAppSender,
} from "../lib/scheduler";
import {
  acquireWorkerLock,
  appendActivityLog,
  flushDirtyChatHistories,
  getAllChatMeta,
  getAssistantSettings,
  getChatMeta,
  getWorkerStatus,
  redisCommand,
  recordContinuousChatRead,
  releaseWorkerLock,
  renewWorkerLock,
  updateHistorySyncState,
  updateWorkerStatus,
  upsertChatMeta,
} from "../lib/store";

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
const backfilledThisSession = new Set<string>();

// 6-hour in-memory caches so we NEVER spam WhatsApp metadata APIs (Anti-Ban Layer 5)
const contactNameCache = new Map<string, string>();
const groupMetaCache = new Map<
  string,
  { name: string; participants: Record<string, string>; fetchedAt: number }
>();
const GROUP_META_TTL_MS = 6 * 3600_000;

function isIgnoredChatJid(chatId?: string | null): boolean {
  if (!chatId) return true;
  return (
    chatId === "status@broadcast" ||
    chatId.endsWith("@broadcast") ||
    chatId.endsWith("@newsletter")
  );
}

/**
 * Extracts text & contextInfo (mentions, quoted message) from any WhatsApp message type
 */
function extractMessageDetails(message?: proto.IMessage | null): {
  text: string;
  mentionedJids: string[];
  quotedText?: string;
  quotedSenderJid?: string;
} {
  if (!message) return { text: "", mentionedJids: [] };

  const unwrapped =
    message.ephemeralMessage?.message ||
    message.viewOnceMessage?.message ||
    message.viewOnceMessageV2?.message ||
    message.editedMessage?.message?.protocolMessage?.editedMessage ||
    message;

  const text =
    unwrapped.conversation ||
    unwrapped.extendedTextMessage?.text ||
    unwrapped.imageMessage?.caption ||
    unwrapped.videoMessage?.caption ||
    unwrapped.documentMessage?.caption ||
    "";

  const contextInfo =
    unwrapped.extendedTextMessage?.contextInfo ||
    unwrapped.imageMessage?.contextInfo ||
    unwrapped.videoMessage?.contextInfo ||
    unwrapped.documentMessage?.contextInfo;

  const mentionedJids = (contextInfo?.mentionedJid || []).filter(Boolean);

  const quotedMsg = contextInfo?.quotedMessage;
  const quotedText =
    quotedMsg?.conversation ||
    quotedMsg?.extendedTextMessage?.text ||
    quotedMsg?.imageMessage?.caption ||
    undefined;

  const quotedSenderJid = contextInfo?.participant || undefined;

  return {
    text,
    mentionedJids,
    quotedText,
    quotedSenderJid,
  };
}

function resolveContactName(
  jid?: string | null,
  pushName?: string | null
): string | undefined {
  if (pushName && pushName.trim()) {
    if (jid) {
      const norm = normalizeJid(jid);
      contactNameCache.set(norm, pushName.trim());
      contactNameCache.set(getBareIdFromJid(norm), pushName.trim());
    }
    return pushName.trim();
  }
  if (!jid) return undefined;
  const norm = normalizeJid(jid);
  return (
    contactNameCache.get(norm) || contactNameCache.get(getBareIdFromJid(norm))
  );
}

/**
 * Hydrates ALL participating WhatsApp groups ONCE on connect (1 standard WhatsApp Web call!)
 * so Ira immediately knows the real names of every group you're in!
 */
async function hydrateAllParticipatingGroups(
  sock: ReturnType<typeof makeWASocket>
) {
  try {
    const groups = await sock.groupFetchAllParticipating();
    let count = 0;
    for (const [jid, meta] of Object.entries(groups)) {
      if (!jid || !meta?.subject) continue;
      const participants: Record<string, string> = {};
      for (const p of meta.participants || []) {
        const norm = normalizeJid(p.id);
        const bare = getBareIdFromJid(norm);
        const known = contactNameCache.get(norm) || contactNameCache.get(bare);
        if (known) {
          participants[norm] = known;
          participants[bare] = known;
        }
      }
      groupMetaCache.set(jid, {
        name: meta.subject,
        participants,
        fetchedAt: Date.now(),
      });
      await upsertChatMeta(
        jid,
        {
          name: meta.subject,
          isGroup: true,
          participantNames: participants,
        },
        false
      );
      count++;
    }
    await flushDirtyChatHistories();
    console.log(`📚 Hydrated ${count} WhatsApp groups into live context registry.`);
  } catch (err) {
    console.warn("[IraWorker] Group hydration skipped:", err);
  }
}

/**
 * Cached Group Metadata lookup (max 1 query per 6 hours per group — Anti-Ban safe!)
 */
async function resolveGroupInfo(
  sock: ReturnType<typeof makeWASocket>,
  chatId: string
): Promise<{ name: string; participants: Record<string, string> }> {
  const cached = groupMetaCache.get(chatId);
  if (cached && Date.now() - cached.fetchedAt < GROUP_META_TTL_MS) {
    return { name: cached.name, participants: cached.participants };
  }

  try {
    const meta = await sock.groupMetadata(chatId);
    const participants: Record<string, string> = {};
    for (const p of meta.participants || []) {
      const norm = normalizeJid(p.id);
      const bare = getBareIdFromJid(norm);
      const known = contactNameCache.get(norm) || contactNameCache.get(bare);
      if (known) {
        participants[norm] = known;
        participants[bare] = known;
      }
    }
    const entry = {
      name: meta.subject || `Group (${chatId.slice(0, 8)})`,
      participants,
      fetchedAt: Date.now(),
    };
    groupMetaCache.set(chatId, entry);
    await upsertChatMeta(
      chatId,
      {
        name: entry.name,
        isGroup: true,
        participantNames: participants,
      },
      false
    );
    return { name: entry.name, participants };
  } catch {
    return {
      name: cached?.name || `Group (${chatId.slice(0, 8)})`,
      participants: cached?.participants || {},
    };
  }
}

/**
 * Anti-Ban Protected Outgoing WhatsApp Message Dispatcher
 */
async function sendSafeWhatsAppMessage(payload: {
  chatId: string;
  text: string;
  mentions?: string[];
  bypassPauseCheck?: boolean;
}): Promise<boolean> {
  if (!activeSocket) return false;

  const settings = await getAssistantSettings();
  setAntiBanPausedLocal(payload.bypassPauseCheck ? false : settings.paused);

  const slot = await checkAndReserveSendSlot(payload.chatId);
  if (!slot.allowed) {
    console.warn(
      `[AntiBan Shield] Blocked send to ${payload.chatId}: ${slot.reason}`
    );
    await appendActivityLog({
      type: "antiban",
      chatId: payload.chatId,
      output: `Blocked by Anti-Ban Shield: ${slot.reason}`,
    });
    return false;
  }

  try {
    await sleep(calculateReadingDelayMs());
    await activeSocket
      .sendPresenceUpdate("composing", payload.chatId)
      .catch(() => {});
    await sleep(calculateTypingDelayMs(payload.text));

    const sent = await activeSocket.sendMessage(payload.chatId, {
      text: payload.text,
      mentions:
        payload.mentions && payload.mentions.length > 0
          ? payload.mentions
          : undefined,
    });

    if (sent?.key?.id) {
      markMessageSentByIra(sent.key.id);
    }

    await activeSocket
      .sendPresenceUpdate("paused", payload.chatId)
      .catch(() => {});
    return true;
  } catch (err) {
    console.error("[IraWorker] Failed to send message:", err);
    return false;
  }
}

async function startWhatsAppWorker() {
  if (isShuttingDown) return;

  const lock = await acquireWorkerLock(instanceId, 90);
  setWorkerLockOwnerLabel(lock.currentOwner);

  if (!lock.acquired) {
    hasWorkerLock = false;
    console.warn(
      `🛡️ [Standby Mode] Another Ira worker (${lock.currentOwner}) owns the session. Retrying lock in 30s...`
    );
    await updateWorkerStatus({
      state: "standby",
      qrDataUrl: null,
      uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
      antiBan: getAntiBanMetrics(),
    });
    setTimeout(() => {
      startWhatsAppWorker().catch(console.error);
    }, 30_000);
    return;
  }

  hasWorkerLock = true;
  const assistantName = getAssistantName();

  // Restore lifetime counter from Redis so restarts never zero out stats
  const prevStatus = await getWorkerStatus();
  if (prevStatus.totalMessagesRead && prevStatus.totalMessagesRead > totalMessagesRead) {
    totalMessagesRead = prevStatus.totalMessagesRead;
  }
  if (prevStatus.lastMessageReadAt && !lastMessageReadAt) {
    lastMessageReadAt = prevStatus.lastMessageReadAt;
  }

  console.log("==========================================================");
  console.log(`🚀 Starting ${assistantName} 24/7 Continuous WhatsApp Worker (${instanceId})`);
  console.log("🔒 Access Mode: STRICT OWNER-ONLY (fromMe = true)");
  console.log("👁️ Continuous Reader + Passive Memory Learner: ACTIVE");
  console.log("🛡️ Anti-Ban Shield: 6-Layer Protection ACTIVE");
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

  // Match WhatsApp handshake subplatform strictly to how this session was paired:
  // NOTE: In Baileys QR sessions, `Boolean(state.creds.me?.id)` indicates an already-paired session!
  // - Fresh QR link (`!isAlreadyPaired`) OR already flagged as Desktop full-sync -> Desktop + syncFullHistory: true
  // - Legacy existing Web-paired session -> Web + syncFullHistory: false (avoids HTTP 428 subplatform mismatch until user clicks "Sync All Past Chats")
  const isAlreadyPaired = Boolean(state.creds.me?.id);
  const storedFullSyncFlag = await redisCommand<string>([
    "GET",
    "ira:wa_auth:v2:desktop_full_sync",
  ]);
  const useDesktopFullSync = !isAlreadyPaired || storedFullSyncFlag === "1";

  if (!isAlreadyPaired) {
    await redisCommand(["SET", "ira:wa_auth:v2:desktop_full_sync", "1"]);
  }

  const sock = makeWASocket({
    version,
    logger,
    auth: state,
    printQRInTerminal: false,
    browser: getAuthenticBrowserTuple(useDesktopFullSync),
    syncFullHistory: useDesktopFullSync,
    shouldSyncHistoryMessage: () => true,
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
    for (const c of contacts) {
      const name = c.name || c.notify || c.verifiedName;
      if (c.id && name) {
        const norm = normalizeJid(c.id);
        contactNameCache.set(norm, name);
        contactNameCache.set(getBareIdFromJid(norm), name);
      }
    }
  });

  sock.ev.on("contacts.update", (updates) => {
    for (const c of updates) {
      const name = c.name || c.notify || c.verifiedName;
      if (c.id && name) {
        const norm = normalizeJid(c.id);
        contactNameCache.set(norm, name);
        contactNameCache.set(getBareIdFromJid(norm), name);
      }
    }
  });

  sock.ev.on("groups.upsert", (groups) => {
    for (const g of groups) {
      if (g.id && g.subject) {
        groupMetaCache.set(g.id, {
          name: g.subject,
          participants: {},
          fetchedAt: Date.now(),
        });
        void upsertChatMeta(g.id, { name: g.subject, isGroup: true }, false);
      }
    }
  });

  // FULL A-TO-Z HISTORICAL SYNC HANDLER (Multi-chunk streaming: INITIAL, RECENT, FULL, ON_DEMAND)
  sock.ev.on(
    "messaging-history.set",
    async ({ chats, contacts, messages: histMessages, isLatest, progress, syncType }) => {
      lastSocketEventAt = Date.now();
      const ownerName = getOwnerName();
      const ownerJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined;

      // 1. Index ALL synced contacts (real display names!)
      if (contacts && contacts.length > 0) {
        for (const c of contacts) {
          const name = c.name || c.notify || c.verifiedName;
          if (c.id && name) {
            const norm = normalizeJid(c.id);
            contactNameCache.set(norm, name);
            contactNameCache.set(getBareIdFromJid(norm), name);
          }
        }
      }

      // 2. Register ALL synced chats (groups + DMs!)
      if (chats && chats.length > 0) {
        for (const ch of chats) {
          const cid = ch.id;
          if (!cid || isIgnoredChatJid(cid)) continue;
          const isGroup = cid.endsWith("@g.us");
          const resolvedName =
            ch.name ||
            (isGroup
              ? groupMetaCache.get(cid)?.name || `Group (${cid.slice(0, 8)})`
              : resolveContactName(cid) || getBareIdFromJid(cid));
          await upsertChatMeta(cid, { name: resolvedName, isGroup }, false);
        }
      }

      if (!histMessages || histMessages.length === 0) {
        await flushDirtyChatHistories();
        return;
      }

      // 3. Process EVERY historical message in this chunk (NO artificial 250 cap!)
      const batch: HistoricalMessageRecord[] = [];
      for (const hm of histMessages) {
        const chatId = hm.key?.remoteJid;
        if (!chatId || isIgnoredChatJid(chatId)) continue;
        const { text } = extractMessageDetails(hm.message);
        if (!text || !text.trim() || isAssistantOwnOutput(text)) continue;

        const fromMe = Boolean(hm.key?.fromMe);
        const isGroup = chatId.endsWith("@g.us");
        const senderJid = fromMe
          ? ownerJid || "me"
          : hm.key?.participant || chatId;
        const senderName = fromMe
          ? ownerName
          : resolveContactName(senderJid, hm.pushName) ||
            getBareIdFromJid(senderJid);

        const rawTs = Number(hm.messageTimestamp || 0);
        const tsIso =
          rawTs > 0
            ? new Date(rawTs * 1000).toISOString()
            : new Date().toISOString();

        const chatName = isGroup
          ? groupMetaCache.get(chatId)?.name || `Group (${chatId.slice(0, 8)})`
          : resolveContactName(chatId, fromMe ? undefined : hm.pushName) ||
            (ownerJid && normalizeJid(chatId) === ownerJid
              ? `${ownerName} (Self-Chat)`
              : getBareIdFromJid(chatId));

        batch.push({
          messageId:
            hm.key?.id || `hist_${rawTs}_${Math.random().toString(36).slice(2, 6)}`,
          chatId,
          chatName,
          isGroup,
          senderName,
          senderJid,
          fromMe,
          text,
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
          `📚 [A-to-Z History Chunk] type=${syncType ?? "?"} progress=${progress ?? "?"}% -> ingested ${stats.messagesIngested} msgs across ${stats.chatsTouched} chats (${stats.styleSamplesAdded} style samples)`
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
      const ownerName = sock.user?.name || getOwnerName();

      console.log(
        `\n✅ ${assistantName} connected to WhatsApp as: ${ownerName} (${ownerJid})`
      );

      // Hydrate all participating groups immediately (1 lightweight request)
      await hydrateAllParticipatingGroups(sock);
      const allMeta = await getAllChatMeta();

      await updateWorkerStatus({
        state: "connected",
        qrDataUrl: null,
        pairingCode: null,
        ownerJid,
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
      const statusCode = (
        lastDisconnect?.error as { output?: { statusCode?: number } }
      )?.output?.statusCode;

      console.warn(
        `⚠️ WhatsApp connection closed (status=${statusCode}, attempt=${reconnectAttempts + 1})`
      );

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
        console.warn(
          "🛡️ [AntiBan] Connection replaced (440) by another session. Pausing 60s..."
        );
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
      const delayMs = isQrWaitingTimeout
        ? 6000
        : computeReconnectDelayMs(reconnectAttempts);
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

  // CONTINUOUS READER: Listens to EVERY incoming & outgoing WhatsApp Group & DM!
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    lastSocketEventAt = Date.now();
    if (type !== "notify" && type !== "append") return;

    const ownerJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined;
    const ownerName = getOwnerName();

    for (const msg of messages) {
      try {
        const msgId = msg.key.id;
        const chatId = msg.key.remoteJid;
        if (!msgId || isIgnoredChatJid(chatId) || !chatId) continue;

        if (wasMessageSentByIra(msgId)) continue;
        if (!markMessageProcessed(msgId)) continue;

        const { text, mentionedJids, quotedText, quotedSenderJid } =
          extractMessageDetails(msg.message);

        if (!text || !text.trim()) continue;
        if (isAssistantOwnOutput(text)) continue;

        const fromMe = Boolean(msg.key.fromMe);
        const isGroup = chatId.endsWith("@g.us");
        const senderJid = fromMe
          ? ownerJid || "me"
          : msg.key.participant || chatId;

        const senderName = fromMe
          ? ownerName
          : resolveContactName(senderJid, msg.pushName) ||
            getBareIdFromJid(senderJid);

        // Resolve real Group Name or Contact Name (from 6h cache — zero API spam!)
        let chatName = isGroup
          ? groupMetaCache.get(chatId)?.name || `Group (${chatId.slice(0, 8)})`
          : resolveContactName(chatId, fromMe ? undefined : msg.pushName) ||
            (ownerJid && normalizeJid(chatId) === ownerJid
              ? `${ownerName} (Self-Chat)`
              : getBareIdFromJid(chatId));
        const mentionNames: Record<string, string> = {};

        if (isGroup) {
          const cached = groupMetaCache.get(chatId);
          if (cached) {
            chatName = cached.name;
            Object.assign(mentionNames, cached.participants);
          } else {
            // Fetch unknown group name once and cache for 6 hours
            const gInfo = await resolveGroupInfo(sock, chatId);
            chatName = gInfo.name;
            Object.assign(mentionNames, gInfo.participants);
          }
        }

        for (const mJid of mentionedJids) {
          const norm = normalizeJid(mJid);
          const resolved = resolveContactName(norm);
          if (resolved) {
            mentionNames[norm] = resolved;
            mentionNames[getBareIdFromJid(norm)] = resolved;
          }
        }

        const msgTimestampMs =
          typeof msg.messageTimestamp === "number"
            ? msg.messageTimestamp * 1000
            : Date.now();
        const msgTimestampIso = new Date(msgTimestampMs).toISOString();

        // 1. CONTINUOUSLY LOG EVERY CHAT READ into live feed & chat registry!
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
          text,
          timestampISO: msgTimestampIso,
        });

        const quotedSenderName = quotedSenderJid
          ? resolveContactName(quotedSenderJid)
          : undefined;

        // 2. Run Ira Brain (saves chat history, captures Tanish style samples, executes "Ira ..." commands)
        const result = await processIncomingMessage(
          {
            messageId: msgId,
            chatId,
            chatName,
            isGroup,
            senderJid,
            senderName,
            fromMe,
            text,
            timestamp: msgTimestampMs,
            mentionedJids,
            mentionNames,
            quotedText,
            quotedSenderJid,
            quotedSenderName,
            ownerJid,
          },
          { mode: "whatsapp-socket" }
        );

        // 3. CONTINUOUS PASSIVE MEMORY LEARNER + ROLLING OLD-TO-NEW DOSSIER CONNECTOR!
        if (!result.triggered) {
          void maybeLearnFromPassiveChat({
            chatId,
            chatName,
            latestText: text,
            fromMe,
          });
        }
        void maybeConnectNewMessagesToDossier({
          chatId,
          chatName,
          isGroup,
        });

        // 4. AUTOMATIC GENTLE ON-DEMAND HISTORY BACKFILL (pulls older 50 msgs from phone once per chat, max 1 req/12s)
        if (
          !backfilledThisSession.has(chatId) &&
          Date.now() - lastOnDemandBackfillAt > 12_000 &&
          typeof msg.messageTimestamp === "number"
        ) {
          const existingMeta = await getChatMeta(chatId);
          if (!existingMeta?.backfillRequested && !existingMeta?.historyDigestedAt) {
            backfilledThisSession.add(chatId);
            lastOnDemandBackfillAt = Date.now();
            void upsertChatMeta(chatId, { backfillRequested: true }, false);
            sock
              .fetchMessageHistory(50, msg.key, msg.messageTimestamp)
              .then(() => {
                console.log(
                  `📥 [On-Demand Backfill] Requested older 50 messages for "${chatName}"`
                );
              })
              .catch(() => {
                // Phone may be offline or chat has no older history — ignore cleanly
              });
          } else {
            backfilledThisSession.add(chatId);
          }
        }

        if (result.triggered && result.replyText) {
          console.log(
            `⚡ [${assistantName} Reply in ${result.latencyMs}ms] -> "${chatName}" (${result.actionTaken})`
          );
          await sendSafeWhatsAppMessage({
            chatId,
            text: result.replyText,
            mentions: result.mentions,
            bypassPauseCheck:
              result.actionTaken === "pause_assistant" ||
              result.actionTaken === "resume_assistant",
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
// 2. 12s Continuous RAM-to-Redis Flush (Live Dashboard stays real-time!)
// 3. 30s Lock Renewal + Heartbeat + Live Reader Telemetry Sync
// 4. 60s Socket Watchdog
// ==========================================================

setInterval(async () => {
  if (!hasWorkerLock || isShuttingDown) return;
  try {
    const fired = await processDueReminders();
    for (const r of fired) {
      console.log(
        `⏰ [Reminder Fired] -> ${r.targetChatName || r.chatName}: ${r.taskDescription}`
      );
    }
  } catch (err) {
    console.error("[IraWorker] Reminder ticker error:", err);
  }
}, 5000);

setInterval(async () => {
  if (isShuttingDown) return;
  try {
    const flushed = await flushDirtyChatHistories();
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

setInterval(async () => {
  if (isShuttingDown) return;
  try {
    const settings = await getAssistantSettings(true);
    setAntiBanPausedLocal(settings.paused);

    if (hasWorkerLock) {
      const renewed = await renewWorkerLock(instanceId, 90);
      if (!renewed) {
        console.warn("🛡️ Lost distributed worker lock! Closing socket gracefully.");
        hasWorkerLock = false;
        activeSocket?.end(new Error("Lock lost"));
        activeSocket = null;
        return;
      }
    }

    if (activeSocket?.user) {
      const allMeta = await getAllChatMeta();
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
  } catch {
    // ignore
  }
}, 30_000);

setInterval(async () => {
  if (isShuttingDown) return;
  try {
    if (activeSocket?.user && Date.now() - lastSocketEventAt > 15 * 60_000) {
      try {
        await activeSocket.sendPresenceUpdate("unavailable");
        lastSocketEventAt = Date.now();
      } catch {
        console.warn("🩺 [Watchdog] Socket unresponsive — triggering clean reconnect.");
        activeSocket?.end(new Error("Watchdog timeout"));
      }
    }
  } catch {
    // ignore
  }
}, 60_000);

// ==========================================================
// HTTP SERVER FOR KEEP-ALIVE (/health) & VERCEL BRIDGE (/send)
// ==========================================================

const port = Number(process.env.PORT || 4000);
const bridgeSecret =
  process.env.BRIDGE_SECRET || "ira-super-secret-key-change-me";

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.url === "/health" || req.url === "/") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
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
      })
    );
    return;
  }

  if (req.url === "/relink-full-sync" && req.method === "POST") {
    const authHeader = req.headers.authorization || "";
    const bridgeHeader = req.headers["x-bridge-secret"] || "";
    if (
      authHeader !== `Bearer ${bridgeSecret}` &&
      bridgeHeader !== bridgeSecret
    ) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }

    try {
      isRelinkingFullSync = true;
      await updateHistorySyncState({
        phase: "awaiting_qr",
        waSyncProgress: 0,
        totalMessagesReceived: 0,
        chatsQueuedForDigest: 0,
        chatsDigested: 0,
        memoriesExtracted: 0,
        styleSamplesLearned: 0,
        currentChatBeingRead: "Scan the fresh QR code to stream A-to-Z history from your phone",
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
        startWhatsAppWorker().catch(console.error);
      }, 2000);

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          message:
            "Session reset for Full A-to-Z History Sync! Fresh QR will appear in ~3 seconds.",
        })
      );
    } catch (err) {
      isRelinkingFullSync = false;
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: String(err) }));
    }
    return;
  }

  if (req.url === "/send" && req.method === "POST") {
    const authHeader = req.headers.authorization || "";
    const bridgeHeader = req.headers["x-bridge-secret"] || "";
    if (
      authHeader !== `Bearer ${bridgeSecret}` &&
      bridgeHeader !== bridgeSecret
    ) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }

    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", async () => {
      try {
        const payload = JSON.parse(body) as {
          chatId: string;
          text: string;
          mentions?: string[];
        };
        if (!activeSocket) {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "WhatsApp socket not connected" }));
          return;
        }
        const ok = await sendSafeWhatsAppMessage(payload);
        res.writeHead(ok ? 200 : 429, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok }));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: String(err) }));
      }
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found" }));
});

process.on("unhandledRejection", (reason) => {
  console.error("[IraWorker] Unhandled Promise Rejection (caught safely):", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[IraWorker] Uncaught Exception (caught safely):", err);
});

async function gracefulShutdown(signal: string) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n🛑 Received ${signal}. Flushing chat buffers & releasing lock...`);
  try {
    await flushDirtyChatHistories();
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
