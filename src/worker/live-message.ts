import { MessageUpsertType, WAMessage } from "@whiskeysockets/baileys";
import { processIncomingMessage } from "../lib/ira-brain";
import { logger as appLogger, sanitizeLogValue } from "../lib/logger";
import { getAssistantName, humanizeTextMentions } from "../lib/mentions";
import { cancelFollowUpIfReplied } from "../lib/scheduler";
import { recordContinuousChatRead } from "../lib/store";
import { captureFocusPing } from "./focus-capture";
import { resolveContactName } from "./group-sync";
import { isOwnerJid, linkKeyAlternates, OwnerIds, resolveLiveMessageContext } from "./live-context";
import { maybeBackfillChatHistory, runPassiveLearning } from "./live-followups";
import { extractLiveMediaAttachments } from "./media-handler";
import {
  extractMessageDetails,
  isHistoricalCatchupMessage,
  parseBaileysTimestampMs,
} from "./message-extractor";
import { buildReplyAnchorQuote } from "./reply-anchor";
import { SafeSendPayload } from "./send-dispatcher";
import { WorkerSocket, ws } from "./worker-state";

type MessageDetails = ReturnType<typeof extractMessageDetails>;

export interface LiveMessageInput {
  sock: WorkerSocket;
  msg: WAMessage;
  msgId: string;
  chatId: string;
  details: MessageDetails;
  upsertType: MessageUpsertType;
  owner: OwnerIds;
  baileysLogger: Parameters<typeof extractLiveMediaAttachments>[0]["baileysLogger"];
  send: (payload: SafeSendPayload) => Promise<boolean>;
}

/** Full live pipeline for one decoded message: context → media → store → brain → reply. */
export async function processLiveMessage(input: LiveMessageInput) {
  const { sock, msg, msgId, chatId, details, owner, send } = input;
  const fromMe = Boolean(msg.key.fromMe);
  const isGroup = chatId.endsWith("@g.us");
  const msgTimestampMs = parseBaileysTimestampMs(msg.messageTimestamp);
  const msgTimestampIso = new Date(msgTimestampMs).toISOString();
  // Distinguish offline catch-up from fresh live `fromMe` phone/desktop appends.
  const isHistoricalCatchup = isHistoricalCatchupMessage({
    upsertType: input.upsertType,
    fromMe,
    msgTimestampMs,
    connectedAtMs: ws.connectedAtMs,
  });

  linkKeyAlternates(msg);
  const ctx = await resolveLiveMessageContext({
    sock,
    msg,
    chatId,
    isGroup,
    fromMe,
    mentionedJids: details.mentionedJids,
    owner,
  });
  const { senderJid, senderName, chatName, mentionNames } = ctx;

  if (!fromMe && !isHistoricalCatchup) {
    // Follow-Up Radar: someone else replied → cancel any pending wait-for-reply reminder.
    void cancelFollowUpIfReplied(chatId, senderJid, senderName);
    await captureFocusPing({
      chatId,
      chatName,
      isGroup,
      senderName,
      text: details.text || details.mediaMarker || "(media)",
      mentionedJids: details.mentionedJids,
      timestampIso: msgTimestampIso,
      owner,
      send,
    });
  }

  const media = await extractLiveMediaAttachments({
    msg,
    msgId,
    chatId,
    isGroup,
    fromMe,
    isHistoricalCatchup,
    details,
    ownerJid: owner.ownerJid,
    ownerLid: owner.ownerLid,
    sock,
    baileysLogger: input.baileysLogger,
  });

  const displayBody = media.voiceTranscript
    ? `[Voice]: ${media.voiceTranscript}`
    : details.text || details.mediaMarker || "";
  ws.totalMessagesRead++;
  ws.lastMessageReadAt = msgTimestampIso;
  ws.statusMetricsDirty = true;
  await recordContinuousChatRead({
    messageId: msgId,
    chatId,
    chatName,
    isGroup,
    senderName,
    fromMe,
    text: humanizeTextMentions(displayBody, mentionNames),
    timestampISO: msgTimestampIso,
  });

  const isQuotedFromOwner = isOwnerJid(details.quotedSenderJid, owner);
  const quotedSenderName = isQuotedFromOwner
    ? owner.ownerName
    : details.quotedSenderJid
      ? resolveContactName(details.quotedSenderJid)
      : undefined;

  const result = await processIncomingMessage(
    {
      messageId: msgId,
      chatId,
      chatName,
      isGroup,
      senderJid,
      senderName,
      fromMe,
      text: details.text || details.mediaMarker || "",
      timestamp: msgTimestampMs,
      mentionedJids: details.mentionedJids,
      mentionNames,
      groupParticipantJids: ctx.groupParticipantJids,
      quotedText: details.quotedText,
      quotedSenderJid: details.quotedSenderJid,
      quotedSenderName,
      quotedStanzaId: details.quotedStanzaId,
      quotedMediaMarker: details.quotedMediaMarker,
      quotedFromMe: details.quotedSenderJid ? isQuotedFromOwner : undefined,
      ownerJid: owner.ownerJid,
      ownerLid: owner.ownerLid,
      voiceTranscript: media.voiceTranscript,
      quotedVoiceTranscript: media.quotedVoiceTranscript,
      imageBase64: media.imageBase64,
      imageMimeType: media.imageMimeType,
      imageSource: media.imageSource,
      isHistoricalCatchup,
    },
    { mode: "whatsapp-socket" }
  );

  if (!isHistoricalCatchup) {
    runPassiveLearning({
      triggered: result.triggered,
      chatId,
      chatName,
      isGroup,
      text: details.text,
      fromMe,
    });
    void maybeBackfillChatHistory(sock, msg, chatId);
  }

  const assistantName = getAssistantName();
  if (result.triggered && result.replyText) {
    appLogger.info("IraReply", `${assistantName} replied`, {
      latencyMs: result.latencyMs,
      model: result.modelUsed || "ai",
      action: result.actionTaken,
      group: isGroup,
    });
    // Multi-topic anchor: quote the swiped message, else the focused topic's message.
    const anchorQuoteMsg = buildReplyAnchorQuote({
      result,
      chatId,
      isGroup,
      triggerMessage: msg,
      swipe: {
        stanzaId: details.quotedStanzaId,
        quotedMsg: details.quotedMsg,
        quotedSenderJid: details.quotedSenderJid,
        quotedFromOwner: isQuotedFromOwner,
      },
    });
    await send({
      chatId,
      text: result.replyText,
      mentions: result.mentions,
      quotedMsg: anchorQuoteMsg,
      historyId: result.replyHistoryId,
      bypassPauseCheck:
        result.actionTaken === "pause_assistant" || result.actionTaken === "resume_assistant",
    });
    return;
  }

  if (fromMe && details.text && new RegExp(`\\b${assistantName}\\b`, "i").test(details.text)) {
    appLogger.info("IraWorker", "Skipped owner wake message", {
      upsertType: input.upsertType,
      isHistoricalCatchup,
      paused: Boolean(result.paused),
      ageMs: Date.now() - msgTimestampMs,
      chatName: sanitizeLogValue(chatName, 40),
    });
  }
}
