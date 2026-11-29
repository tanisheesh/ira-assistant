import { runWithAiDeadline } from "./ai/deadline";
import { executeBrainToolAction } from "./brain/action-handlers";
import {
  detectIsSelfChat,
  loadBrainChatContext,
  loadMemoryAndDossierContext,
  resolveOwnerWakeCommand,
} from "./brain/context-loader";
import { generateConversationalReply } from "./brain/conversational-writer";
import { tryHandleFastCommand } from "./brain/fast-commands";
import { finalizeBrainReply } from "./brain/finalize-reply";
import { buildIncomingHistoryEntry } from "./brain/persist-reply";
import {
  buildFocusMemoryQuery,
  foldQuotedImageIntoContext,
  handleLlmOutage,
  shouldSkipRouter,
} from "./brain/reply-pipeline";
import { routeOwnerCommand } from "./brain/router";
import { resolveFocusedTopicThread } from "./brain/thread-resolver";
import { refineAmbiguousTopic } from "./brain/thread/topic-segmenter";
import {
  buildNativeConversationTurns,
  formatRelativeTimeTag,
  getCurrentTimezoneContext,
} from "./brain/transcript";
import { logger } from "./logger";
import { getAssistantName, getOwnerName, isAssistantOwnOutput } from "./mentions";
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
  incoming: IncomingWhatsAppMessage,
  options: ProcessMessageOptions
): Promise<IraProcessResult> {
  const defer = options.defer || runDetached;
  const startTime = Date.now();
  const assistantName = getAssistantName();
  const ownerName = getOwnerName();
  const mode = options.mode || "whatsapp-socket";
  const isGroup = incoming.isGroup ?? incoming.chatId.endsWith("@g.us");
  const isSelfChat = detectIsSelfChat(incoming, isGroup);

  const rawInputText = incoming.voiceTranscript
    ? incoming.text
      ? `${incoming.text} [Voice Note: ${incoming.voiceTranscript}]`
      : incoming.voiceTranscript
    : incoming.text;

  // 1. Loop protection
  if (isAssistantOwnOutput(rawInputText, assistantName)) return { triggered: false };

  // 2. Always record into rolling chat history (with quote links for multi-topic tracing)
  const triggerTimestampIso = new Date(incoming.timestamp || Date.now()).toISOString();
  if (rawInputText && rawInputText.trim()) {
    await appendChatHistory(
      incoming.chatId,
      buildIncomingHistoryEntry({ msg: incoming, rawInputText, ownerName, triggerTimestampIso })
    );
  }

  // 3. Offline catch-up & strict owner-only gates
  if (incoming.isHistoricalCatchup || !incoming.fromMe) return { triggered: false };

  // 4. Smart Wake Detection (Direct / @Ira / Inline Intent Gate / Self-Chat Zero-Wake-Word)
  const wakeRes = await resolveOwnerWakeCommand({
    msg: incoming,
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

  // 6. Chat context, quoted-photo folding & deterministic fast paths
  const tzContext = getCurrentTimezoneContext();
  const ctx = await loadBrainChatContext({
    msg: incoming,
    rawInputText,
    effectiveCommand,
    isGroup,
    isSelfChat,
  });
  const msg = await foldQuotedImageIntoContext(incoming, ctx.cleanHumanCommand, bareInvocation);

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

  // 7. Multi-topic focus: heuristic resolver, refined by a cheap LLM only when ambiguous
  const threadParams = {
    recentChat: ctx.recentChat,
    cleanHumanCommand: ctx.cleanHumanCommand,
    bareInvocation,
    quotedText: msg.quotedText,
    quotedVoiceTranscript: msg.quotedVoiceTranscript,
    quotedSenderName: msg.quotedSenderName,
    quotedStanzaId: msg.quotedStanzaId,
    quotedMediaMarker: msg.quotedMediaMarker,
    currentMessageId: msg.messageId,
    mentionNames: ctx.combinedMentionNames,
    tz: tzContext.timezone,
    nowMs: tzContext.now.getTime(),
    assistantName,
    ownerName,
    isGroup,
    isSelfChat,
    resolvedChatName: ctx.resolvedChatName,
  };
  const focusedThread = await refineAmbiguousTopic(
    resolveFocusedTopicThread(threadParams),
    threadParams
  );

  const memCtx = await loadMemoryAndDossierContext({
    chatId: msg.chatId,
    query: buildFocusMemoryQuery(focusedThread, ctx.cleanHumanCommand, ctx.resolvedChatName),
    mentionedNames: ctx.mentions.map((m) => m.displayName || m.bareId),
    recentChat: focusedThread.focusEntries.length > 0 ? focusedThread.focusEntries : ctx.recentChat,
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

  // 8. Stage-1 router (skipped for pure reply nudges) → Stage-2 writer or tool action
  const routed = shouldSkipRouter(focusedThread, ctx.cleanHumanCommand, bareInvocation)
    ? { decision: { action: "conversational_reply" as const }, modelUsed: undefined }
    : await routeOwnerCommand({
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
  let actionTaken: string = decision.action;
  let replyBody: string | null = decision.instantReply || "";
  let scheduledReminderObj: ScheduledReminder | undefined;
  let toolContextBlock: string | undefined;

  if (decision.action !== "conversational_reply") {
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
    toolContextBlock = toolRes.toolContextBlock;
  }

  const useWriter = decision.action === "conversational_reply" || Boolean(toolContextBlock);
  if (useWriter) {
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
      topMemoriesBlock: memCtx.topMemoriesBlock,
      hasMemories: memCtx.hasMemories,
      crossChatBlock: memCtx.crossChatBlock,
      livePulseBlock: memCtx.livePulseBlock,
      toolContextBlock,
      tzContext,
    });
    if (written.modelUsed) modelUsed = written.modelUsed;
    if (written.replyBody) {
      replyBody = written.replyBody;
    } else if (!toolContextBlock || !replyBody) {
      const outage = await handleLlmOutage({
        msg,
        mode,
        isSelfChat,
        resolvedChatName: ctx.resolvedChatName,
        command: ctx.cleanHumanCommand,
      });
      replyBody = outage.replyBody;
      actionTaken = "llm_unavailable";
      if (!replyBody) {
        return {
          triggered: true,
          actionTaken,
          llmUnavailable: true,
          latencyMs: Date.now() - startTime,
        };
      }
    }
  }

  return finalizeBrainReply({
    msg,
    ctx,
    replyBody: replyBody || "",
    mode,
    assistantName,
    ownerName,
    startTime,
    useWriter,
    focusedThread,
    actionTaken,
    rawInputText,
    triggerTimestampIso,
    modelUsed,
    scheduledReminder: scheduledReminderObj,
    isGroup,
    defer,
  });
}
