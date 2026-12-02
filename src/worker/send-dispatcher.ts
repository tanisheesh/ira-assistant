import makeWASocket, { WAMessage } from "@whiskeysockets/baileys";
import {
  calculateReadingDelayMs,
  calculateTypingDelayMs,
  checkAndReserveSendSlot,
  markMessageSentByIra,
  runWithChatSendLock,
  setAntiBanPausedLocal,
  sleep,
} from "../lib/anti-ban";
import { logger, sanitizeLogValue } from "../lib/logger";
import {
  appendActivityLog,
  getAssistantSettings,
  rekeyChatHistoryEntry,
  removeChatHistoryEntries,
} from "../lib/store";
import { rememberSentMessage } from "./sent-message-store";

export interface SafeSendPayload {
  chatId: string;
  text: string;
  mentions?: string[];
  quotedMsg?: WAMessage;
  bypassPauseCheck?: boolean;
  /** Local history id of the stored Ira reply; re-keyed to `sent.key.id` (or removed if unsent). */
  historyId?: string;
}

type Socket = ReturnType<typeof makeWASocket>;

async function settleHistoryEntry(chatId: string, historyId: string | undefined, sentId?: string) {
  if (!historyId) return;
  try {
    if (sentId) await rekeyChatHistoryEntry(chatId, historyId, sentId);
    else await removeChatHistoryEntries(chatId, [historyId], false);
  } catch (err) {
    logger.warn("IraWorker", "Failed to settle reply history entry", {
      chatId: sanitizeLogValue(chatId, 60),
      err: sanitizeLogValue(err, 120),
    });
  }
}

/**
 * Anti-Ban protected dispatcher: per-chat mutex → velocity caps → reading pause →
 * typing indicator → send. Ira's stored reply is re-keyed to the real WhatsApp id so
 * Zero-Trace deletes and swipe-quotes resolve the exact entry; unsent replies are removed.
 */
export function createSafeSender(getSocket: () => Socket | null) {
  return async function sendSafeWhatsAppMessage(payload: SafeSendPayload): Promise<boolean> {
    return runWithChatSendLock(payload.chatId, async () => {
      const sock = getSocket();
      if (!sock) {
        await settleHistoryEntry(payload.chatId, payload.historyId);
        return false;
      }

      const settings = await getAssistantSettings();
      setAntiBanPausedLocal(payload.bypassPauseCheck ? false : settings.paused);

      const slot = await checkAndReserveSendSlot(payload.chatId);
      if (!slot.allowed) {
        logger.warn("AntiBan", "Blocked outgoing send", {
          chatId: sanitizeLogValue(payload.chatId, 80),
          reason: slot.reason || "rate_limit",
        });
        await appendActivityLog({
          type: "antiban",
          chatId: payload.chatId,
          output: `Blocked by Anti-Ban Shield: ${slot.reason}`,
        });
        await settleHistoryEntry(payload.chatId, payload.historyId);
        return false;
      }

      try {
        await sleep(calculateReadingDelayMs());
        await sock.sendPresenceUpdate("composing", payload.chatId).catch((err: unknown) => {
          logger.warn("IraWorker", "Presence composing update failed", {
            err: sanitizeLogValue(err, 80),
          });
        });
        await sleep(calculateTypingDelayMs(payload.text));

        const sent = await sock.sendMessage(
          payload.chatId,
          {
            text: payload.text,
            mentions:
              payload.mentions && payload.mentions.length > 0 ? payload.mentions : undefined,
          },
          payload.quotedMsg ? { quoted: payload.quotedMsg } : undefined
        );

        const sentId = sent?.key?.id || undefined;
        if (sentId) markMessageSentByIra(sentId);
        // Keep the proto so retry receipts from recipient devices can be re-encrypted & resent.
        await rememberSentMessage(payload.chatId, sentId, sent?.message);
        await settleHistoryEntry(payload.chatId, payload.historyId, sentId);

        await sock.sendPresenceUpdate("paused", payload.chatId).catch((err: unknown) => {
          logger.warn("IraWorker", "Presence paused update failed", {
            err: sanitizeLogValue(err, 80),
          });
        });
        return true;
      } catch (err) {
        logger.error("IraWorker", "Failed to send WhatsApp message", err);
        await settleHistoryEntry(payload.chatId, payload.historyId);
        return false;
      }
    });
  };
}
