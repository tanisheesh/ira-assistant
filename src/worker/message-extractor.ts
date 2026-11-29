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
  /** Marker for a quoted message without text ("[sent a sticker]", "[shared a location]"…). */
  quotedMediaMarker?: string;
  quotedSenderJid?: string;
  quotedMsg?: proto.IMessage | null;
  quotedHasAudio: boolean;
  quotedHasImage: boolean;
  quotedImageMime?: string;
  quotedStanzaId?: string;
  /** Set when this message is an EDIT of an earlier message (id of the edited message). */
  editOfMessageId?: string;
}

const MESSAGE_EDIT_TYPE = 14;

/** Message kinds that can carry `contextInfo` (quote + mentions), in priority order. */
const CONTEXT_INFO_SOURCES = [
  "extendedTextMessage",
  "imageMessage",
  "videoMessage",
  "documentMessage",
  "audioMessage",
  "stickerMessage",
  "pollCreationMessage",
  "pollCreationMessageV2",
  "pollCreationMessageV3",
  "locationMessage",
  "liveLocationMessage",
  "contactMessage",
  "contactsArrayMessage",
  "buttonsResponseMessage",
  "listResponseMessage",
  "templateButtonReplyMessage",
] as const;

type ContextCarrier = { contextInfo?: proto.IContextInfo | null } | null | undefined;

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

/** Id of the message being edited, for both edit encodings WhatsApp uses. */
export function getEditedMessageId(message?: proto.IMessage | null): string | undefined {
  if (!message) return undefined;
  const wrapped = message.editedMessage?.message?.protocolMessage;
  const direct = message.protocolMessage;
  for (const pm of [wrapped, direct]) {
    if (pm && pm.type === MESSAGE_EDIT_TYPE && pm.key?.id) return pm.key.id;
  }
  return undefined;
}

/**
 * Recursively unwraps nested WhatsApp protobuf containers (`deviceSentMessage`,
 * `ephemeralMessage`, `viewOnceMessage*`, `documentWithCaptionMessage`, edits)
 * so messages sent from WhatsApp Web / Desktop / Disappearing chats never drop silently!
 */
export function unwrapMessageContent(
  message?: proto.IMessage | null
): proto.IMessage | null | undefined {
  let current = message;
  for (let depth = 0; depth < 6 && current; depth++) {
    const directEdit =
      current.protocolMessage?.type === MESSAGE_EDIT_TYPE
        ? current.protocolMessage.editedMessage
        : undefined;
    const next =
      current.deviceSentMessage?.message ||
      current.ephemeralMessage?.message ||
      current.viewOnceMessage?.message ||
      current.viewOnceMessageV2?.message ||
      current.viewOnceMessageV2Extension?.message ||
      current.documentWithCaptionMessage?.message ||
      current.editedMessage?.message?.protocolMessage?.editedMessage ||
      directEdit ||
      current.associatedChildMessage?.message;
    if (!next) break;
    current = next;
  }
  return current;
}

/** Human-readable placeholder for a message that has no text of its own. */
export function describeMediaMarker(m?: proto.IMessage | null): string | undefined {
  if (!m) return undefined;
  if (m.audioMessage) return "[sent a voice note]";
  if (m.imageMessage) return "[sent a photo]";
  if (m.videoMessage) return "[sent a video]";
  if (m.documentMessage) return `[sent file: ${m.documentMessage.fileName || "document"}]`;
  if (m.stickerMessage) return "[sent a sticker]";
  const poll = m.pollCreationMessage || m.pollCreationMessageV2 || m.pollCreationMessageV3;
  if (poll) return `[created poll: ${poll.name || "poll"}]`;
  if (m.locationMessage || m.liveLocationMessage) {
    const loc = m.locationMessage;
    return `[shared a location${loc?.name ? `: ${loc.name}` : loc?.address ? `: ${loc.address}` : ""}]`;
  }
  if (m.contactMessage) return `[shared contact: ${m.contactMessage.displayName || "contact"}]`;
  if (m.contactsArrayMessage) return "[shared contacts]";
  return undefined;
}

function textOf(m?: proto.IMessage | null): string | undefined {
  if (!m) return undefined;
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedDisplayText ||
    m.listResponseMessage?.title ||
    m.templateButtonReplyMessage?.selectedDisplayText ||
    undefined
  );
}

function findContextInfo(m: proto.IMessage): proto.IContextInfo | undefined {
  const record = m as unknown as Record<string, ContextCarrier>;
  for (const key of CONTEXT_INFO_SOURCES) {
    const info = record[key]?.contextInfo;
    if (info) return info;
  }
  return undefined;
}

export function extractMessageDetails(message?: proto.IMessage | null): ExtractedMessageDetails {
  const editOfMessageId = getEditedMessageId(message);
  const unwrapped = unwrapMessageContent(message);
  if (!unwrapped) {
    return {
      text: "",
      hasAudio: false,
      hasImage: false,
      mentionedJids: [],
      quotedHasAudio: false,
      quotedHasImage: false,
      editOfMessageId,
    };
  }

  const text = textOf(unwrapped) || "";
  const contextInfo = findContextInfo(unwrapped);
  const quotedMsg = unwrapMessageContent(contextInfo?.quotedMessage) || null;
  const quotedText = textOf(quotedMsg);

  return {
    text,
    mediaMarker: text ? undefined : describeMediaMarker(unwrapped),
    hasAudio: Boolean(unwrapped.audioMessage),
    audioMimeType: unwrapped.audioMessage?.mimetype || "audio/ogg",
    hasImage: Boolean(unwrapped.imageMessage),
    imageMimeType: unwrapped.imageMessage?.mimetype || "image/jpeg",
    mentionedJids: (contextInfo?.mentionedJid || []).filter(Boolean),
    quotedText,
    quotedMediaMarker: quotedMsg && !quotedText ? describeMediaMarker(quotedMsg) : undefined,
    quotedSenderJid: contextInfo?.participant || undefined,
    quotedMsg,
    quotedHasAudio: Boolean(quotedMsg?.audioMessage),
    quotedHasImage: Boolean(quotedMsg?.imageMessage),
    quotedImageMime: quotedMsg?.imageMessage?.mimetype || "image/jpeg",
    quotedStanzaId: contextInfo?.stanzaId || undefined,
    editOfMessageId,
  };
}
