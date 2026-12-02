import makeWASocket, { downloadMediaMessage, WAMessage } from "@whiskeysockets/baileys";
import type { Logger } from "pino";
import { transcribeAudioWithGroqWhisper } from "../lib/ai-client";
import { logger as appLogger } from "../lib/logger";
import { getAssistantName, normalizeJid } from "../lib/mentions";
import { ExtractedMessageDetails } from "./message-extractor";

const MAX_MEDIA_BYTES = 12 * 1024 * 1024;

export async function downloadMediaBufferSafe(
  msgObj: WAMessage,
  sock: ReturnType<typeof makeWASocket>,
  baileysLogger: Logger
): Promise<Buffer | null> {
  try {
    const buf = (await downloadMediaMessage(
      msgObj,
      "buffer",
      {},
      {
        logger: baileysLogger,
        reuploadRequest: sock.updateMediaMessage,
      }
    )) as Buffer;
    if (!buf || buf.length === 0 || buf.length > MAX_MEDIA_BYTES) return null;
    return buf;
  } catch (err) {
    appLogger.warn("IraMedia", "Media download failed", { err: String(err) });
    return null;
  }
}

/**
 * Extracts voice transcripts (via free Groq Whisper) and image payloads (for Vision Q&A)
 * from owner messages and quoted media messages.
 */
export async function extractLiveMediaAttachments(params: {
  msg: WAMessage;
  msgId: string;
  chatId: string;
  isGroup: boolean;
  fromMe: boolean;
  isHistoricalCatchup: boolean;
  details: ExtractedMessageDetails;
  ownerJid?: string;
  ownerLid?: string;
  sock: ReturnType<typeof makeWASocket>;
  baileysLogger: Logger;
}): Promise<{
  voiceTranscript?: string;
  quotedVoiceTranscript?: string;
  imageBase64?: string;
  imageMimeType?: string;
  imageSource?: "own" | "quoted";
}> {
  const {
    msg,
    msgId,
    chatId,
    isGroup,
    fromMe,
    isHistoricalCatchup,
    details,
    ownerJid,
    ownerLid,
    sock,
    baileysLogger,
  } = params;

  if (isHistoricalCatchup || !fromMe) return {};

  let voiceTranscript: string | undefined;
  let quotedVoiceTranscript: string | undefined;
  let imageBase64: string | undefined;
  let imageMimeType: string | undefined;
  let imageSource: "own" | "quoted" | undefined;
  const escapedName = getAssistantName().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const wakeRx = new RegExp(`\\b${escapedName}\\b`, "i");

  if (details.hasAudio) {
    const buf = await downloadMediaBufferSafe(msg, sock, baileysLogger);
    if (buf) {
      const tr = await transcribeAudioWithGroqWhisper(buf, details.audioMimeType);
      if (tr) {
        voiceTranscript = tr;
        appLogger.info("IraWhisper", "Transcribed owner voice command", {
          preview: tr.slice(0, 80),
        });
      }
    }
  }

  const isSelfChat =
    !isGroup &&
    Boolean(
      (ownerJid && normalizeJid(chatId) === ownerJid) ||
      (ownerLid && normalizeJid(chatId) === ownerLid)
    );
  const invokesIraText = wakeRx.test(details.text || "") || isSelfChat;

  if (details.quotedHasAudio && details.quotedMsg && invokesIraText) {
    const syntheticQuoted = {
      key: {
        remoteJid: chatId,
        id: details.quotedStanzaId || `q_${msgId}`,
        participant: details.quotedSenderJid,
      },
      message: details.quotedMsg,
    } as WAMessage;
    const buf = await downloadMediaBufferSafe(syntheticQuoted, sock, baileysLogger);
    if (buf) {
      const tr = await transcribeAudioWithGroqWhisper(
        buf,
        details.quotedMsg.audioMessage?.mimetype || "audio/ogg"
      );
      if (tr) {
        quotedVoiceTranscript = tr;
        appLogger.info("IraWhisper", "Transcribed quoted voice note", { preview: tr.slice(0, 80) });
      }
    }
  }

  if (invokesIraText) {
    if (details.hasImage) {
      const buf = await downloadMediaBufferSafe(msg, sock, baileysLogger);
      if (buf) {
        imageBase64 = buf.toString("base64");
        imageMimeType = details.imageMimeType;
        imageSource = "own";
      }
    } else if (details.quotedHasImage && details.quotedMsg) {
      const syntheticQuoted = {
        key: {
          remoteJid: chatId,
          id: details.quotedStanzaId || `qi_${msgId}`,
          participant: details.quotedSenderJid,
        },
        message: details.quotedMsg,
      } as WAMessage;
      const buf = await downloadMediaBufferSafe(syntheticQuoted, sock, baileysLogger);
      if (buf) {
        imageBase64 = buf.toString("base64");
        imageMimeType = details.quotedImageMime;
        imageSource = "quoted";
      }
    }
  }

  return { voiceTranscript, quotedVoiceTranscript, imageBase64, imageMimeType, imageSource };
}
