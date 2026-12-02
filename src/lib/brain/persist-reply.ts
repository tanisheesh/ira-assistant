import { humanizeTextMentions, normalizeToWhatsAppMarkdown } from "../mentions";
import { appendActivityLog, appendChatHistory } from "../store";
import { ActivityLog, ChatHistoryEntry, IncomingWhatsAppMessage } from "../types";

export function resolveActivityLogType(action: string, hasVoice: boolean): ActivityLog["type"] {
  if (action === "schedule_reminder" || action === "snooze_reminder") return "reminder_scheduled";
  if (action.includes("task")) return "task";
  if (action.includes("memory") || action === "compact_memories") return "memory";
  if (action.includes("expense")) return "expense";
  if (action === "github_prs") return "github";
  if (action === "focus_mode") return "focus";
  if (hasVoice) return "voice";
  if (action === "set_chat_tone" || action === "learn_style") return "persona";
  if (action === "pause_assistant" || action === "resume_assistant") return "antiban";
  return "command";
}

export function buildIncomingHistoryEntry(params: {
  msg: IncomingWhatsAppMessage;
  rawInputText: string;
  ownerName: string;
  triggerTimestampIso: string;
}): ChatHistoryEntry {
  const { msg, rawInputText, ownerName, triggerTimestampIso } = params;
  const quotedSnippet = (msg.quotedVoiceTranscript || msg.quotedText || msg.quotedMediaMarker || "")
    .replace(/\n*>\s*Message from[^\n]*/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);

  return {
    messageId: msg.messageId,
    senderName: msg.senderName || (msg.fromMe ? ownerName : msg.senderJid.split("@")[0]),
    senderJid: msg.senderJid,
    text: rawInputText,
    timestamp: triggerTimestampIso,
    fromMe: msg.fromMe,
    ...(msg.quotedStanzaId ? { quotedMessageId: msg.quotedStanzaId } : {}),
    ...(quotedSnippet ? { quotedPreview: quotedSnippet } : {}),
    ...(msg.quotedSenderName && quotedSnippet ? { quotedSenderName: msg.quotedSenderName } : {}),
  };
}

/** Stable history id under which Ira's reply to a trigger message is stored. */
export function buildReplyHistoryId(triggerMessageId: string): string {
  return `${triggerMessageId}:reply`;
}

export async function persistBrainReply(params: {
  msg: IncomingWhatsAppMessage;
  action: string;
  resolvedChatName: string;
  ownerName: string;
  assistantName: string;
  rawInputText: string;
  combinedMentionNames: Record<string, string>;
  formattedDisplayText: string;
  finalDisplayReply: string;
  triggerTimestampIso: string;
  anchorMessageId?: string;
  modelUsed?: string;
  latencyMs: number;
}): Promise<{ replyHistoryId: string; replyDisplayText: string }> {
  const replyHistoryId = buildReplyHistoryId(params.msg.messageId);
  const replyDisplayText = normalizeToWhatsAppMarkdown(params.formattedDisplayText);
  await Promise.all([
    appendChatHistory(
      params.msg.chatId,
      {
        messageId: replyHistoryId,
        senderName: `${params.ownerName} (${params.assistantName})`,
        senderJid: params.msg.senderJid,
        text: replyDisplayText,
        timestamp: new Date().toISOString(),
        triggerTimestamp: params.triggerTimestampIso,
        triggerMessageId: params.msg.messageId,
        ...(params.anchorMessageId ? { quotedMessageId: params.anchorMessageId } : {}),
        fromMe: true,
        isAssistantReply: true,
      },
      true
    ),
    appendActivityLog({
      type: resolveActivityLogType(
        params.action,
        Boolean(params.msg.voiceTranscript || params.msg.quotedVoiceTranscript)
      ),
      chatId: params.msg.chatId,
      chatName: params.resolvedChatName,
      input: humanizeTextMentions(params.rawInputText, params.combinedMentionNames),
      output: params.finalDisplayReply,
      modelUsed: params.modelUsed,
      latencyMs: params.latencyMs,
    }),
  ]);
  return { replyHistoryId, replyDisplayText };
}
