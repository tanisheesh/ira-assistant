import { jidNormalizedUser, WAMessage, WAMessageStubType } from "@whiskeysockets/baileys";
import pino from "pino";
import { markMessageProcessed, wasMessageSentByIra } from "../lib/anti-ban";
import { logger as appLogger, sanitizeLogValue } from "../lib/logger";
import { getOwnerName, humanizeTextMentions, isAssistantOwnOutput } from "../lib/mentions";
import { editChatHistoryEntry } from "../lib/store";
import { OwnerIds } from "./live-context";
import { processLiveMessage } from "./live-message";
import { extractMessageDetails, isIgnoredChatJid } from "./message-extractor";
import { recordDecoded, recordDrop, recordStub, recordUpsertBatch } from "./receive-monitor";
import { SafeSendPayload } from "./send-dispatcher";
import { WorkerSocket, ws } from "./worker-state";

const DECRYPT_LOG_INTERVAL_MS = 10 * 60_000;
const decryptLogAt = new Map<string, number>();

/**
 * Undecryptable message (CIPHERTEXT stub). Baileys 7 owns recovery (retry receipts + automatic
 * session recreation), so we only count and log it — never delete Signal sessions here, which
 * used to destroy healthy state and make the socket permanently deaf after the next restart.
 */
function handleUndecryptable(msg: WAMessage, chatId: string) {
  const reason = String(msg.messageStubParameters?.[0] || "unknown");
  recordStub(ws.receive, reason);
  const sender = msg.key.participant || chatId;
  const now = Date.now();
  if (now - (decryptLogAt.get(sender) || 0) < DECRYPT_LOG_INTERVAL_MS) return;
  decryptLogAt.set(sender, now);
  if (decryptLogAt.size > 2000) decryptLogAt.clear();
  appLogger.warn("IraWorker", "Could not decrypt incoming message", {
    reason: sanitizeLogValue(reason, 60),
    sender: sanitizeLogValue(sender.split("@")[0].slice(-4), 8),
    isGroup: chatId.endsWith("@g.us"),
    fromMe: Boolean(msg.key.fromMe),
  });
}

function ownerIdsFor(sock: WorkerSocket): OwnerIds {
  return {
    ownerJid: sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined,
    ownerLid: sock.user?.lid ? jidNormalizedUser(sock.user.lid) : undefined,
    ownerName: getOwnerName(),
  };
}

/**
 * Gate one upserted message. Returns the extracted details when it should run the live
 * pipeline, else null. Every exit is counted so a "deaf" socket is visible in /health.
 */
async function gateMessage(msg: WAMessage) {
  const msgId = msg.key.id;
  const chatId = msg.key.remoteJid;
  if (!msgId || !chatId || isIgnoredChatJid(chatId)) {
    recordDrop(ws.receive, "ignored_chat");
    return null;
  }
  if (wasMessageSentByIra(msgId)) {
    recordDrop(ws.receive, "own_send_echo");
    return null;
  }
  // Check CIPHERTEXT & content BEFORE markMessageProcessed(msgId): an empty stub must not
  // blacklist the id, or the successfully-decrypted retry would be dropped as a duplicate.
  if (msg.messageStubType === WAMessageStubType.CIPHERTEXT) {
    handleUndecryptable(msg, chatId);
    return null;
  }
  const details = extractMessageDetails(msg.message);
  if (!(details.text.trim() || details.mediaMarker || details.hasAudio || details.hasImage)) {
    recordDrop(ws.receive, msg.messageStubType ? "protocol_stub" : "no_content");
    return null;
  }
  recordDecoded(ws.receive);
  if (!markMessageProcessed(msgId)) {
    recordDrop(ws.receive, "duplicate");
    return null;
  }
  if (details.text && isAssistantOwnOutput(details.text)) {
    recordDrop(ws.receive, "assistant_output");
    return null;
  }
  // WhatsApp edit: update the stored message text, never re-trigger the brain.
  if (details.editOfMessageId) {
    recordDrop(ws.receive, "edit");
    if (details.text.trim()) {
      await editChatHistoryEntry(
        chatId,
        details.editOfMessageId,
        humanizeTextMentions(details.text)
      );
    }
    return null;
  }
  return { msgId, chatId, details };
}

/** Continuous live reader: voice, vision, follow-up radar, focus mode and the Ira brain. */
export function registerLiveReader(
  sock: WorkerSocket,
  opts: { baileysLogger: pino.Logger; send: (payload: SafeSendPayload) => Promise<boolean> }
) {
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    ws.lastSocketEventAt = Date.now();
    recordUpsertBatch(ws.receive);
    if (type !== "notify" && type !== "append") {
      recordDrop(ws.receive, `upsert_${type}`);
      return;
    }
    const owner = ownerIdsFor(sock);
    for (const msg of messages) {
      try {
        const gated = await gateMessage(msg);
        if (!gated) continue;
        await processLiveMessage({
          sock,
          msg,
          ...gated,
          upsertType: type,
          owner,
          baileysLogger: opts.baileysLogger,
          send: opts.send,
        });
      } catch (err) {
        appLogger.error("IraWorker", "Error processing live message", err);
      }
    }
  });
}
