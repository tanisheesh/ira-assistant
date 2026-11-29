import { runWithAiDeadline } from "./ai/deadline";
import { executeBrainToolAction } from "./brain/action-handlers";
import {
  buildIncomingHistoryEntry,
  detectIsSelfChat,
  loadBrainChatContext,
  loadMemoryAndDossierContext,
  persistBrainReply,
  resolveOwnerWakeCommand,
} from "./brain/context-loader";
import { generateConversationalReply } from "./brain/conversational-writer";
import { tryHandleFastCommand } from "./brain/fast-commands";
import { routeOwnerCommand } from "./brain/router";
import { resolveFocusedTopicThread } from "./brain/thread-resolver";
import {
  buildNativeConversationTurns,
  formatRelativeTimeTag,
  getCurrentTimezoneContext,
} from "./brain/transcript";
import { extractMemoriesInBackground } from "./memory";
import {
  appendAssistantSignature,
  formatOutgoingMentions,
  getAssistantName,
  getOwnerName,
  isAssistantOwnOutput,
} from "./mentions";
import { logger } from "./logger";
import { appendChatHistory, getAssistantSettings, isWorkerProcess } from "./store";
import { IncomingWhatsAppMessage, IraProcessResult, ScheduledReminder } from "./types";

export { buildNativeConversationTurns, formatRelativeTimeTag, getCurrentTimezoneContext };

export type BackgroundTaskRunner = (task: () => Promise<unknown>) => void;

/** Default background runner: fire-and-forget with logged (never silent) failures. */
const runDetached: BackgroundTaskRunner = (task) => {
  task().catch((err: unknown) =>
    logger.warn("IraBrain", "Background task failed", { err: String(err) })
  );
};

export interface ProcessMessageOptions {
  mode?: "whatsapp-socket" | "display";
  defer?: BackgroundTaskRunner;
}

/** Total LLM budget per message: serverless must finish well inside its 60s limit. */
const SERVERLESS_BRAIN_BUDGET_MS = 45_000;
const WORKER_BRAIN_BUDGET_MS = 90_000;

export async function processIncomingMessage(
  msg: IncomingWhatsAppMessage,
  options: ProcessMessageOptions = {}
): Promise<IraProcessResult> {
  const budgetMs = isWorkerProcess() ? WORKER_BRAIN_BUDGET_MS : SERVERLESS_BRAIN_BUDGET_MS;
  return runWithAiDeadline(Date.now() + budgetMs, () => processWithinBudget(msg, options));
}

async function processWithinBudget(
  msg: IncomingWhatsAppMessage,
  options: ProcessMessageOptions
): Promise<IraProcessResult> {
  const defer = options.defer || runDetached;
  const startTime = Date.now();
  const assistantName = getAssistantName();
  const ownerName = getOwnerName();
  const mode = options.mode || "whatsapp-socket";
  const isGroup = msg.isGroup ?? msg.chatId.endsWith("@g.us");
  const isSelfChat = detectIsSelfChat(msg, isGroup);

  const rawInputText = msg.voiceTranscript
    ? msg.text
      ? `${msg.text} [Voice Note: ${msg.voiceTranscript}]`
      : msg.voiceTranscript
    : msg.text;

  // 1. Loop protection
  if (isAssistantOwnOutput(rawInputText, assistantName)) return { triggered: false };

  // 2. Always record into rolling chat history (including quote links for multi-topic tracing)
  const triggerTimestampIso = new Date(msg.timestamp || Date.now()).toISOString();
  if (rawInputText && rawInputText.trim()) {
    await appendChatHistory(
      msg.chatId,
      buildIncomingHistoryEntry({ msg, rawInputText, ownerName, triggerTimestampIso }),
      false
    );
  }

  // 3. Offline catch-up & strict owner-only gates
  if (msg.isHistoricalCatchup || !msg.fromMe) return { triggered: false };

  // 4. Smart Wake Detection (Direct / @Ira / Inline Intent Gate / Self-Chat Zero-Wake-Word)
  const wakeRes = await resolveOwnerWakeCommand({
    msg,
    rawInputText,
    assistantName,
    ownerName,
    isGroup,
    isSelfChat,
  });
  if (!wakeRes.triggered) return { triggered: false };
  const { effectiveCommand, bareInvocation } = wakeRes;

  // 5. Kill Switch check
  const settings = await getAssistantSettings();
  if (settings.paused && !/\b(resume|wake|unmute|start|chalu)\b/i.test(effectiveCommand)) {
    return { triggered: false, paused: true };
  }

  // 6. Gather Chat Context & Try Deterministic Fast Paths
  const tzContext = getCurrentTimezoneContext();
  const ctx = await loadBrainChatContext({
    msg,
    rawInputText,
    effectiveCommand,
    isGroup,
    isSelfChat,
  });

  const fastResult = await tryHandleFastCommand({
    msg,
    startTime,
    assistantName,
    ownerName,
    mode,
    isGroup,
    isSelfChat,
    resolvedChatName: ctx.resolvedChatName,
    cleanHumanCommand: ctx.cleanHumanCommand,
    mentions: ctx.mentions,
    persona: ctx.persona,
    chatMeta: ctx.chatMeta,
    groupVibe: ctx.groupVibe,
  });
  if (fastResult) return fastResult;

  // 7. Multi-Topic Thread Isolation + Memory / Dossier Retrieval
  const focusedThread = resolveFocusedTopicThread({
    recentChat: ctx.recentChat,
    cleanHumanCommand: ctx.cleanHumanCommand,
    bareInvocation,
    quotedText: msg.quotedText,
    quotedVoiceTranscript: msg.quotedVoiceTranscript,
    quotedSenderName: msg.quotedSenderName,
    quotedStanzaId: msg.quotedStanzaId,
    mentionNames: ctx.combinedMentionNames,
    tz: tzContext.timezone,
    nowMs: tzContext.now.getTime(),
    assistantName,
    ownerName,
    isGroup,
    isSelfChat,
    resolvedChatName: ctx.resolvedChatName,
  });

  const memCtx = await loadMemoryAndDossierContext({
    chatId: msg.chatId,
    query:
      ctx.cleanHumanCommand ||
      focusedThread.rawTargetText ||
      msg.quotedText ||
      msg.quotedVoiceTranscript ||
      ctx.resolvedChatName,
    mentionedNames: ctx.mentions.map((m) => m.displayName || m.bareId),
    recentChat: ctx.recentChat,
    isSelfChat,
    tz: tzContext.timezone,
    nowMs: tzContext.now.getTime(),
    liveCounts: isSelfChat
      ? {
          pendingReminders: ctx.activeReminders.length,
          openTasks: ctx.recentTasks.filter((t) => t.status === "pending").length,
          openExpenses: ctx.openExpenses.length,
        }
      : undefined,
  });

  // 8. Stage-1 Router + Stage-2 Writer / Tool Action
  const routed = await routeOwnerCommand({
    bareInvocation,
    cleanHumanCommand: ctx.cleanHumanCommand,
    targetBlock: focusedThread.targetBlock,
    recentChat: ctx.recentChat,
    combinedMentionNames: ctx.combinedMentionNames,
    mentions: ctx.mentions,
    mentionContextStr: ctx.mentionContextStr,
    activeReminders: ctx.activeReminders,
    recentTasks: ctx.recentTasks,
    openExpenses: ctx.openExpenses,
    resolvedChatName: ctx.resolvedChatName,
    isGroup,
    isSelfChat,
    assistantName,
    ownerName,
    tzContext,
  });

  const { decision } = routed;
  let modelUsed = routed.modelUsed;
  let replyBody = decision.instantReply || "";
  let scheduledReminderObj: ScheduledReminder | undefined;
  let shouldQuoteOriginal = false;
  let replyToQuotedTarget = false;

  if (decision.action === "conversational_reply") {
    shouldQuoteOriginal = isGroup;
    replyToQuotedTarget = focusedThread.shouldAnchorToQuotedMessage;
    const written = await generateConversationalReply({
      chatId: msg.chatId,
      resolvedChatName: ctx.resolvedChatName,
      isGroup,
      isSelfChat,
      assistantName,
      ownerName,
      bareInvocation,
      cleanHumanCommand: ctx.cleanHumanCommand,
      hasQuotedVoice: Boolean(msg.quotedVoiceTranscript),
      focusedThread,
      recentChat: ctx.recentChat,
      combinedMentionNames: ctx.combinedMentionNames,
      mentions: ctx.mentions,
      mentionContextStr: ctx.mentionContextStr,
      persona: ctx.persona,
      chatMeta: ctx.chatMeta,
      groupVibe: ctx.groupVibe,
      memoriesBlock: memCtx.memoriesBlock,
      hasMemories: memCtx.hasMemories,
      crossChatBlock: memCtx.crossChatBlock,
      livePulseBlock: memCtx.livePulseBlock,
      fallbackReply: decision.instantReply,
      tzContext,
    });
    replyBody = written.replyBody;
    if (written.modelUsed) modelUsed = written.modelUsed;
  } else {
    const toolRes = await executeBrainToolAction({
      decision,
      msg,
      resolvedChatName: ctx.resolvedChatName,
      isGroup,
      isSelfChat,
      ownerName,
      cleanHumanCommand: ctx.cleanHumanCommand,
      mentions: ctx.mentions,
      mode,
      groupParticipantJids: ctx.groupParticipantJids,
      combinedMentionNames: ctx.combinedMentionNames,
      timezone: tzContext.timezone,
      initialReply: replyBody,
    });
    replyBody = toolRes.replyBody;
    scheduledReminderObj = toolRes.scheduledReminder;
  }

  const formattedOut = formatOutgoingMentions(
    replyBody,
    ctx.mentions,
    mode,
    ctx.groupParticipantJids,
    ctx.combinedMentionNames
  );
  const formattedDisplay = formatOutgoingMentions(
    replyBody,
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

  const anchorMessageId = replyToQuotedTarget ? msg.quotedStanzaId : undefined;
  const persisted = await persistBrainReply({
    msg,
    action: decision.action,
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

  if (
    ![
      "save_memory",
      "forget_memory",
      "pause_assistant",
      "resume_assistant",
      "admin_status",
      "admin_help",
    ].includes(decision.action)
  ) {
    defer(() =>
      extractMemoriesInBackground({
        chatId: msg.chatId,
        chatName: ctx.resolvedChatName,
        commandText: ctx.cleanHumanCommand || rawInputText,
        recentChat: ctx.recentChat,
      })
    );
  }

  return {
    triggered: true,
    replyText: finalReply,
    mentions: formattedOut.mentionedJids,
    actionTaken: decision.action,
    modelUsed,
    reminderScheduled: scheduledReminderObj,
    shouldQuoteOriginal,
    replyToQuotedTarget,
    latencyMs,
    triggerHistoryId: msg.messageId,
    replyHistoryId: persisted.replyHistoryId,
    replyDisplayText: persisted.replyDisplayText,
    anchorMessageId,
  };
}
