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

export function extractMessageDetails(message?: proto.IMessage | null): ExtractedMessageDetails {
  if (!message) {
    return {
      text: "",
      hasAudio: false,
      hasImage: false,
      mentionedJids: [],
      quotedHasAudio: false,
      quotedHasImage: false,
    };
  }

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

  const quotedMsg = contextInfo?.quotedMessage || null;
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
