import { proto } from "@whiskeysockets/baileys";

export interface ExtractedMessageDetails {
  text: string;
  mediaMarker?: string;
  hasAudio: boolean;
  audioMimeType?: string;
  hasImage: boolean;
  imageMimeType?: string;
  mentionedJids: string[];
  quotedText?: string;
  quotedSenderJid?: string;
  quotedMsg?: proto.IMessage | null;
  quotedHasAudio: boolean;
  quotedHasImage: boolean;
  quotedImageMime?: string;
  quotedStanzaId?: string;
}

export function isIgnoredChatJid(chatId?: string | null): boolean {
  if (!chatId) return true;
  return (
    chatId === "status@broadcast" || chatId.endsWith("@broadcast") || chatId.endsWith("@newsletter")
  );
}

/**
 * Safely parses Baileys `messageTimestamp` (handles number, bigint, or protobuf Long objects).
 */
export function parseBaileysTimestampMs(rawTs: unknown, nowMs = Date.now()): number {
  let num = NaN;
  if (typeof rawTs === "number") {
    num = rawTs;
  } else if (typeof rawTs === "bigint") {
    num = Number(rawTs);
  } else if (rawTs && typeof rawTs === "object") {
    const maybeLong = rawTs as { toNumber?: () => number; low?: number };
    if (typeof maybeLong.toNumber === "function") {
      num = maybeLong.toNumber();
    } else if (typeof maybeLong.low === "number") {
      num = maybeLong.low >>> 0;
    } else {
      num = Number(String(rawTs));
    }
  } else if (typeof rawTs === "string" && rawTs.trim()) {
    num = Number(rawTs);
  }

  if (!Number.isFinite(num) || num <= 0) return nowMs;
  return num < 1e12 ? num * 1000 : num;
}

/**
 * Distinguishes offline/reconnect catch-up messages from real-time live messages.
 *
 * Critical Multi-Device rule: Baileys frequently emits live `fromMe` messages sent from
 * the owner's primary phone/desktop with `type: "append"` (especially after reconnects).
 * Treating fresh post-connect `fromMe` appends (<60s old) as live prevents silent drops
 * while still blocking all offline catch-up history replays!
 */
export function isHistoricalCatchupMessage(params: {
  upsertType: string;
  fromMe: boolean;
  msgTimestampMs: number;
  connectedAtMs: number;
  nowMs?: number;
}): boolean {
  const nowMs = params.nowMs ?? Date.now();
  const ageMs = nowMs - params.msgTimestampMs;

  if (ageMs > 90_000) return true;
  if (params.upsertType === "notify") return false;
  if (params.upsertType === "append") {
    const isFreshLiveOwnerMessage =
      params.fromMe &&
      params.connectedAtMs > 0 &&
      params.msgTimestampMs >= params.connectedAtMs - 5_000 &&
      ageMs <= 60_000;
    return !isFreshLiveOwnerMessage;
  }
  return true;
}

/**
 * Recursively unwraps nested WhatsApp protobuf containers (`deviceSentMessage`,
 * `ephemeralMessage`, `viewOnceMessage*`, `documentWithCaptionMessage`, `editedMessage`)
 * so messages sent from WhatsApp Web / Desktop / Disappearing chats never drop silently!
 */
export function unwrapMessageContent(
  message?: proto.IMessage | null
): proto.IMessage | null | undefined {
  let current = message;
  for (let depth = 0; depth < 6 && current; depth++) {
    const next =
      current.deviceSentMessage?.message ||
      current.ephemeralMessage?.message ||
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message ||
      current.documentWithCaptionMessage?.message ||
      current.editedMessage?.message?.protocolMessage?.editedMessage ||
      current.associatedChildMessage?.message;
    if (!next) break;
    current = next;
  }
  return current;
}

export function extractMessageDetails(message?: proto.IMessage | null): ExtractedMessageDetails {
  const unwrapped = unwrapMessageContent(message);
  if (!unwrapped) {
    return {
      text: "",
      hasAudio: false,
      hasImage: false,
      mentionedJids: [],
      quotedHasAudio: false,
      quotedHasImage: false,
    };
  }

  const text =
    unwrapped.conversation ||
    unwrapped.extendedTextMessage?.text ||
    unwrapped.imageMessage?.caption ||
    unwrapped.videoMessage?.caption ||
    unwrapped.documentMessage?.caption ||
    "";

  const hasAudio = Boolean(unwrapped.audioMessage);
  const audioMimeType = unwrapped.audioMessage?.mimetype || "audio/ogg";
  const hasImage = Boolean(unwrapped.imageMessage);
  const imageMimeType = unwrapped.imageMessage?.mimetype || "image/jpeg";

  let mediaMarker: string | undefined;
  if (!text) {
    if (hasAudio) mediaMarker = "[sent a voice note]";
    else if (hasImage) mediaMarker = "[sent a photo]";
    else if (unwrapped.videoMessage) mediaMarker = "[sent a video]";
    else if (unwrapped.documentMessage) {
      mediaMarker = `[sent file: ${unwrapped.documentMessage.fileName || "document"}]`;
    } else if (unwrapped.stickerMessage) mediaMarker = "[sent a sticker]";
    else if (unwrapped.pollCreationMessage) {
      mediaMarker = `[created poll: ${unwrapped.pollCreationMessage.name || "poll"}]`;
    }
  }

  const contextInfo =
    unwrapped.extendedTextMessage?.contextInfo ||
    unwrapped.imageMessage?.contextInfo ||
    unwrapped.videoMessage?.contextInfo ||
    unwrapped.documentMessage?.contextInfo ||
    unwrapped.audioMessage?.contextInfo;

  const mentionedJids = (contextInfo?.mentionedJid || []).filter(Boolean);

  const quotedMsg = unwrapMessageContent(contextInfo?.quotedMessage) || null;
  const quotedText =
    quotedMsg?.conversation ||
    quotedMsg?.extendedTextMessage?.text ||
    quotedMsg?.imageMessage?.caption ||
    quotedMsg?.videoMessage?.caption ||
    quotedMsg?.documentMessage?.caption ||
    undefined;

  const quotedSenderJid = contextInfo?.participant || undefined;
  const quotedHasAudio = Boolean(quotedMsg?.audioMessage);
  const quotedHasImage = Boolean(quotedMsg?.imageMessage);
  const quotedImageMime = quotedMsg?.imageMessage?.mimetype || "image/jpeg";
  const quotedStanzaId = contextInfo?.stanzaId || undefined;

  return {
    text,
    mediaMarker,
    hasAudio,
    audioMimeType,
    hasImage,
    imageMimeType,
    mentionedJids,
    quotedText,
    quotedSenderJid,
    quotedMsg,
    quotedHasAudio,
    quotedHasImage,
    quotedImageMime,
    quotedStanzaId,
  };
}
