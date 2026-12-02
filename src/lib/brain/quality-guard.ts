import { getAssistantName, isAssistantOwnOutput } from "../mentions";
import { ChatHistoryEntry } from "../types";
import { WAKE_PREFIX_PATTERN } from "../wake-words";
export { extractSpeakerTargetBurst } from "./transcript";

const STOP_WORDS = new Set(
  "this that with from have your just what when where will would could about there their they them been were here also very only into more some than then main mein nahi nhi haan kuch abhi raha rahi rahe liye toh karo karna hota hoti wala wali bhi hai hain kya kaise kyun apna apni tumhara tumhari mera meri uska uski tanish ira".split(
    " "
  )
);

const ROBOT_CLICHE_RX =
  /\b(ai\s+(sidekick|brain|assistant)|low[- ]?battery|offline\s+mode|upgrade\s+ki\s+zarurat|top[- ]?class\s+humor|repeat\s+mode|full[- ]?time\s+on\s+duty|digital\s+sidekick)\b/i;

const PRACTICAL_SIGNAL_RX =
  /(https?:\/\/|github|\bpr\b|#\d+|deploy|merge|bug|error|code|api|server|room\s*no|address|location|venue|phone|number|link|pdf|file|bhej[aeo]?|bheji|bhejna|send|sent|bottle|call|pick[- ]?up|schedule|meeting|exam|deadline|syllabus|notes|fees|₹|\brs\.?\b|rupee|paise|split|owe|hisaab|summarize|summary|tl;?dr|explain|kahan|kab|kitna|konse|kaunse|konsa|kaunsa|kisko|tech\s*stack|stack|llm|model|guardrail|architecture|memory|redis|upstash|baileys|claude|groq|whisper|how\s+(?:were|are|do|does|did|to)|tell\s+(?:me|him|her|us|how|what|about)|kaise\s+(?:ban|kaam|kar|hota)|bata(?:o|na|de|do)?\b|what\s+(?:is|are|did|was)\b)/i;

const EMOJI_RX = /\p{Extended_Pictographic}/gu;

export type ConversationMode = "banter" | "practical";

export interface RepetitionProfile {
  recentReplies: string[];
  usedOpeners: string[];
  usedEmojis: string[];
  overusedStems: string[];
}

export interface DraftInspectionResult {
  ok: boolean;
  issues: string[];
  cleanedText: string;
}

export function isIraHistoryEntry(
  entry: ChatHistoryEntry,
  assistantName = getAssistantName()
): boolean {
  if (entry.isAssistantReply) return true;
  if (isAssistantOwnOutput(entry.text, assistantName)) return true;
  const escaped = assistantName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\(${escaped}\\)$`, "i").test(entry.senderName.trim());
}

export function isBareWakeText(text: string, assistantName = getAssistantName()): boolean {
  const escaped = assistantName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^(?:(?:${WAKE_PREFIX_PATTERN})\\s+)?[@/]?${escaped}[.!?\\s]*$`, "i").test(
    text.trim()
  );
}

/** True for pure emoji reactions or minimal acknowledgements ("😂😂", "💀", "ok", "haha", "bc"). */
export function isReactionOnlyText(text: string): boolean {
  const stripped = text
    .replace(EMOJI_RX, "")
    .replace(/[\uFE0F\u200D\p{P}\p{S}\s]+/gu, " ")
    .trim()
    .toLowerCase();
  if (!stripped) return true;
  return /^(ok|okay|kk|hmm+|hm|haha+|hehe+|lol|lmao|rofl|nice|yup|yep|nah|bc|mc|bro|bhai|fr|real|true|same|damn|ded|dead|bruh)$/.test(
    stripped
  );
}

function stripSignature(text: string): string {
  return text.replace(/\n*>\s*Message from[^\n]*/gi, "").trim();
}

function extractOpenerWord(text: string): string | null {
  const m = text
    .trim()
    .toLowerCase()
    .match(/^([a-z]{2,14})\b/);
  return m ? m[1] : null;
}

function extractEmojis(text: string): string[] {
  return Array.from(text.matchAll(EMOJI_RX), (m) => m[0]);
}

function extractContentWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
}

export function extractRecentAssistantRepetition(
  recentChat: ChatHistoryEntry[],
  assistantName = getAssistantName()
): RepetitionProfile {
  const iraReplies = recentChat
    .filter((e) => isIraHistoryEntry(e, assistantName))
    .slice(-5)
    .map((e) => stripSignature(e.text))
    .filter(Boolean);

  const usedOpeners: string[] = [];
  const wordCounts = new Map<string, number>();

  for (const reply of iraReplies) {
    const opener = extractOpenerWord(reply);
    if (opener && !usedOpeners.includes(opener)) usedOpeners.push(opener);
    for (const w of new Set(extractContentWords(reply))) {
      wordCounts.set(w, (wordCounts.get(w) || 0) + 1);
    }
  }

  const recentEmojis = Array.from(new Set(iraReplies.slice(-3).flatMap((r) => extractEmojis(r))));
  // Only words Ira genuinely overused (≥2 of her last replies) — never every noun of the
  // last answer, which would ban the very topic the owner is asking about.
  const overusedStems = Array.from(wordCounts.entries())
    .filter(([, count]) => count >= 2)
    .map(([w]) => w)
    .slice(0, 14);

  return {
    recentReplies: iraReplies,
    usedOpeners: usedOpeners.slice(-4),
    usedEmojis: recentEmojis.slice(0, 6),
    overusedStems,
  };
}

/** Drops "do not recycle" stems that belong to the topic currently being discussed. */
export function filterStemsForTopic(stems: string[], topicText: string): string[] {
  const topicWords = new Set(extractContentWords(topicText));
  return stems.filter((w) => !topicWords.has(w));
}

export function classifyConversationMode(params: {
  command: string;
  targetText?: string;
  hasQuotedVoice?: boolean;
  isSelfChat?: boolean;
  hasOpenQuestions?: boolean;
}): ConversationMode {
  if (params.isSelfChat || params.hasQuotedVoice || params.hasOpenQuestions) return "practical";
  const combined = `${params.command || ""} ${params.targetText || ""}`.trim();
  if (PRACTICAL_SIGNAL_RX.test(combined)) return "practical";
  return "banter";
}

export function inspectDraftQuality(params: {
  draft: string;
  mode: ConversationMode;
  repetition: RepetitionProfile;
  targetText?: string;
  chatName?: string;
  ownerName?: string;
  isGroup: boolean;
}): DraftInspectionResult {
  let cleaned = params.draft.replace(/^["']|["']$/g, "").trim();
  const issues: string[] = [];

  if (params.mode === "banter") {
    cleaned = cleaned.replace(/\s*—\s*/g, " - ").replace(/\s*–\s*/g, " - ");
  }

  const targetLower = (params.targetText || "").toLowerCase();
  const askedIdentity =
    /\b(what are you|who are you|bot|ai|full\s*form|kya hai tu|kaun hai|tech\s*stack|llm|guardrail|how\s+were\s+you\s+made)\b/i.test(
      targetLower
    );

  if (!askedIdentity) {
    const match = cleaned.match(ROBOT_CLICHE_RX);
    if (match && !targetLower.includes(match[0].toLowerCase())) {
      issues.push(`Contains robotic AI cliché ("${match[0]}")`);
    }
  }

  const lastIraReply = params.repetition.recentReplies[params.repetition.recentReplies.length - 1];
  const draftOpener = extractOpenerWord(cleaned);
  const lastOpener = lastIraReply ? extractOpenerWord(lastIraReply) : null;
  if (
    draftOpener &&
    lastOpener &&
    draftOpener === lastOpener &&
    ["bhai", "arre", "arey", "haha", "bro", "yaar", "well", "actually"].includes(draftOpener)
  ) {
    issues.push(`Repeats the exact same opener "${draftOpener}" as your previous reply`);
  }

  const draftEmojis = extractEmojis(cleaned);
  const lastEmojis = lastIraReply ? extractEmojis(lastIraReply) : [];
  if (draftEmojis.some((e) => lastEmojis.includes(e))) {
    issues.push(`Reuses the exact same emoji (${lastEmojis.join("")}) from your previous reply`);
  }

  if (params.mode === "banter" && params.repetition.overusedStems.length > 0) {
    const draftWords = Array.from(new Set(extractContentWords(cleaned)));
    const repeated = draftWords.filter((w) => params.repetition.overusedStems.includes(w));
    if (
      repeated.length >= 2 ||
      (draftWords.length >= 4 && repeated.length / draftWords.length >= 0.35)
    ) {
      issues.push(`Reuses words/metaphors from recent replies: ${repeated.join(", ")}`);
    }
  }

  if (
    !params.isGroup &&
    /\b(bhai|bro)\b/i.test(cleaned) &&
    /\b(aap|aapko|aapki|aapke|aapka)\b/i.test(cleaned)
  ) {
    issues.push('Mixes casual "bhai" with formal "aap/aapko" in the same sentence');
  }

  const chatLower = (params.chatName || "").toLowerCase();
  const isSiblingChat = /chh?ota\s*bhai|brother|sis|behen|did/i.test(chatLower);
  if (isSiblingChat && /\bbhaiya\b/i.test(cleaned)) {
    issues.push(
      `Refers to ${params.ownerName || "Tanish"} as "bhaiya" instead of calling him "${params.ownerName || "Tanish"}"`
    );
  }

  if (
    /\b(body\s*count|hookup|dating|gf|girlfriend|setting)\b/i.test(targetLower) &&
    /\b(add\s+kar|record|score|points|plus\s*one|\+1|bada\s+dungi|badha)\b/i.test(cleaned)
  ) {
    issues.push(
      "Awkwardly plays along with a dating/body-count joke instead of giving a dry classy shut-down"
    );
  }

  if (
    !params.isGroup &&
    /\b(bhej\s+du\s+\w+\s+ko|se\s+pooch\s+lu\s+pehle|pehle\s+confirm\s+karwa)\b/i.test(cleaned)
  ) {
    issues.push(
      "Asks permission as if talking privately inside a shared DM — answer directly in the chat instead"
    );
  }

  if (
    /\b(\d+\s*(?:rs|rupee|bhejne|dene|dena)|60\s+mujhe|upi|gpay|paytm|pais[ea])\b/i.test(
      targetLower
    ) &&
    /\b(bhej\s+du\s+abhi|main\s+bhej\s+dungi|transfer\s+kar\s+dungi)\b/i.test(cleaned)
  ) {
    issues.push("Offers to send money/UPI directly, which Ira cannot do");
  }

  const wordCount = cleaned.split(/\s+/).filter(Boolean).length;
  if (params.mode === "banter" && wordCount > 40) {
    issues.push(
      `Too long for WhatsApp banter (${wordCount} words; keep it under 30 words, 1-2 crisp sentences)`
    );
  }

  return { ok: issues.length === 0, issues, cleanedText: cleaned };
}
