import { getAssistantName, isAssistantOwnOutput } from "../mentions";
import { ChatHistoryEntry } from "../types";

const STOP_WORDS = new Set([
  "this",
  "that",
  "with",
  "from",
  "have",
  "your",
  "just",
  "what",
  "when",
  "where",
  "will",
  "would",
  "could",
  "about",
  "there",
  "their",
  "they",
  "them",
  "been",
  "were",
  "here",
  "also",
  "very",
  "only",
  "into",
  "more",
  "some",
  "than",
  "then",
  "main",
  "mein",
  "nahi",
  "nhi",
  "haan",
  "kuch",
  "abhi",
  "raha",
  "rahi",
  "rahe",
  "liye",
  "toh",
  "karo",
  "karna",
  "hota",
  "hoti",
  "wala",
  "wali",
  "bhi",
  "hai",
  "hain",
  "kya",
  "kaise",
  "kyun",
  "apna",
  "apni",
  "tumhara",
  "tumhari",
  "mera",
  "meri",
  "uska",
  "uski",
  "tanish",
  "ira",
]);

const ROBOT_CLICHE_RX =
  /\b(ai\s+(sidekick|brain|assistant)|low[- ]?battery|offline\s+mode|upgrade\s+ki\s+zarurat|top[- ]?class\s+humor|repeat\s+mode|full[- ]?time\s+on\s+duty|digital\s+sidekick)\b/i;

const PRACTICAL_SIGNAL_RX =
  /(https?:\/\/|github|\bpr\b|#\d+|deploy|merge|bug|error|code|api|server|room\s*no|address|location|venue|phone|number|link|pdf|file|bhej[aeo]|bheji|bhejna|send|sent|bottle|call|pick[- ]?up|schedule|meeting|exam|deadline|syllabus|notes|fees|₹|\brs\.?\b|summarize|summary|tl;?dr|explain|kahan|kab|kitna|konse|kaunse|kisko)/i;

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
  return new RegExp(
    `^(?:(?:hey|hi|hello|yo|oi|ok|okay|sun|suno|bro|bhai|arey|abey)\\s+)?[@/]?${escaped}[.!?\\s]*$`,
    "i"
  ).test(text.trim());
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

/**
 * Scans Ira's last 5 replies in the current chat to extract reused openers,
 * emojis, and overused words/metaphors so the next reply stays genuinely fresh.
 */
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
  const emojiCounts = new Map<string, number>();
  const wordCounts = new Map<string, number>();

  for (const reply of iraReplies) {
    const opener = extractOpenerWord(reply);
    if (opener && !usedOpeners.includes(opener)) {
      usedOpeners.push(opener);
    }
    for (const em of new Set(extractEmojis(reply))) {
      emojiCounts.set(em, (emojiCounts.get(em) || 0) + 1);
    }
    for (const w of new Set(extractContentWords(reply))) {
      wordCounts.set(w, (wordCounts.get(w) || 0) + 1);
    }
  }

  // Flag any emoji from the last 3 replies
  const recentEmojis = Array.from(new Set(iraReplies.slice(-3).flatMap((r) => extractEmojis(r))));

  // Flag any content word repeated >=2 times OR from the very last reply
  const lastReplyWords = new Set(
    iraReplies.length > 0 ? extractContentWords(iraReplies[iraReplies.length - 1]) : []
  );
  const overusedStems = Array.from(
    new Set([
      ...Array.from(wordCounts.entries())
        .filter(([, count]) => count >= 2)
        .map(([w]) => w),
      ...Array.from(lastReplyWords).slice(0, 8),
    ])
  ).slice(0, 14);

  return {
    recentReplies: iraReplies,
    usedOpeners: usedOpeners.slice(-4),
    usedEmojis: recentEmojis.slice(0, 6),
    overusedStems,
  };
}

/**
 * Zero-cost (<1ms) classifier deciding whether a conversational turn needs
 * full practical memory/dossiers (~1,500 tokens) or lean banter focus (~550 tokens).
 */
export function classifyConversationMode(params: {
  command: string;
  targetText?: string;
  hasQuotedVoice?: boolean;
  isSelfChat?: boolean;
}): ConversationMode {
  if (params.isSelfChat || params.hasQuotedVoice) return "practical";
  const combined = `${params.command || ""} ${params.targetText || ""}`.trim();
  if (PRACTICAL_SIGNAL_RX.test(combined)) return "practical";
  return "banter";
}

/**
 * When Tanish sends bare unquoted "ira", collects the other person's last
 * consecutive burst (up to 3 messages sent within 90 seconds) instead of 1 line.
 */
export function extractSpeakerTargetBurst(
  recentChat: ChatHistoryEntry[],
  assistantName = getAssistantName()
): ChatHistoryEntry[] {
  // Only inspect messages AFTER Ira's latest reply so we never jump back to stale, already-answered messages!
  let lastIraIdx = -1;
  for (let i = recentChat.length - 1; i >= 0; i--) {
    if (isIraHistoryEntry(recentChat[i], assistantName)) {
      lastIraIdx = i;
      break;
    }
  }
  const afterLastIra = lastIraIdx >= 0 ? recentChat.slice(lastIraIdx + 1) : recentChat;

  const nonIra = afterLastIra.filter(
    (m) => !isIraHistoryEntry(m, assistantName) && !isBareWakeText(m.text, assistantName)
  );
  let lastIdx = -1;
  for (let i = nonIra.length - 1; i >= 0; i--) {
    if (!nonIra[i].fromMe && nonIra[i].text.trim().length > 0) {
      lastIdx = i;
      break;
    }
  }
  if (lastIdx === -1) return [];

  const anchor = nonIra[lastIdx];
  const anchorMs = Date.parse(anchor.timestamp) || 0;
  const burst: ChatHistoryEntry[] = [anchor];

  for (let i = lastIdx - 1; i >= 0 && burst.length < 3; i--) {
    const candidate = nonIra[i];
    if (candidate.fromMe) break;
    if (candidate.senderJid !== anchor.senderJid && candidate.senderName !== anchor.senderName) {
      break;
    }
    const candMs = Date.parse(candidate.timestamp) || 0;
    if (anchorMs > 0 && candMs > 0 && anchorMs - candMs > 90_000) {
      break;
    }
    burst.unshift(candidate);
  }

  return burst;
}

/**
 * Deterministic (<1ms, zero API cost) post-generation quality gate.
 * Catches repetition, robot clichés, broken pronoun mixes, sibling "bhaiya" slips,
 * and AI punctuation tells before a message ever hits WhatsApp.
 */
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

  // Auto-clean formal em-dashes in casual banter to natural spacing
  if (params.mode === "banter") {
    cleaned = cleaned.replace(/\s*—\s*/g, " - ").replace(/\s*–\s*/g, " - ");
  }

  const targetLower = (params.targetText || "").toLowerCase();
  const askedIdentity =
    /\b(what are you|who are you|bot|ai|full\s*form|kya hai tu|kaun hai)\b/i.test(targetLower);

  // 1. Robot self-announcement clichés (only flag terms NOT directly echoed from the target message)
  if (!askedIdentity) {
    const match = cleaned.match(ROBOT_CLICHE_RX);
    if (match && !targetLower.includes(match[0].toLowerCase())) {
      issues.push(`Contains robotic AI cliché ("${match[0]}")`);
    }
  }

  // 2. Same opener word as Ira's immediately preceding reply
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

  // 3. Reused emoji from Ira's immediately preceding reply
  const draftEmojis = extractEmojis(cleaned);
  const lastEmojis = lastIraReply ? extractEmojis(lastIraReply) : [];
  if (draftEmojis.some((e) => lastEmojis.includes(e))) {
    issues.push(`Reuses the exact same emoji (${lastEmojis.join("")}) from your previous reply`);
  }

  // 4. High content-word overlap with recent Ira replies (echo-chamber guard)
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

  // 5. Broken pronoun clash: "bhai/bro" + "aap/aapko/aapki" in same short DM reply
  if (
    !params.isGroup &&
    /\b(bhai|bro)\b/i.test(cleaned) &&
    /\b(aap|aapko|aapki|aapke|aapka)\b/i.test(cleaned)
  ) {
    issues.push('Mixes casual "bhai" with formal "aap/aapko" in the same sentence');
  }

  // 6. Calling Tanish "bhaiya" when chatting with a younger sibling or peer
  const chatLower = (params.chatName || "").toLowerCase();
  const isSiblingChat = /chh?ota\s*bhai|brother|sis|behen|did/i.test(chatLower);
  if (isSiblingChat && /\bbhaiya\b/i.test(cleaned)) {
    issues.push(
      `Refers to ${params.ownerName || "Tanish"} as "bhaiya" instead of calling him "${params.ownerName || "Tanish"}"`
    );
  }

  // 7. Awkward leaning-into NSFW / double-meaning / body-count jokes
  if (
    /\b(body\s*count|hookup|dating|gf|girlfriend|setting)\b/i.test(targetLower) &&
    /\b(add\s+kar|record|score|points|plus\s*one|\+1|bada\s+dungi|badha)\b/i.test(cleaned)
  ) {
    issues.push(
      "Awkwardly plays along with a dating/body-count joke instead of giving a dry classy shut-down"
    );
  }

  // 8. Too wordy for casual WhatsApp banter
  const wordCount = cleaned.split(/\s+/).filter(Boolean).length;
  if (params.mode === "banter" && wordCount > 32) {
    issues.push(
      `Too long for WhatsApp banter (${wordCount} words; keep under 22 words, 1 crisp sentence)`
    );
  }

  return {
    ok: issues.length === 0,
    issues,
    cleanedText: cleaned,
  };
}
