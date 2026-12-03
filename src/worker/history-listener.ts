import { jidNormalizedUser } from "@whiskeysockets/baileys";
import { flushContactBook, registerContactRecord, resolveSavedDisplayName } from "../lib/contacts";
import { HistoricalMessageRecord, ingestHistoricalBatch } from "../lib/history-sync";
import { logger as appLogger } from "../lib/logger";
import {
  getBareIdFromJid,
  getOwnerName,
  humanizeTextMentions,
  isAssistantOwnOutput,
} from "../lib/mentions";
import { flushDirtyChatHistories } from "../lib/store";
import { linkLidPnMappings, registerBaileysContact } from "./contact-listeners";
import { groupMetaCache, markContactUpsertReceived, resolveContactName } from "./group-sync";
import {
  extractMessageDetails,
  isIgnoredChatJid,
  parseBaileysTimestampMs,
} from "./message-extractor";
import { WorkerSocket, ws } from "./worker-state";

/** A-to-Z history sync (`messaging-history.set`): contacts, LID mappings and message backlog. */
export function registerHistoryListener(sock: WorkerSocket) {
  sock.ev.on("messaging-history.set", async (payload) => {
    const { chats, contacts, messages: histMessages, isLatest, progress, syncType } = payload;
    ws.lastSocketEventAt = Date.now();
    const ownerName = getOwnerName();
    const ownerJid = sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined;

    linkLidPnMappings(payload.lidPnMappings);
    if (contacts && contacts.length > 0) {
      markContactUpsertReceived();
      for (const c of contacts) registerBaileysContact(c);
    }
    for (const ch of chats || []) {
      const cid = ch.id;
      if (!cid || isIgnoredChatJid(cid)) continue;
      // Contact names only — chats with messages are registered by ingestHistoricalBatch.
      if (!cid.endsWith("@g.us") && ch.name) registerContactRecord({ id: cid, name: ch.name });
    }
    await flushContactBook();

    // Routine connections only take contacts + LID mappings from passive history pushes.
    if (!histMessages || histMessages.length === 0 || !ws.historyIngestAllowed) {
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
          ? hm.key?.participant || hm.key?.participantAlt || "unknown"
          : chatId;
      const senderName = fromMe
        ? ownerName
        : resolveContactName(senderJid, hm.pushName) ||
          (senderJid !== "unknown" ? getBareIdFromJid(senderJid) : "Member");

      const tsMs = parseBaileysTimestampMs(hm.messageTimestamp);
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
        timestampISO: new Date(tsMs).toISOString(),
        quotedMessageId: details.quotedStanzaId,
        quotedPreview:
          (details.quotedText || details.quotedMediaMarker || "").slice(0, 120) || undefined,
      });
    }

    if (batch.length === 0) return;
    ws.totalMessagesRead += batch.length;
    ws.statusMetricsDirty = true;
    const stats = await ingestHistoricalBatch({
      messages: batch,
      waSyncProgress: typeof progress === "number" ? progress : undefined,
      isLatest,
      source: "whatsapp_sync",
    });
    appLogger.info("IraHistory", "History batch ingested", {
      type: syncType ?? "?",
      progress: progress ?? "?",
      messages: stats.messagesIngested,
      chats: stats.chatsTouched,
    });
    if (isLatest) ws.pendingPostPairingHistorySync = false;
  });
}
