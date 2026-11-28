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
import { processIncomingMessage } from "../lib/ira-brain";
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
  appendChatHistory,
  flushDirtyChatHistories,
  getAssistantSettings,
  releaseWorkerLock,
  renewWorkerLock,
  updateWorkerStatus,
  upsertChatMeta,
} from "../lib/store";

const logger = pino({ level: "silent" });
const workerStartTime = Date.now();
const instanceId = `${os.hostname()}-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;

let activeSocket: ReturnType<typeof makeWASocket> | null = null;
let reconnectAttempts = 0;
let totalReconnects = 0;
let hasWorkerLock = false;
let isShuttingDown = false;
let lastSocketEventAt = Date.now();

// 6-hour in-memory caches so we NEVER spam WhatsApp metadata APIs (Anti-Ban Layer 5)
const contactNameCache = new Map<string, string>();
const groupMetaCache = new Map<
  string,
  { name: string; participants: Record<string, string>; fetchedAt: number }
>();
const GROUP_META_TTL_MS = 6 * 3600_000;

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

function resolveContactName(jid?: string | null, pushName?: string | null): string | undefined {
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
  return contactNameCache.get(norm) || contactNameCache.get(getBareIdFromJid(norm));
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
    void upsertChatMeta(chatId, {
      name: entry.name,
      isGroup: true,
      participantNames: participants,
    });
    return { name: entry.name, participants };
  } catch {
    return {
      name: cached?.name || `Group (${chatId.slice(0, 8)})`,
      participants: cached?.participants || {},
    };
  }
}

/**
 * Anti-Ban Protected Outgoing WhatsApp Message Dispatcher:
 * - Enforces Kill Switch, sliding rate limits (6/min, 40/hr), and per-chat 3s cooldown
 * - Simulates human reading delay + proportional typing presence (`composing` -> `paused`)
 * - Registers sent message ID for triple infinite-loop protection
 */
async function sendSafeWhatsAppMessage(payload: {
  chatId: string;
  text: string;
  mentions?: string[];
  bypassPauseCheck?: boolean;
}): Promise<boolean> {
  if (!activeSocket) return false;

  // Sync latest Kill Switch state
  const settings = await getAssistantSettings();
  setAntiBanPausedLocal(payload.bypassPauseCheck ? false : settings.paused);

  const slot = await checkAndReserveSendSlot(payload.chatId);
  if (!slot.allowed) {
    console.warn(`[AntiBan Shield] Blocked send to ${payload.chatId}: ${slot.reason}`);
    await appendActivityLog({
      type: "antiban",
      chatId: payload.chatId,
      output: `Blocked by Anti-Ban Shield: ${slot.reason}`,
    });
    return false;
  }

  try {
    // Layer 2: Human reading pause + realistic typing indicator
    await sleep(calculateReadingDelayMs());
    await activeSocket.sendPresenceUpdate("composing", payload.chatId).catch(() => {});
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

    await activeSocket.sendPresenceUpdate("paused", payload.chatId).catch(() => {});
    return true;
  } catch (err) {
    console.error("[IraWorker] Failed to send message:", err);
    return false;
  }
}

async function startWhatsAppWorker() {
  if (isShuttingDown) return;

  // Anti-Ban Layer 4: Distributed Single-Instance Lock (prevents dual-server session conflict!)
  const lock = await acquireWorkerLock(instanceId, 90);
  setWorkerLockOwnerLabel(lock.currentOwner);

  if (!lock.acquired) {
    hasWorkerLock = false;
    console.warn(
      `🛡️ [Standby Mode] Another Ira worker (${lock.currentOwner}) already owns the WhatsApp session. Retrying lock in 30s...`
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

  console.log("==========================================================");
  console.log(`🚀 Starting ${assistantName} WhatsApp Assistant Worker (${instanceId})`);
  console.log("🔒 Access Mode: STRICT OWNER-ONLY (fromMe = true)");
  console.log("🛡️ Anti-Ban Shield: 6-Layer Protection ACTIVE");
  console.log("==========================================================");

  await updateWorkerStatus({
    state: "connecting",
    qrDataUrl: null,
    uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
    reconnectCount: totalReconnects,
    antiBan: getAntiBanMetrics(),
  });

  const { state, saveCreds, clearSession } = await useHybridAuthState();
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    logger,
    auth: state,
    printQRInTerminal: false,
    // Anti-Ban Layer 1: Authentic standard desktop Chrome browser fingerprint
    browser: getAuthenticBrowserTuple(),
    syncFullHistory: false,
    markOnlineOnConnect: false, // Never disturb owner's real Online/Last-Seen status
    generateHighQualityLinkPreview: false,
  });

  activeSocket = sock;
  lastSocketEventAt = Date.now();

  registerLocalWhatsAppSender(async ({ chatId, text, mentions }) => {
    return sendSafeWhatsAppMessage({ chatId, text, mentions });
  });

  sock.ev.on("creds.update", saveCreds);

  // Cache real contact names silently as WhatsApp syncs them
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

  // Cache real group titles silently
  sock.ev.on("groups.upsert", (groups) => {
    for (const g of groups) {
      if (g.id && g.subject) {
        groupMetaCache.set(g.id, {
          name: g.subject,
          participants: {},
          fetchedAt: Date.now(),
        });
        void upsertChatMeta(g.id, { name: g.subject, isGroup: true });
      }
    }
  });

  // Initial recent chat history catch-up (gives Ira instant context on connect!)
  sock.ev.on("messaging-history.set", async ({ messages: histMessages, contacts }) => {
    if (contacts) {
      for (const c of contacts) {
        const name = c.name || c.notify;
        if (c.id && name) {
          const norm = normalizeJid(c.id);
          contactNameCache.set(norm, name);
          contactNameCache.set(getBareIdFromJid(norm), name);
        }
      }
    }
    if (!histMessages || histMessages.length === 0) return;

    const ownerName = getOwnerName();
    // Ingest recent messages into RAM buffer (sorted oldest -> newest)
    const sorted = [...histMessages]
      .sort((a, b) => Number(a.messageTimestamp || 0) - Number(b.messageTimestamp || 0))
      .slice(-200);

    for (const hm of sorted) {
      const chatId = hm.key?.remoteJid;
      if (!chatId || chatId === "status@broadcast") continue;
      const { text } = extractMessageDetails(hm.message);
      if (!text || !text.trim() || isAssistantOwnOutput(text)) continue;

      const fromMe = Boolean(hm.key?.fromMe);
      const senderJid = fromMe
        ? sock.user?.id
          ? jidNormalizedUser(sock.user.id)
          : "me"
        : hm.key?.participant || chatId;
      const senderName = fromMe
        ? ownerName
        : resolveContactName(senderJid, hm.pushName) || getBareIdFromJid(senderJid);

      await appendChatHistory(
        chatId,
        {
          senderName,
          senderJid,
          text,
          timestamp:
            typeof hm.messageTimestamp === "number"
              ? new Date(hm.messageTimestamp * 1000).toISOString()
              : new Date().toISOString(),
          fromMe,
        },
        false
      );
    }
  });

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

      console.log(`\n✅ ${assistantName} connected to WhatsApp as: ${ownerName} (${ownerJid})`);
      console.log(
        `✨ Try typing in any Group or DM: "${assistantName} remind @someone at 2PM to drop the task list"\n`
      );

      await updateWorkerStatus({
        state: "connected",
        qrDataUrl: null,
        pairingCode: null,
        ownerJid,
        ownerName,
        uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
        reconnectCount: totalReconnects,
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
        antiBan: getAntiBanMetrics(),
      });

      if (isShuttingDown) return;

      // Anti-Ban Layer 4: If session was replaced by another instance (440), DO NOT fight!
      if (statusCode === DisconnectReason.connectionReplaced) {
        console.warn(
          "🛡️ [AntiBan] Connection replaced (440) by another session. Pausing for 60s instead of ping-ponging!"
        );
        setTimeout(() => {
          startWhatsAppWorker().catch(console.error);
        }, 60_000);
        return;
      }

      if (statusCode === DisconnectReason.loggedOut) {
        console.warn("Session logged out (401). Clearing auth state for fresh QR scan...");
        await clearSession();
        reconnectAttempts = 0;
      }

      // If QR simply timed out waiting to be scanned (408 & not yet registered), refresh QR promptly in 6s
      const isQrWaitingTimeout =
        statusCode === DisconnectReason.timedOut && !state.creds.registered;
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

  // Listen to ALL WhatsApp groups, DMs & Self-Chat
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    lastSocketEventAt = Date.now();
    if (type !== "notify" && type !== "append") return;

    const ownerJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined;
    const ownerName = getOwnerName();

    for (const msg of messages) {
      try {
        const msgId = msg.key.id;
        const chatId = msg.key.remoteJid;
        if (!chatId || !msgId || chatId === "status@broadcast") continue;

        // Anti-Ban Layer 4: Triple Loop Protection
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

        // Build contact name map for mentions (zero extra API calls unless 6h cache expired!)
        let chatName = isGroup
          ? `Group (${chatId.slice(0, 8)})`
          : resolveContactName(chatId, fromMe ? undefined : msg.pushName) || "Direct Chat";
        const mentionNames: Record<string, string> = {};

        if (isGroup && fromMe) {
          // Only resolve group metadata when owner sends a message (minimal WhatsApp API traffic!)
          const gInfo = await resolveGroupInfo(sock, chatId);
          chatName = gInfo.name;
          Object.assign(mentionNames, gInfo.participants);
        } else if (isGroup) {
          const cached = groupMetaCache.get(chatId);
          if (cached) {
            chatName = cached.name;
            Object.assign(mentionNames, cached.participants);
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

        const quotedSenderName = quotedSenderJid
          ? resolveContactName(quotedSenderJid)
          : undefined;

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
            timestamp:
              typeof msg.messageTimestamp === "number"
                ? msg.messageTimestamp * 1000
                : Date.now(),
            mentionedJids,
            mentionNames,
            quotedText,
            quotedSenderJid,
            quotedSenderName,
            ownerJid,
          },
          { mode: "whatsapp-socket" }
        );

        if (result.triggered && result.replyText) {
          console.log(
            `⚡ [${assistantName} Reply in ${result.latencyMs}ms] -> "${chatName}" (${result.actionTaken})`
          );
          await sendSafeWhatsAppMessage({
            chatId,
            text: result.replyText,
            mentions: result.mentions,
            // Allow sending the confirmation message for "Ira pause" / "Ira resume"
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
// 2. 30s Lock Renewal + Heartbeat + Anti-Ban Metrics Sync
// 3. 60s Lazy RAM-to-Redis Chat Buffer Flush + Zombie Watchdog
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
      await updateWorkerStatus({
        state: "connected",
        paused: settings.paused,
        uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
        reconnectCount: totalReconnects,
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
    const flushed = await flushDirtyChatHistories();
    if (flushed > 0) {
      console.log(`💾 [RAM Buffer] Flushed ${flushed} active chat contexts to persistent store.`);
    }

    // Watchdog: If socket claims to be open but has had zero activity for 15+ mins, send a gentle presence check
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
        uptimeSeconds: Math.floor((Date.now() - workerStartTime) / 1000),
        reconnectCount: totalReconnects,
        antiBan: getAntiBanMetrics(),
        timestamp: new Date().toISOString(),
      })
    );
    return;
  }

  if (req.url === "/send" && req.method === "POST") {
    const authHeader = req.headers.authorization || "";
    if (authHeader !== `Bearer ${bridgeSecret}`) {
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

// Zero-Downtime Process Resilience + Graceful Shutdown
process.on("unhandledRejection", (reason) => {
  console.error("[IraWorker] Unhandled Promise Rejection (caught safely):", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[IraWorker] Uncaught Exception (caught safely):", err);
});

async function gracefulShutdown(signal: string) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n🛑 Received ${signal}. Flushing chat buffers & releasing worker lock...`);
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
