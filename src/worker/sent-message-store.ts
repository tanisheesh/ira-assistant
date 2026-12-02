import { proto, WAMessageKey } from "@whiskeysockets/baileys";
import { getLinkedChatJids } from "../lib/contacts";
import { logger } from "../lib/logger";
import { normalizeJid } from "../lib/mentions";
import { redisExec, sentMessagesKey } from "../lib/store";

const TTL_SECONDS = 24 * 3600;
const MAX_AGE_MS = TTL_SECONDS * 1000;
const MAX_ENTRIES_PER_CHAT = 300;

/**
 * Stores the protobuf content of messages Ira sends so Baileys' `getMessage` can re-encrypt and
 * resend them when a recipient device sends a retry receipt (otherwise the recipient never sees
 * Ira's message). Redis only (24h) — no RAM copy, so Zero-Trace purges leave nothing behind.
 */
export async function rememberSentMessage(
  chatId: string,
  id: string | null | undefined,
  message: proto.IMessage | null | undefined
): Promise<void> {
  if (!id || !message) return;
  const key = sentMessagesKey(normalizeJid(chatId));
  const encoded = Buffer.from(proto.Message.encode(message).finish()).toString("base64");
  try {
    await redisExec(["HSET", key, id, `${Date.now()}|${encoded}`]);
    await redisExec(["EXPIRE", key, TTL_SECONDS]);
    const size = await redisExec<number>(["HLEN", key]);
    if (typeof size === "number" && size > MAX_ENTRIES_PER_CHAT) await pruneOldest(key);
  } catch (err) {
    logger.warn("SentMessageStore", "Could not persist sent message for retries", {
      err: String(err).slice(0, 120),
    });
  }
}

async function pruneOldest(key: string) {
  const flat = (await redisExec<string[]>(["HGETALL", key])) || [];
  const entries: { id: string; at: number }[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    entries.push({ id: flat[i], at: Number(flat[i + 1].split("|", 1)[0]) || 0 });
  }
  entries.sort((a, b) => a.at - b.at);
  const drop = entries.slice(0, entries.length - MAX_ENTRIES_PER_CHAT).map((e) => e.id);
  if (drop.length > 0) await redisExec(["HDEL", key, ...drop]);
}

/** Baileys `getMessage`: looks the id up under the chat and all of its LID / PN aliases. */
export async function getSentMessage(key: WAMessageKey): Promise<proto.IMessage | undefined> {
  if (!key.id || !key.remoteJid) return undefined;
  const norm = normalizeJid(key.remoteJid);
  const candidates = new Set([norm, ...getLinkedChatJids(norm)]);
  if (key.remoteJidAlt) candidates.add(normalizeJid(key.remoteJidAlt));
  try {
    for (const chatId of candidates) {
      const raw = await redisExec<string>(["HGET", sentMessagesKey(chatId), key.id]);
      if (!raw) continue;
      const sep = raw.indexOf("|");
      if (Date.now() - Number(raw.slice(0, sep)) > MAX_AGE_MS) return undefined;
      return proto.Message.decode(Buffer.from(raw.slice(sep + 1), "base64"));
    }
  } catch (err) {
    logger.warn("SentMessageStore", "Sent message lookup failed", {
      err: String(err).slice(0, 120),
    });
  }
  return undefined;
}
