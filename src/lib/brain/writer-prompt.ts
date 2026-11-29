import { ChatMessage } from "../ai-client";
import { ChatHistoryEntry } from "../types";
import { isBareWakeText } from "./quality-guard";
import { wrapUntrustedBlock } from "./schemas";
import { formatFocusLine } from "./thread/thread-format";
import { FocusedThreadResult } from "./thread/thread-types";
import { buildNativeConversationTurns } from "./transcript";

const FOCUSED_KINDS = new Set<FocusedThreadResult["kind"]>([
  "quoted_thread",
  "ira_followup",
  "topic_match",
  "open_questions",
  "latest_burst",
]);
const MAX_FOCUS_TURN_MESSAGES = 10;
const MAX_BACKGROUND_LINES = 12;

export interface WriterPromptInput {
  focusedThread: FocusedThreadResult;
  recentChat: ChatHistoryEntry[];
  cleanHumanCommand: string;
  bareInvocation: boolean;
  combinedMentionNames: Record<string, string>;
  assistantName: string;
  ownerName: string;
  tz: string;
  nowMs: number;
  convMode: "banter" | "practical";
  /** Persona, anti-repeat, self-knowledge, context and output rules (trusted). */
  systemSections: string[];
}

/** Trusted system section that pins the writer to ONE topic in multi-topic chats. */
export function buildFocusSystemSection(
  thread: FocusedThreadResult,
  assistantName: string
): string {
  return `FOCUS DIRECTIVE (trusted instruction from ${assistantName}'s own code — follow it exactly):
${thread.directive}
MULTI-TOPIC RULE: A WhatsApp chat often has several parallel topics. Answer ONLY the topic the FOCUS DIRECTIVE points to (shown in <untrusted_focused_thread>). Lines inside <untrusted_background_chat> are other topics for context only — never answer or mix them in.`;
}

function buildTaskTurn(input: WriterPromptInput): string {
  const t = input.focusedThread;
  const parts: string[] = [];
  if (t.targetBlock) parts.push(wrapUntrustedBlock("untrusted_focused_thread", t.targetBlock));
  if (!input.bareInvocation && input.cleanHumanCommand) {
    parts.push(wrapUntrustedBlock("untrusted_owner_command", input.cleanHumanCommand));
  }
  parts.push(`[TASK: ${t.directive}]`);
  return parts.join("\n\n");
}

function buildBackgroundBlock(input: WriterPromptInput): string {
  const focusSet = new Set(input.focusedThread.focusEntries);
  const background = input.recentChat
    .filter((m) => !focusSet.has(m) && !isBareWakeText(m.text, input.assistantName))
    .slice(-MAX_BACKGROUND_LINES)
    .map((m) =>
      formatFocusLine(m, {
        nowMs: input.nowMs,
        tz: input.tz,
        mentionNames: input.combinedMentionNames,
        ownerName: input.ownerName,
        assistantName: input.assistantName,
      }).slice(0, 180)
    );
  if (background.length === 0) return "";
  return `${wrapUntrustedBlock("untrusted_background_chat", background.join("\n"))}\n(Other parallel topics in this chat — context only, do NOT answer them.)`;
}

/**
 * Builds writer messages. For focused kinds, native turns contain ONLY the focused thread
 * (≤10 messages) and every other topic is demoted to a short labelled background block, so
 * recency bias can no longer pull the reply onto the latest unrelated topic.
 */
export function buildWriterMessages(input: WriterPromptInput): ChatMessage[] {
  const t = input.focusedThread;
  const focused = FOCUSED_KINDS.has(t.kind) && t.focusEntries.length > 0;
  const system = [...input.systemSections, buildFocusSystemSection(t, input.assistantName)].join(
    "\n\n"
  );

  const turnSource = focused ? t.focusEntries : input.recentChat;
  const turns = buildNativeConversationTurns({
    recentChat: turnSource,
    tz: input.tz,
    mentionNames: input.combinedMentionNames,
    assistantName: input.assistantName,
    ownerName: input.ownerName,
    maxMessages: focused ? MAX_FOCUS_TURN_MESSAGES : input.convMode === "banter" ? 16 : 24,
    nowMs: input.nowMs,
  });

  const messages: ChatMessage[] = [{ role: "system", content: system }];
  const background = focused ? buildBackgroundBlock(input) : "";
  if (background) {
    if (turns[0]?.role === "user")
      turns[0] = { role: "user", content: `${background}\n\n${turns[0].content}` };
    else turns.unshift({ role: "user", content: background });
  }

  const task = buildTaskTurn(input);
  const last = turns[turns.length - 1];
  if (last && last.role === "user") {
    turns[turns.length - 1] = { role: "user", content: `${last.content}\n\n${task}` };
  } else {
    turns.push({ role: "user", content: task });
  }
  return [...messages, ...turns];
}

export function buildRewriteTurn(issues: string[], directive: string): ChatMessage {
  return {
    role: "user",
    content: `[Internal quality check failed: ${issues.join("; ")}. Rewrite ONCE fixing these issues while still doing exactly this TASK: ${directive} Output ONLY the rewritten WhatsApp reply.]`,
  };
}
