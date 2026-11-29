import { ChatHistoryEntry } from "../../types";
import { looksLikeQuestionOrRequest } from "./nudge";
import { collectFocusChain } from "./quote-chain";
import { formatFocusLine, sanitizeSpeakerLabel } from "./thread-format";
import { FocusedThreadResult, ResolveThreadParams } from "./thread-types";

export function mergeChains(chains: ChatHistoryEntry[][], recentChat: ChatHistoryEntry[], max = 8) {
  const set = new Set(chains.flat());
  return recentChat.filter((m) => set.has(m)).slice(-max);
}

/**
 * Topic-match result around one or more seed messages (their quote chains merged). The last
 * seed is the anchor. Shared by heuristic scoring and the LLM topic segmenter.
 */
export function buildTopicMatchResult(
  params: ResolveThreadParams,
  seeds: ChatHistoryEntry[],
  confidence: FocusedThreadResult["confidence"]
): FocusedThreadResult {
  const excludeIds = params.currentMessageId ? [params.currentMessageId] : [];
  const owner = sanitizeSpeakerLabel(params.ownerName);
  const chains = seeds.map((m) =>
    collectFocusChain(params.recentChat, m, { excludeIds, assistantName: params.assistantName })
  );
  const focus = mergeChains([seeds, ...chains], params.recentChat);
  const anchor = seeds[0];
  const fmtCtx = {
    nowMs: params.nowMs,
    tz: params.tz,
    mentionNames: params.mentionNames,
    ownerName: params.ownerName,
    assistantName: params.assistantName,
  };
  return {
    kind: "topic_match",
    targetBlock: `MATCHED TOPIC THREAD (FOCUS ON THIS TOPIC — IGNORE UNRELATED PARALLEL TOPICS):\n${focus
      .map((m) => formatFocusLine(m, fmtCtx))
      .join("\n")}`,
    directive: `This chat has several parallel topics. ${owner} is asking about ONE of them — the topic shown in FOCUSED THREAD. Reply ONLY about that topic, following ${owner}'s instruction in <untrusted_owner_command>, without repeating what ${owner} already said.`,
    rawTargetText: `${params.cleanHumanCommand} ${focus.map((m) => m.text).join(" ")}`,
    targetSpeaker: !params.isGroup && !params.isSelfChat ? params.resolvedChatName : "",
    focusEntries: focus,
    anchorMessageId: anchor.messageId,
    anchorEntry: anchor,
    hasSubstantiveTarget: true,
    hasOpenQuestions: focus.some((m) => !m.fromMe && looksLikeQuestionOrRequest(m.text)),
    shouldAnchorToQuotedMessage: false,
    confidence,
  };
}
