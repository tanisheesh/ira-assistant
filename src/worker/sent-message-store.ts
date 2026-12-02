import { proto, WAMessageKey } from "@whiskeysockets/baileys";
import { logger } from "../lib/logger";
import { isRedisConfigured, redisCommand } from "../lib/store";

const PREFIX = "ira:wa_sent:v1:";
const TTL_SECONDS = 24 * 3600;
const MAX_RAM_ENTRIES = 500;

const ram = new Map<string, proto.IMessage>();

function remember(id: string, message: proto.IMessage) {
  ram.delete(id);
  ram.set(id, message);
  while (ram.size > MAX_RAM_ENTRIES) {
    const oldest = ram.keys().next().value;
    if (oldest === undefined) break;
    ram.delete(oldest);
  }
}

/**
 * Stores the protobuf content of messages Ira sends so Baileys' `getMessage` can re-encrypt
 * and resend them when a recipient device sends a retry receipt (otherwise those retries fail
 * and the recipient never sees Ira's message). RAM LRU + 24h Redis copy across restarts.
 */
export async function rememberSentMessage(
  id: string | null | undefined,
  message: proto.IMessage | null | undefined
): Promise<void> {
  if (!id || !message) return;
  remember(id, message);
  if (!isRedisConfigured()) return;
  const encoded = Buffer.from(proto.Message.encode(message).finish()).toString("base64");
  const ok = await redisCommand(["SET", `${PREFIX}${id}`, encoded, "EX", TTL_SECONDS]);
  if (ok === null) logger.warn("SentMessageStore", "Could not persist sent message for retries");
}

/** Baileys `getMessage` implementation. */
export async function getSentMessage(key: WAMessageKey): Promise<proto.IMessage | undefined> {
  const id = key.id;
  if (!id) return undefined;
  const cached = ram.get(id);
  if (cached) return cached;
  if (!isRedisConfigured()) return undefined;
  const raw = await redisCommand<string>(["GET", `${PREFIX}${id}`]);
  if (!raw) return undefined;
  const message = proto.Message.decode(Buffer.from(raw, "base64"));
  remember(id, message);
  return message;
}

export function resetSentMessageStoreForTest() {
  ram.clear();
}
