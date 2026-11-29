import { humanizeTextMentions } from "../mentions";
import { ChatHistoryEntry } from "../types";
import { isBareWakeText, isIraHistoryEntry, isReactionOnlyText } from "./quality-guard";
import {
  buildNativeConversationTurns,
  extractSpeakerTargetBurst,
  formatRelativeTimeTag,
} from "./transcript";

export { buildNativeConversationTurns, formatRelativeTimeTag };

const SHORT_NUDGE_RX =
  /^[?\s!.,-]*(?:send|bhej(?:o|de|do)?|bata(?:o|de|do)?|answer|reply|jawab|bolo|bol|tell(?:\s+(?:him|her|them))?|do\s+it|kar\s+de|de\s+de|reply\s+kar|isko\s+reply(?:\s+kar)?|reply\s+to\s+(?:him|her|them))[?\s!.,-]*$/i;

const QUESTION_OR_REQUEST_RX =
  /(\?|bhej|bata|konsa|kaunsa|konse|kaise|kab\s+tak|kitna|kahan|guardrail|tech\s*stack|stack|llm|model|explain|tell\s+me|send\s+me|kya\s+(?:hai|hua|use|kar))/i;

const TOPIC_FILLER = new Set(
  "the and for with this that from have what when where how tell send reply answer about isko usko bata batao bhej bhejo karo karna kar hai hain kya mein main mujhe mera meri tera teri bhai bro bruh yaar ira please pls just wale wala wali dedo de do".split(
    " "
  )
);

export interface FocusedThreadResult {
  kind:
    "quoted_thread" | "latest_burst" | "open_questions" | "topic_match" | "no_new_target" | "none";
  targetBlock: string;
  rawTargetText: string;
  targetSpeaker: string;
  hasSubstantiveTarget: boolean;
  hasOpenQuestions: boolean;
  shouldAnchorToQuotedMessage: boolean;
}

function collectQuoteChain(
  recentChat: ChatHistoryEntry[],
  anchor: ChatHistoryEntry
): ChatHistoryEntry[] {
  const byId = new Map<string, ChatHistoryEntry>();
  for (const m of recentChat) {
    if (m.messageId) byId.set(m.messageId, m);
  }
  const selected = new Set<ChatHistoryEntry>([anchor]);

  let cur: ChatHistoryEntry | undefined = anchor;
  for (let hop = 0; hop < 4 && cur?.quotedMessageId; hop++) {
    const parent = byId.get(cur.quotedMessageId);
    if (!parent || selected.has(parent)) break;
    selected.add(parent);
    cur = parent;
  }

  let added = true;
  while (added) {
    added = false;
    const selectedIds = new Set(
      Array.from(selected)
        .map((m) => m.messageId)
        .filter((id): id is string => Boolean(id))
    );
    for (const m of recentChat) {
      if (!selected.has(m) && m.quotedMessageId && selectedIds.has(m.quotedMessageId)) {
        selected.add(m);
        added = true;
      }
    }
  }

  return recentChat.filter((m) => selected.has(m)).slice(-8);
}

function formatLineForFocus(
  m: ChatHistoryEntry,
  nowMs: number,
  tz: string,
  mentionNames: Record<string, string>,
  ownerName: string
): string {
  const tag = formatRelativeTimeTag(m.timestamp, nowMs, tz);
  const who = m.fromMe ? ownerName : m.senderName;
  const clean = humanizeTextMentions(
    m.text.replace(/\n*>\s*Message from[^\n]*/gi, "").trim(),
    mentionNames
  );
  return `${tag ? `[${tag}] ` : ""}${who}: "${clean}"`;
}

/**
 * Resolves the exact conversation topic/thread Ira should respond to — isolating
 * one thread out of 4+ parallel topics when swipe-quoted, keyword-targeted, or nudged.
 */
export function resolveFocusedTopicThread(params: {
  recentChat: ChatHistoryEntry[];
  cleanHumanCommand: string;
  bareInvocation: boolean;
  quotedText?: string;
  quotedVoiceTranscript?: string;
  quotedSenderName?: string;
  quotedStanzaId?: string;
  mentionNames: Record<string, string>;
  tz: string;
  nowMs: number;
  assistantName: string;
  ownerName: string;
  isGroup: boolean;
  isSelfChat: boolean;
  resolvedChatName: string;
}): FocusedThreadResult {
  const {
    recentChat,
    cleanHumanCommand,
    bareInvocation,
    mentionNames,
    tz,
    nowMs,
    assistantName,
    ownerName,
  } = params;

  if (params.quotedVoiceTranscript) {
    const who = params.quotedSenderName || "Someone";
    return {
      kind: "quoted_thread",
      targetBlock: `FOCUSED QUOTED VOICE NOTE (${who}, transcribed via Whisper — IGNORE OTHER PARALLEL TOPICS):\n"${params.quotedVoiceTranscript}"`,
      rawTargetText: params.quotedVoiceTranscript,
      targetSpeaker: who,
      hasSubstantiveTarget: true,
      hasOpenQuestions: true,
      shouldAnchorToQuotedMessage: true,
    };
  }

  if (params.quotedText) {
    const cleanQuoted = humanizeTextMentions(params.quotedText, mentionNames);
    const quotedAssistant = params.quotedText.match(/>\s*Message from\s+([^,\n]+)/i);
    const quotedBy = quotedAssistant
      ? `${params.quotedSenderName || "Someone"} (via ${quotedAssistant[1].trim()}, AI Assistant)`
      : params.quotedSenderName || (params.isGroup ? "a group member" : params.resolvedChatName);

    const anchor =
      (params.quotedStanzaId && recentChat.find((m) => m.messageId === params.quotedStanzaId)) ||
      [...recentChat].reverse().find((m) => {
        const needle = cleanQuoted.trim().toLowerCase().slice(0, 60);
        return (
          needle.length >= 4 &&
          humanizeTextMentions(m.text, mentionNames).toLowerCase().includes(needle)
        );
      });

    if (anchor) {
      const chain = collectQuoteChain(recentChat, anchor).filter(
        (m) => !isBareWakeText(m.text, assistantName)
      );
      const chainLines = chain
        .map((m) => formatLineForFocus(m, nowMs, tz, mentionNames, ownerName))
        .join("\n");
      const anchorTime = formatRelativeTimeTag(anchor.timestamp, nowMs, tz);
      return {
        kind: "quoted_thread",
        targetBlock: `FOCUSED QUOTED TOPIC THREAD (ANSWER ONLY THIS TOPIC — IGNORE OTHER PARALLEL TOPICS):\n${
          chain.length > 1 ? `${chainLines}\n\nEXACT QUOTED MESSAGE` : "EXACT QUOTED MESSAGE"
        }${anchorTime ? ` (sent ${anchorTime})` : ""}:\n${quotedBy}: "${cleanQuoted}"`,
        rawTargetText: `${chain.map((m) => m.text).join(" ")} ${cleanQuoted}`,
        targetSpeaker: quotedBy,
        hasSubstantiveTarget: true,
        hasOpenQuestions: QUESTION_OR_REQUEST_RX.test(cleanQuoted),
        shouldAnchorToQuotedMessage: true,
      };
    }

    return {
      kind: "quoted_thread",
      targetBlock: `FOCUSED QUOTED MESSAGE TO REPLY TO (IGNORE OTHER PARALLEL TOPICS):\n${quotedBy}: "${cleanQuoted}"`,
      rawTargetText: cleanQuoted,
      targetSpeaker: quotedBy,
      hasSubstantiveTarget: true,
      hasOpenQuestions: QUESTION_OR_REQUEST_RX.test(cleanQuoted),
      shouldAnchorToQuotedMessage: true,
    };
  }

  if (!bareInvocation && SHORT_NUDGE_RX.test(cleanHumanCommand)) {
    const windowMsgs = recentChat
      .filter((m) => !isIraHistoryEntry(m, assistantName) && !isBareWakeText(m.text, assistantName))
      .slice(-14)
      .filter((m) => nowMs - (Date.parse(m.timestamp) || nowMs) <= 8 * 60_000);

    const openQs = windowMsgs.filter((m) => !m.fromMe && QUESTION_OR_REQUEST_RX.test(m.text));
    if (openQs.length > 0) {
      const firstOpenTs = Date.parse(openQs[0].timestamp) || 0;
      const ownerAlreadySaid = windowMsgs.filter(
        (m) =>
          m.fromMe &&
          !isReactionOnlyText(m.text) &&
          !SHORT_NUDGE_RX.test(
            m.text.replace(new RegExp(`^@?${assistantName}\\b`, "i"), "").trim()
          ) &&
          (Date.parse(m.timestamp) || 0) >= firstOpenTs &&
          m.text.trim().toLowerCase() !== cleanHumanCommand.trim().toLowerCase()
      );
      const qLines = openQs
        .map((m) => formatLineForFocus(m, nowMs, tz, mentionNames, ownerName))
        .join("\n");
      const alreadyBlock =
        ownerAlreadySaid.length > 0
          ? `\n\nALREADY ANSWERED BY ${ownerName.toUpperCase()} (DO NOT REPEAT THIS — ANSWER ONLY THE REMAINING UNANSWERED POINTS):\n${ownerAlreadySaid
              .slice(-4)
              .map((m) => formatLineForFocus(m, nowMs, tz, mentionNames, ownerName))
              .join("\n")}`
          : "";
      return {
        kind: "open_questions",
        targetBlock: `OPEN UNANSWERED REQUESTS/QUESTIONS IN ACTIVE THREAD:\n${qLines}${alreadyBlock}`,
        rawTargetText: openQs.map((m) => m.text).join(" "),
        targetSpeaker: openQs[openQs.length - 1].senderName,
        hasSubstantiveTarget: true,
        hasOpenQuestions: true,
        shouldAnchorToQuotedMessage: false,
      };
    }
  }

  if (bareInvocation) {
    const burst = extractSpeakerTargetBurst(recentChat, assistantName);
    const substantive = burst.filter((m) => !isReactionOnlyText(m.text));
    if (substantive.length > 0) {
      const burstLines = burst
        .map((m) => formatLineForFocus(m, nowMs, tz, mentionNames, ownerName))
        .join("\n");
      return {
        kind: "latest_burst",
        targetBlock: `LATEST MESSAGE(S) TO RESPOND TO:\n${burstLines}`,
        rawTargetText: burst.map((m) => m.text).join(" "),
        targetSpeaker: burst[burst.length - 1].senderName,
        hasSubstantiveTarget: true,
        hasOpenQuestions: burst.some((m) => QUESTION_OR_REQUEST_RX.test(m.text)),
        shouldAnchorToQuotedMessage: false,
      };
    }
    return {
      kind: "no_new_target",
      targetBlock: "",
      rawTargetText: burst.map((m) => m.text).join(" "),
      targetSpeaker: !params.isGroup && !params.isSelfChat ? params.resolvedChatName : "",
      hasSubstantiveTarget: false,
      hasOpenQuestions: false,
      shouldAnchorToQuotedMessage: false,
    };
  }

  const tokens = cleanHumanCommand
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => (t.length >= 3 || /^\d{2,}$/.test(t)) && !TOPIC_FILLER.has(t));

  if (tokens.length > 0 && recentChat.length >= 6) {
    const windowMsgs = recentChat
      .filter((m) => !isBareWakeText(m.text, assistantName))
      .slice(-24, -1);
    const matched = windowMsgs.filter((m) => {
      const hay = m.text.toLowerCase();
      return tokens.some((tok) => hay.includes(tok));
    });
    if (matched.length > 0 && matched.length <= 6) {
      const expanded = new Set<ChatHistoryEntry>();
      for (const m of matched.slice(-3)) {
        for (const c of collectQuoteChain(windowMsgs, m)) expanded.add(c);
      }
      const ordered = windowMsgs.filter((m) => expanded.has(m)).slice(-6);
      const lines = ordered
        .map((m) => formatLineForFocus(m, nowMs, tz, mentionNames, ownerName))
        .join("\n");
      return {
        kind: "topic_match",
        targetBlock: `MATCHED TOPIC THREAD (FOCUS ON THIS TOPIC — IGNORE UNRELATED PARALLEL TOPICS):\n${lines}`,
        rawTargetText: `${cleanHumanCommand} ${ordered.map((m) => m.text).join(" ")}`,
        targetSpeaker: !params.isGroup && !params.isSelfChat ? params.resolvedChatName : "",
        hasSubstantiveTarget: true,
        hasOpenQuestions: ordered.some((m) => !m.fromMe && QUESTION_OR_REQUEST_RX.test(m.text)),
        shouldAnchorToQuotedMessage: false,
      };
    }
  }

  return {
    kind: "none",
    targetBlock: "",
    rawTargetText: cleanHumanCommand,
    targetSpeaker: !params.isGroup && !params.isSelfChat ? params.resolvedChatName : "",
    hasSubstantiveTarget: true,
    hasOpenQuestions: false,
    shouldAnchorToQuotedMessage: false,
  };
}
