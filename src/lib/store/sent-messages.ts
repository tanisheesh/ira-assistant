import { isSafeRecordKey, redisExec } from "./redis-core";

/**
 * Per-chat Redis hash of the protobuf content of messages Ira sent (field = WhatsApp message id,
 * value = `<savedAtMs>|<base64 proto>`), used by Baileys `getMessage` to answer retry receipts.
 * Lives in the store so every Zero-Trace purge path (WhatsApp events AND dashboard wipes) removes it.
 */
const SENT_MESSAGES_PREFIX = "ira:wa_sent:v2:";

export function sentMessagesKey(chatId: string): string {
  return `${SENT_MESSAGES_PREFIX}${chatId}`;
}

/** Zero-Trace: drops every stored sent message for these chat ids (all aliases). */
export async function purgeSentMessagesForChats(chatIds: string[]): Promise<void> {
  const keys = Array.from(new Set(chatIds.filter(isSafeRecordKey))).map(sentMessagesKey);
  if (keys.length > 0) await redisExec(["DEL", ...keys]);
}

/** Zero-Trace: drops specific deleted / revoked messages across the chat's aliases. */
export async function deleteSentMessages(chatIds: string[], messageIds: string[]): Promise<void> {
  const ids = Array.from(new Set(messageIds.filter(Boolean)));
  if (ids.length === 0) return;
  for (const chatId of new Set(chatIds.filter(isSafeRecordKey))) {
    await redisExec(["HDEL", sentMessagesKey(chatId), ...ids]);
  }
}
