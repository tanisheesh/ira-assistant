import { WAMessageStubType } from "@whiskeysockets/baileys";
import { getLinkedChatJids } from "../lib/contacts";
import { logger as appLogger, sanitizeLogValue } from "../lib/logger";
import { normalizeJid } from "../lib/mentions";
import { deleteMessagesFromChatStore, purgeFullChatTrace } from "../lib/store";
import { isIgnoredChatJid } from "./message-extractor";
import { WorkerSocket } from "./worker-state";

function aliasesFor(chatId: string): string[] {
  const aliases = getLinkedChatJids(chatId);
  return aliases.length > 0 ? aliases : [chatId];
}

async function removeMessagesByChat(byChat: Map<string, string[]>, label: string) {
  for (const [cid, msgIds] of byChat.entries()) {
    const res = await deleteMessagesFromChatStore({ chatIds: aliasesFor(cid), messageIds: msgIds });
    if (res.historyRemoved > 0 || res.feedRemoved > 0) {
      appLogger.info("ZeroTraceSync", label, {
        chatId: sanitizeLogValue(cid, 50),
        count: msgIds.length,
        ...res,
      });
    }
  }
}

function addToChat(byChat: Map<string, string[]>, chatId: string, ids: string[]) {
  const normChat = normalizeJid(chatId);
  const list = byChat.get(normChat) || [];
  list.push(...ids);
  byChat.set(normChat, list);
}

/**
 * Zero-Trace privacy sync: WhatsApp deletes/clears/revokes purge Ira's RAM + Redis trace
 * across every linked `@lid` / `@s.whatsapp.net` alias.
 */
export function registerZeroTraceListeners(sock: WorkerSocket) {
  // 1. "Delete chat" → full wipe.
  sock.ev.on("chats.delete", async (deletedChatIds) => {
    for (const rawId of deletedChatIds) {
      if (!rawId || isIgnoredChatJid(rawId)) continue;
      try {
        const res = await purgeFullChatTrace(aliasesFor(rawId), "delete");
        appLogger.info("ZeroTraceSync", "Purged deleted WhatsApp chat", {
          chatId: sanitizeLogValue(rawId, 50),
          ...res,
        });
      } catch (err) {
        appLogger.warn("ZeroTraceSync", "chats.delete purge failed", { err: String(err) });
      }
    }
  });

  // 2. "Delete for me" on single messages, or bulk clear (`all: true`).
  sock.ev.on("messages.delete", async (payload) => {
    try {
      if ("all" in payload && payload.all && payload.jid) {
        const res = await purgeFullChatTrace(aliasesFor(payload.jid), "clear");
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
          addToChat(byChat, k.remoteJid, [k.id]);
        }
        await removeMessagesByChat(byChat, "Removed deleted message(s)");
      }
    } catch (err) {
      appLogger.warn("ZeroTraceSync", "messages.delete handler failed", { err: String(err) });
    }
  });

  // 3. "Delete for everyone" (`ProtocolMessage.Type.REVOKE`).
  sock.ev.on("messages.update", async (updates) => {
    try {
      const byChat = new Map<string, string[]>();
      for (const item of updates) {
        const isRevoke =
          item.update?.messageStubType === WAMessageStubType.REVOKE ||
          item.update?.message === null;
        const rawChat = item.key?.remoteJid;
        if (!isRevoke || !rawChat || isIgnoredChatJid(rawChat)) continue;
        const ids = [item.key?.id, item.update?.key?.id].filter((x): x is string => Boolean(x));
        if (ids.length > 0) addToChat(byChat, rawChat, ids);
      }
      await removeMessagesByChat(byChat, "Removed revoked message(s)");
    } catch (err) {
      appLogger.warn("ZeroTraceSync", "messages.update revoke handler failed", {
        err: String(err),
      });
    }
  });
}
