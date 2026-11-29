import { findRelevantCrossChatDossiers } from "../history-sync";
import { retrieveRelevantMemories } from "../memory";
import {
  detectWakeInvocation,
  getBareIdFromJid,
  humanizeTextMentions,
  normalizeJid,
  normalizeToWhatsAppMarkdown,
  parseMentions,
} from "../mentions";
import { captureOwnerStyleSample, detectGroupVibe } from "../persona";
import {
  appendActivityLog,
  appendChatHistory,
  getChatHistory,
  getChatMeta,
  getPersonaProfile,
  listExpenses,
  listLiveFeed,
  listReminders,
  listTasks,
} from "../store";
import { ActivityLog, IncomingWhatsAppMessage } from "../types";
import { shouldIraRespondInline } from "./router";
import {
  formatRelativeTimeTag,
  formatTranscriptLine,
  getCurrentTimezoneContext,
} from "./transcript";

export function detectIsSelfChat(msg: IncomingWhatsAppMessage, isGroup: boolean): boolean {
  if (isGroup) return false;
  const normChat = normalizeJid(msg.chatId);
  const bareChat = getBareIdFromJid(normChat);

  if (msg.ownerJid) {
    const normOwner = normalizeJid(msg.ownerJid);
    if (normChat === normOwner || bareChat === getBareIdFromJid(normOwner)) return true;
  }
  if (msg.ownerLid) {
    const normLid = normalizeJid(msg.ownerLid);
    if (normChat === normLid || bareChat === getBareIdFromJid(normLid)) return true;
  }
  return msg.chatId === "web_console@local";
}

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

export async function loadBrainChatContext(params: {
  msg: IncomingWhatsAppMessage;
  rawInputText: string;
  effectiveCommand: string;
  isGroup: boolean;
  isSelfChat: boolean;
}) {
  const { msg, rawInputText, effectiveCommand, isGroup, isSelfChat } = params;
  const chatMeta = await getChatMeta(msg.chatId);
  const resolvedChatName = msg.chatName || chatMeta?.name || msg.chatId;
  const combinedMentionNames: Record<string, string> = {
    ...(chatMeta?.participantNames || {}),
    ...(msg.mentionNames || {}),
  };
  const groupParticipantJids =
    msg.groupParticipantJids && msg.groupParticipantJids.length > 0
      ? msg.groupParticipantJids
      : chatMeta?.participantJids || [];

  const mentions = parseMentions(
    rawInputText,
    msg.mentionedJids,
    combinedMentionNames,
    groupParticipantJids
  );

  const [recentChat, recentTasks, activeReminders, openExpenses, persona] = await Promise.all([
    getChatHistory(msg.chatId, 32),
    listTasks(isSelfChat ? "all" : msg.chatId),
    listReminders(isSelfChat ? "all" : msg.chatId, "pending"),
    listExpenses(isSelfChat ? "all" : msg.chatId, "open"),
    getPersonaProfile(),
  ]);

  const cleanHumanCommand = humanizeTextMentions(effectiveCommand, combinedMentionNames);
  const groupVibe = detectGroupVibe({ chatName: resolvedChatName, isGroup, chatMeta, recentChat });
  const mentionContextStr =
    mentions.length > 0
      ? mentions
          .map((m) => (m.displayName ? `- Tag as "@${m.displayName}"` : `- Tag as "@${m.bareId}"`))
          .join("\n")
      : "None explicitly tagged";

  return {
    chatMeta,
    resolvedChatName,
    combinedMentionNames,
    groupParticipantJids,
    mentions,
    mentionContextStr,
    recentChat,
    recentTasks,
    activeReminders,
    openExpenses,
    persona,
    cleanHumanCommand,
    groupVibe,
  };
}

export async function loadMemoryAndDossierContext(params: {
  chatId: string;
  query: string;
  mentionedNames: string[];
  recentChat: Awaited<ReturnType<typeof getChatHistory>>;
  isSelfChat?: boolean;
  tz?: string;
  nowMs?: number;
  liveCounts?: { pendingReminders: number; openTasks: number; openExpenses: number };
}) {
  const tz = params.tz || process.env.TIMEZONE || "Asia/Kolkata";
  const nowMs = params.nowMs ?? Date.now();

  const [relevantMemories, crossChatDossiers, liveFeed] = await Promise.all([
    retrieveRelevantMemories({
      chatId: params.chatId,
      query: params.query,
      mentionedNames: params.mentionedNames,
      recentChat: params.recentChat,
      limit: 15,
    }),
    findRelevantCrossChatDossiers({
      currentChatId: params.chatId,
      query: params.query,
      mentionedNames: params.mentionedNames,
      limit: 4,
    }),
    params.isSelfChat ? listLiveFeed() : Promise.resolve([]),
  ]);

  const memoriesBlock =
    relevantMemories.length > 0
      ? relevantMemories
          .map((m) => {
            const age = formatRelativeTimeTag(m.updatedAt || m.createdAt, nowMs, tz);
            return `- [${m.category}${m.personName ? ` / ${m.personName}` : ""}${age ? ` · ${age}` : ""}] ${m.key}: ${m.content}`;
          })
          .join("\n")
      : "(None)";

  const crossChatBlock =
    crossChatDossiers.length > 0
      ? `\nCONNECTED PAST CONTEXT FROM OTHER CHATS:\n${crossChatDossiers
          .map((d) => `- [${d.chatName}]: ${d.summary}`)
          .join("\n")}`
      : "";

  const liveLines = liveFeed
    .filter((f) => f.chatId !== "web_console@local")
    .slice(0, 8)
    .map((f) => {
      const tag = formatRelativeTimeTag(f.timestamp, nowMs, tz);
      return `- [${tag}] ${f.fromMe ? "Owner" : f.senderName} in ${f.chatName}: ${f.text.slice(0, 120)}`;
    });

  const liveCountsLine = params.liveCounts
    ? `LIVE COUNTS: ${params.liveCounts.pendingReminders} pending reminder(s) · ${params.liveCounts.openTasks} open task(s) · ${params.liveCounts.openExpenses} open split(s)`
    : "";
  const livePulseBlock =
    params.isSelfChat && (liveLines.length > 0 || liveCountsLine)
      ? `\nLIVE WHATSAPP PULSE RIGHT NOW (ALWAYS PRIORITIZE THIS OVER OLD MEMORIES OR STALE BRIEFS):\n${liveCountsLine}${liveLines.length > 0 ? `\n${liveLines.join("\n")}` : ""}\n`
      : "";

  return {
    hasMemories: relevantMemories.length > 0,
    memoriesBlock,
    crossChatBlock,
    livePulseBlock,
  };
}

export function buildIncomingHistoryEntry(params: {
  msg: IncomingWhatsAppMessage;
  rawInputText: string;
  ownerName: string;
  triggerTimestampIso: string;
}) {
  const { msg, rawInputText, ownerName, triggerTimestampIso } = params;
  const quotedSnippet = (msg.quotedVoiceTranscript || msg.quotedText || "")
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

export async function resolveOwnerWakeCommand(params: {
  msg: IncomingWhatsAppMessage;
  rawInputText: string;
  assistantName: string;
  ownerName: string;
  isGroup: boolean;
  isSelfChat: boolean;
}): Promise<{ triggered: boolean; effectiveCommand: string; bareInvocation: boolean }> {
  const { msg, rawInputText, assistantName, ownerName, isGroup, isSelfChat } = params;
  const wake = detectWakeInvocation(rawInputText, assistantName);

  if (wake) {
    if (wake.mode === "inline") {
      const tzCtx = getCurrentTimezoneContext();
      const recent = await getChatHistory(msg.chatId, 10);
      const recentStr = recent
        .map((c) => formatTranscriptLine(c, tzCtx.timezone, msg.mentionNames || {}))
        .join("\n");
      const shouldRespond = await shouldIraRespondInline({
        messageText: rawInputText,
        quotedText: msg.quotedText || msg.quotedVoiceTranscript,
        recentTranscript: recentStr,
        assistantName,
        ownerName,
      });
      if (!shouldRespond) {
        void captureOwnerStyleSample(rawInputText, isGroup);
        return { triggered: false, effectiveCommand: "", bareInvocation: false };
      }
      return { triggered: true, effectiveCommand: rawInputText.trim(), bareInvocation: false };
    }
    return { triggered: true, effectiveCommand: wake.command, bareInvocation: wake.bareInvocation };
  }

  if (isSelfChat) {
    return { triggered: true, effectiveCommand: rawInputText.trim(), bareInvocation: false };
  }

  void captureOwnerStyleSample(rawInputText, isGroup);
  return { triggered: false, effectiveCommand: "", bareInvocation: false };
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
