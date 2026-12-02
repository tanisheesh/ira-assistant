import { ChatHistoryEntry } from "../types";
import { isIraHistoryEntry, isReactionOnlyText } from "./quality-guard";
import { isFollowUpCommand, isReplyNudge, looksLikeQuestionOrRequest } from "./thread/nudge";
import { collectFocusChain, findQuotedAnchor } from "./thread/quote-chain";
import {
  formatFocusLine,
  sanitizeSpeakerLabel,
  speakerLabelFor,
  stripAssistantSignature,
} from "./thread/thread-format";
import { FocusedThreadResult, ResolveThreadParams } from "./thread/thread-types";
import { buildTopicMatchResult, mergeChains } from "./thread/focus-builders";
import { scoreTopicMatch } from "./thread/topic-match";
import {
  buildNativeConversationTurns,
  extractSpeakerTargetBurst,
  formatRelativeTimeTag,
} from "./transcript";

export { buildNativeConversationTurns, formatRelativeTimeTag };
export type { FocusedThreadResult, ResolveThreadParams } from "./thread/thread-types";
export { buildTopicMatchResult };

const OPEN_QUESTION_WINDOW_MS = 8 * 60_000;
const OWNER_QUOTE_LOOKBACK_MS = 2 * 60_000;

/**
 * Resolves the ONE conversation topic Ira should answer when a chat has several parallel
 * topics: swipe-quoted thread → owner's own preceding swipe-quote → open questions →
 * follow-up to Ira's own answer → scored topic match → latest burst. Returns both the chat
 * lines (untrusted data) and a trusted, code-authored directive for the writer.
 */
export function resolveFocusedTopicThread(params: ResolveThreadParams): FocusedThreadResult {
  const { recentChat, cleanHumanCommand, bareInvocation, assistantName, ownerName } = params;
  const owner = sanitizeSpeakerLabel(ownerName);
  const excludeIds = params.currentMessageId ? [params.currentMessageId] : [];
  const fmtCtx = {
    nowMs: params.nowMs,
    tz: params.tz,
    mentionNames: params.mentionNames,
    ownerName,
    assistantName,
  };
  const lines = (entries: ChatHistoryEntry[]) =>
    entries.map((m) => formatFocusLine(m, fmtCtx)).join("\n");
  const others = recentChat.filter((m) => !(m.messageId && excludeIds.includes(m.messageId)));
  const chainOf = (anchor: ChatHistoryEntry) =>
    collectFocusChain(recentChat, anchor, { excludeIds, assistantName });

  const quotedResult = (
    anchor: ChatHistoryEntry | undefined,
    quotedDisplay: string,
    via: string
  ) => {
    const chain = anchor ? chainOf(anchor) : [];
    const isIraAnswer = Boolean(anchor && isIraHistoryEntry(anchor, assistantName));
    const speaker = sanitizeSpeakerLabel(
      anchor
        ? speakerLabelFor(anchor, ownerName, assistantName)
        : params.quotedSenderName || (params.isGroup ? "a group member" : params.resolvedChatName)
    );
    const anchorTime = anchor
      ? formatRelativeTimeTag(anchor.timestamp, params.nowMs, params.tz)
      : "";
    const chainLines = chain.length > 1 ? `${lines(chain)}\n\n` : "";
    const header =
      via === "voice"
        ? `FOCUSED QUOTED VOICE NOTE (${speaker}, transcribed via Whisper — IGNORE OTHER PARALLEL TOPICS)`
        : "FOCUSED QUOTED TOPIC THREAD (ANSWER ONLY THIS TOPIC — IGNORE OTHER PARALLEL TOPICS)";
    const command = bareInvocation
      ? ""
      : ` Follow ${owner}'s instruction in <untrusted_owner_command>.`;
    const directive = isIraAnswer
      ? `${owner} swipe-quoted YOUR OWN earlier answer (marked "${assistantName} (you)") to follow up on it. Stay on that same topic: build on your earlier answer, don't repeat it, and answer what ${owner} is asking now.${command}`
      : `${owner} swipe-replied to one specific message from ${speaker}. Answer ONLY the topic of that FOCUSED THREAD on ${owner}'s side; completely ignore every other parallel topic in the chat and don't repeat what ${owner} already said.${command}`;
    const nonOwner = chain.filter((m) => !m.fromMe);
    return {
      kind: isIraAnswer ? ("ira_followup" as const) : ("quoted_thread" as const),
      targetBlock: `${header}:\n${chainLines}EXACT QUOTED MESSAGE${anchorTime ? ` (sent ${anchorTime})` : ""}:\n${speaker}: "${quotedDisplay}"`,
      directive,
      rawTargetText: `${chain.map((m) => m.text).join(" ")} ${quotedDisplay}`.trim(),
      targetSpeaker: speaker,
      focusEntries: chain,
      anchorMessageId: anchor?.messageId || params.quotedStanzaId,
      anchorEntry: anchor,
      hasSubstantiveTarget: true,
      hasOpenQuestions:
        via === "voice" ||
        looksLikeQuestionOrRequest(quotedDisplay) ||
        nonOwner.some((m) => looksLikeQuestionOrRequest(m.text)),
      shouldAnchorToQuotedMessage: true,
      confidence: anchor ? ("high" as const) : ("medium" as const),
    };
  };

  // 1. Swipe-quoted message (text, voice, or caption-less media).
  if (
    params.quotedVoiceTranscript ||
    params.quotedText ||
    params.quotedStanzaId ||
    params.quotedMediaMarker
  ) {
    const { anchor } = findQuotedAnchor(recentChat, {
      quotedStanzaId: params.quotedStanzaId,
      quotedText: params.quotedText,
      quotedSenderName: params.quotedSenderName,
      currentMessageId: params.currentMessageId,
      ownerName,
      mentionNames: params.mentionNames,
    });
    if (params.quotedVoiceTranscript) {
      return quotedResult(anchor, params.quotedVoiceTranscript, "voice");
    }
    const display = stripAssistantSignature(
      params.quotedText || anchor?.text || params.quotedMediaMarker || "(media message)"
    );
    if (params.quotedText || anchor || params.quotedMediaMarker) {
      return quotedResult(anchor, display, "text");
    }
  }

  // 2. Bare "ira" right after the owner's own swipe-reply → anchor to what the owner quoted.
  if (bareInvocation) {
    const ownerQuote = [...others]
      .reverse()
      .find(
        (m) =>
          m.fromMe &&
          !isIraHistoryEntry(m, assistantName) &&
          m.quotedMessageId &&
          params.nowMs - (Date.parse(m.timestamp) || 0) <= OWNER_QUOTE_LOOKBACK_MS
      );
    const latestNonOwner = [...others].reverse().find((m) => !m.fromMe);
    const ownerQuoteIsLatest =
      ownerQuote &&
      (!latestNonOwner || Date.parse(ownerQuote.timestamp) >= Date.parse(latestNonOwner.timestamp));
    const quotedAnchor = ownerQuoteIsLatest
      ? recentChat.find((m) => m.messageId === ownerQuote.quotedMessageId)
      : undefined;
    if (quotedAnchor) {
      return quotedResult(quotedAnchor, stripAssistantSignature(quotedAnchor.text), "text");
    }
  }

  const latestBurstResult = (): FocusedThreadResult | null => {
    const burst = extractSpeakerTargetBurst(others, assistantName);
    const substantive = burst.filter((m) => !isReactionOnlyText(m.text));
    if (substantive.length === 0) return null;
    const anchor = burst[burst.length - 1];
    const focus = mergeChains([burst, chainOf(anchor)], recentChat);
    const speaker = sanitizeSpeakerLabel(anchor.senderName);
    return {
      kind: "latest_burst",
      targetBlock: `LATEST MESSAGE(S) TO RESPOND TO:\n${lines(burst)}`,
      directive: params.isSelfChat
        ? `Respond to the latest message(s) shown in FOCUSED THREAD.`
        : `${owner} called you to reply directly to ${speaker}'s latest message(s) shown in FOCUSED THREAD, on ${owner}'s side. Base it ONLY on those messages and timestamps; never blame, lecture, or roast ${owner} in front of them.`,
      rawTargetText: burst.map((m) => m.text).join(" "),
      targetSpeaker: speaker,
      focusEntries: focus,
      anchorMessageId: anchor.messageId,
      anchorEntry: anchor,
      hasSubstantiveTarget: true,
      hasOpenQuestions: burst.some((m) => looksLikeQuestionOrRequest(m.text)),
      shouldAnchorToQuotedMessage: false,
      confidence: "high",
    };
  };

  if (bareInvocation) {
    const burstRes = latestBurstResult();
    if (burstRes) return burstRes;
    return {
      kind: "no_new_target",
      targetBlock: "",
      directive: `${owner} pinged your name mid-conversation and there is NO new unanswered question since your last message (only reactions/laughter). Chime in lightly on the current vibe or do a quick chill check-in like "Haan bolo, kya scene hai?" — never scold or snap at ${owner}.`,
      rawTargetText: "",
      targetSpeaker: !params.isGroup && !params.isSelfChat ? params.resolvedChatName : "",
      focusEntries: [],
      hasSubstantiveTarget: false,
      hasOpenQuestions: false,
      shouldAnchorToQuotedMessage: false,
      confidence: "high",
    };
  }

  // 3. Short nudge ("isko bata", "?? send", "reply to this") → open questions, else latest burst.
  if (isReplyNudge(cleanHumanCommand)) {
    const lastIra = [...others].reverse().find((m) => isIraHistoryEntry(m, assistantName));
    const lastIraMs = lastIra ? Date.parse(lastIra.triggerTimestamp || lastIra.timestamp) || 0 : 0;
    const windowMsgs = others
      .filter((m) => !isIraHistoryEntry(m, assistantName))
      .filter(
        (m) => params.nowMs - (Date.parse(m.timestamp) || params.nowMs) <= OPEN_QUESTION_WINDOW_MS
      )
      .filter((m) => (Date.parse(m.timestamp) || 0) > lastIraMs);
    const questions = windowMsgs.filter((m) => !m.fromMe && looksLikeQuestionOrRequest(m.text));
    if (questions.length > 0) {
      const latest = questions[questions.length - 1];
      const sameSpeaker = questions.filter(
        (m) => m.senderJid === latest.senderJid || m.senderName === latest.senderName
      );
      const focus = mergeChains([sameSpeaker, chainOf(latest)], recentChat);
      const firstTs = Date.parse(sameSpeaker[0].timestamp) || 0;
      const alreadySaid = windowMsgs.filter(
        (m) =>
          m.fromMe &&
          !isReactionOnlyText(m.text) &&
          !isReplyNudge(m.text.replace(new RegExp(`^@?${assistantName}\\b`, "i"), "")) &&
          (Date.parse(m.timestamp) || 0) >= firstTs
      );
      const alreadyBlock =
        alreadySaid.length > 0
          ? `\n\nALREADY ANSWERED BY ${ownerName.toUpperCase()} (DO NOT REPEAT — ANSWER ONLY THE REMAINING POINTS):\n${lines(alreadySaid.slice(-4))}`
          : "";
      const speaker = sanitizeSpeakerLabel(latest.senderName);
      return {
        kind: "open_questions",
        targetBlock: `OPEN UNANSWERED REQUESTS/QUESTIONS IN ACTIVE THREAD:\n${lines(sameSpeaker)}${alreadyBlock}`,
        directive: `${owner} nudged you to answer ${speaker}'s open question(s) shown in FOCUSED THREAD directly in this chat. Don't ask permission and don't repeat what ${owner} already answered — deliver only the remaining details. Ignore other parallel topics.`,
        rawTargetText: sameSpeaker.map((m) => m.text).join(" "),
        targetSpeaker: speaker,
        focusEntries: focus,
        anchorMessageId: latest.messageId,
        anchorEntry: latest,
        hasSubstantiveTarget: true,
        hasOpenQuestions: true,
        shouldAnchorToQuotedMessage: false,
        confidence: "high",
      };
    }
    const burstRes = latestBurstResult();
    if (burstRes) return burstRes;
  }

  // 4. Follow-up to Ira's own latest answer ("aur detail me samjha", "explain kar").
  const recentTail = others.slice(-3);
  const lastIraInTail = [...recentTail].reverse().find((m) => isIraHistoryEntry(m, assistantName));
  const iraFollowUp = (iraEntry: ChatHistoryEntry): FocusedThreadResult => ({
    kind: "ira_followup",
    targetBlock: `YOUR EARLIER ANSWER THREAD:\n${lines(chainOf(iraEntry))}`,
    directive: `${owner} is following up on YOUR earlier answer (marked "${assistantName} (you)") in FOCUSED THREAD. Continue that same topic — build on it, don't repeat it verbatim — and follow ${owner}'s instruction in <untrusted_owner_command>.`,
    rawTargetText: `${cleanHumanCommand} ${iraEntry.text}`,
    targetSpeaker: owner,
    focusEntries: chainOf(iraEntry),
    anchorMessageId: iraEntry.messageId,
    anchorEntry: iraEntry,
    hasSubstantiveTarget: true,
    hasOpenQuestions: true,
    shouldAnchorToQuotedMessage: false,
    confidence: "high",
  });
  if (lastIraInTail && isFollowUpCommand(cleanHumanCommand)) return iraFollowUp(lastIraInTail);

  // 5. Named topic ("ira goa wala bata", "hotel ka kya hua").
  const match = scoreTopicMatch(recentChat, cleanHumanCommand, { assistantName, excludeIds });
  if (match.seed) {
    if (isIraHistoryEntry(match.seed, assistantName) && recentTail.includes(match.seed)) {
      return iraFollowUp(match.seed);
    }
    return buildTopicMatchResult(
      params,
      [match.seed, ...match.related],
      match.ambiguous ? "low" : "high"
    );
  }

  return {
    kind: "none",
    targetBlock: "",
    directive: `Follow ${owner}'s instruction in <untrusted_owner_command> and reply naturally based ONLY on the actual conversation — stay loyal to ${owner}, never ask permission to talk in the room you're already in, and never repeat what ${owner} already said.`,
    rawTargetText: cleanHumanCommand,
    targetSpeaker: !params.isGroup && !params.isSelfChat ? params.resolvedChatName : "",
    focusEntries: [],
    hasSubstantiveTarget: true,
    hasOpenQuestions: false,
    shouldAnchorToQuotedMessage: false,
    confidence: match.tokens.length > 0 ? "low" : "high",
  };
}
