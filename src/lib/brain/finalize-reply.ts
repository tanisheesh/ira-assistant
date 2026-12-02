import { extractMemoriesInBackground } from "../memory";
import { appendAssistantSignature, formatOutgoingMentions } from "../mentions";
import {
  IncomingWhatsAppMessage,
  IraProcessResult,
  MentionedUser,
  ScheduledReminder,
  ChatHistoryEntry,
} from "../types";
import { persistBrainReply } from "./persist-reply";
import { FocusedThreadResult } from "./thread/thread-types";

const NO_MEMORY_ACTIONS = new Set([
  "save_memory",
  "forget_memory",
  "pause_assistant",
  "resume_assistant",
  "admin_status",
  "admin_help",
  "github_prs",
  "llm_unavailable",
]);

export interface FinalizeReplyInput {
  msg: IncomingWhatsAppMessage;
  ctx: {
    mentions: MentionedUser[];
    groupParticipantJids: string[];
    combinedMentionNames: Record<string, string>;
    resolvedChatName: string;
    cleanHumanCommand: string;
    recentChat: ChatHistoryEntry[];
  };
  replyBody: string;
  mode: "whatsapp-socket" | "display";
  assistantName: string;
  ownerName: string;
  startTime: number;
  useWriter: boolean;
  focusedThread: FocusedThreadResult;
  actionTaken: string;
  rawInputText: string;
  triggerTimestampIso: string;
  modelUsed?: string;
  scheduledReminder?: ScheduledReminder;
  isGroup: boolean;
  defer: (task: () => Promise<unknown>) => void;
}

/**
 * Formats mentions + signature, persists Ira's reply linked to its trigger and focused-topic
 * anchor, schedules background memory extraction, and builds the worker-facing result.
 */
export async function finalizeBrainReply(p: FinalizeReplyInput): Promise<IraProcessResult> {
  const { msg, ctx, mode, assistantName, ownerName, useWriter, focusedThread } = p;
  const { defer, actionTaken, rawInputText, triggerTimestampIso, modelUsed, isGroup } = p;
  const startTime = p.startTime;
  const scheduledReminderObj = p.scheduledReminder;
  const body = p.replyBody;
  const formattedOut = formatOutgoingMentions(
    body,
    ctx.mentions,
    mode,
    ctx.groupParticipantJids,
    ctx.combinedMentionNames
  );
  const formattedDisplay = formatOutgoingMentions(
    body,
    ctx.mentions,
    "display",
    ctx.groupParticipantJids,
    ctx.combinedMentionNames
  );
  const finalReply = appendAssistantSignature(formattedOut.text, assistantName, ownerName);
  const finalDisplayReply = appendAssistantSignature(
    formattedDisplay.text,
    assistantName,
    ownerName
  );
  const latencyMs = Date.now() - startTime;
  const replyToQuotedTarget = useWriter && focusedThread.shouldAnchorToQuotedMessage;
  const anchorMessageId = useWriter ? focusedThread.anchorMessageId : undefined;

  const persisted = await persistBrainReply({
    msg,
    action: actionTaken,
    resolvedChatName: ctx.resolvedChatName,
    ownerName,
    assistantName,
    rawInputText,
    combinedMentionNames: ctx.combinedMentionNames,
    formattedDisplayText: formattedDisplay.text,
    finalDisplayReply,
    triggerTimestampIso,
    anchorMessageId,
    modelUsed,
    latencyMs,
  });

  if (!NO_MEMORY_ACTIONS.has(actionTaken)) {
    defer(() =>
      extractMemoriesInBackground({
        chatId: msg.chatId,
        chatName: ctx.resolvedChatName,
        commandText: ctx.cleanHumanCommand || rawInputText,
        recentChat: ctx.recentChat,
      })
    );
  }

  const anchorEntry = useWriter ? focusedThread.anchorEntry : undefined;
  const lastTwo = ctx.recentChat.filter((m) => m.messageId !== msg.messageId).slice(-2);
  return {
    triggered: true,
    replyText: finalReply,
    mentions: formattedOut.mentionedJids,
    actionTaken,
    modelUsed,
    reminderScheduled: scheduledReminderObj,
    shouldQuoteOriginal: useWriter && isGroup,
    replyToQuotedTarget,
    latencyMs,
    triggerHistoryId: msg.messageId,
    replyHistoryId: persisted.replyHistoryId,
    replyDisplayText: persisted.replyDisplayText,
    anchorMessageId,
    anchor:
      anchorEntry?.messageId && !replyToQuotedTarget
        ? {
            messageId: anchorEntry.messageId,
            fromMe: anchorEntry.fromMe,
            senderJid: anchorEntry.senderJid,
            text: anchorEntry.text,
            isRecent: lastTwo.includes(anchorEntry),
          }
        : undefined,
    quotedFromMe: focusedThread.anchorEntry?.fromMe,
  };
}
