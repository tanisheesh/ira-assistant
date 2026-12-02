import { callAIJson } from "./ai-client";
import { relationshipHintSchema, UNTRUSTED_CHAT_RULE, voiceDnaSchema } from "./ai/llm-json-schemas";
import { wrapUntrustedBlock } from "./brain/schemas";
import { ConversationMode } from "./brain/quality-guard";
import { logger } from "./logger";
import { getAssistantName, getOwnerName, isAssistantOwnOutput } from "./mentions";
import { appendStyleSample, getPersonaProfile, savePersonaProfile, upsertChatMeta } from "./store";
import { ChatHistoryEntry, ChatMeta, PersonaProfile } from "./types";

const FIRST_ANALYSIS_THRESHOLD = 10;
const SUBSEQUENT_ANALYSIS_EVERY_N = 50;
const VOICE_DNA_MIN_COOLDOWN_MS = 24 * 3600_000;

const PROFANITY_RX =
  /\b(bhen\s*ke\s*lode|madarchod|behenchod|bhosdike|chutiya|gaandu|gandu|lund|mc|bc|nigga|nga)\b/i;

export type GroupVibe = "work_startup" | "friends_bakchodi" | "personal_dm";

export function isGoodStyleSample(text: string): boolean {
  const clean = text.trim();
  if (clean.length < 8 || clean.length > 260) return false;
  if (isAssistantOwnOutput(clean)) return false;
  if (/^https?:\/\/\S+$/i.test(clean)) return false;
  if (/@\d{7,}/.test(clean)) return false; // Never store raw numeric @LIDs in Voice DNA!
  if (/^(ok|okay|hmm|hm|yes|no|kk|done|nice|lol|haha|yup|nah|ira)$/i.test(clean)) {
    return false;
  }
  if (PROFANITY_RX.test(clean)) return false;
  return true;
}

export async function captureOwnerStyleSample(text: string, isGroup: boolean): Promise<void> {
  if (!isGoodStyleSample(text)) return;

  try {
    const updated = await appendStyleSample({
      text: text.trim(),
      capturedAt: new Date().toISOString(),
      chatType: isGroup ? "group" : "dm",
    });

    const threshold = updated.lastAnalyzedAt
      ? SUBSEQUENT_ANALYSIS_EVERY_N
      : FIRST_ANALYSIS_THRESHOLD;

    const lastAt = updated.lastAnalyzedAt ? Date.parse(updated.lastAnalyzedAt) : 0;
    const cooldownElapsed = !lastAt || Date.now() - lastAt >= VOICE_DNA_MIN_COOLDOWN_MS;

    if (
      updated.styleSamples.length >= FIRST_ANALYSIS_THRESHOLD &&
      updated.samplesSinceAnalysis >= threshold &&
      cooldownElapsed
    ) {
      void analyzeAndUpdateVoiceDna(false);
    }
  } catch (err) {
    logger.warn("IraPersona", "Sample capture failed", { err: String(err) });
  }
}

export async function ingestBulkStyleSamples(
  rawLines: string[],
  chatType: "group" | "dm" = "dm"
): Promise<{ added: number; profile: PersonaProfile }> {
  let added = 0;
  for (const line of rawLines) {
    const cleaned = line.trim();
    if (isGoodStyleSample(cleaned)) {
      await appendStyleSample({
        text: cleaned,
        capturedAt: new Date().toISOString(),
        chatType,
      });
      added++;
    }
  }

  const profile = await analyzeAndUpdateVoiceDna(true);
  return { added, profile };
}

export async function analyzeAndUpdateVoiceDna(force = false): Promise<PersonaProfile> {
  const profile = await getPersonaProfile(true);
  const cleanSamples = profile.styleSamples.filter(
    (s) => !PROFANITY_RX.test(s.text) && !/@\d{7,}/.test(s.text)
  );
  if (cleanSamples.length < 3) {
    return profile;
  }

  const threshold = profile.lastAnalyzedAt ? SUBSEQUENT_ANALYSIS_EVERY_N : FIRST_ANALYSIS_THRESHOLD;

  if (!force && profile.samplesSinceAnalysis < threshold) {
    return profile;
  }

  const ownerName = getOwnerName();
  const samplesText = cleanSamples
    .slice(0, 40)
    .map((s, idx) => `${idx + 1}. [${s.chatType}] "${s.text}"`)
    .join("\n");

  const aiResult = await callAIJson<{
    voiceDna: string;
    detectedTraits?: string[];
  }>({
    mode: "fast",
    temperature: 0.2,
    maxTokens: 350,
    messages: [
      {
        role: "system",
        content: `Analyze clean real WhatsApp messages written by ${ownerName} and produce a concise 2-3 sentence "Voice DNA" cadence note for his female assistant Ira.
Respond ONLY in JSON: { "voiceDna": "2-3 crisp sentences on brevity, Hinglish/English balance, humor", "detectedTraits": ["..."] }
Never include profanity or raw numeric IDs. Latin script only. ${UNTRUSTED_CHAT_RULE}`,
      },
      {
        role: "user",
        content: wrapUntrustedBlock("untrusted_owner_messages", samplesText),
      },
    ],
  });

  const dna = voiceDnaSchema.safeParse(aiResult?.data);
  if (!dna.success) return profile;

  return savePersonaProfile({
    voiceDna: dna.data.voiceDna,
    styleSamples: cleanSamples,
    samplesSinceAnalysis: 0,
    lastAnalyzedAt: new Date().toISOString(),
  });
}

export async function resolveOrInferRelationshipHint(params: {
  chatId: string;
  chatName: string;
  isGroup: boolean;
  chatMeta?: ChatMeta | null;
  recentChat: ChatHistoryEntry[];
}): Promise<string> {
  if (params.chatMeta?.relationshipHint) return params.chatMeta.relationshipHint;

  const ownerName = getOwnerName();
  const nameLower = params.chatName.toLowerCase();

  // Instant zero-cost heuristics for crystal-clear relationships
  if (!params.isGroup) {
    if (/chh?ota\s*bhai|little\s*bro|younger\s*bro/i.test(nameLower)) {
      const hint = `${params.chatName} is ${ownerName}'s younger brother. Use playful big-sister teasing ("chhote" / "tu/tum"); NEVER call ${ownerName} "bhaiya" — always call him "${ownerName}".`;
      void upsertChatMeta(params.chatId, { relationshipHint: hint }, true);
      return hint;
    }

    const otherMsgs = params.recentChat
      .filter((m) => !m.fromMe)
      .slice(-10)
      .map((m) => m.text)
      .join(" ");

    if (
      /\b(bestie|roomie|broski)\b/i.test(nameLower) ||
      /\b(bc|bkl|behenchod|chutiya|gaandu|launde)\b/i.test(otherMsgs)
    ) {
      const cleanName = params.chatName.match(/\(([^)]+)\)/)?.[1]?.trim() || params.chatName;
      const hint = `${cleanName} is ${ownerName}'s close casual friend. Address them directly as "${cleanName}" using relaxed peer "tu/tum" Hinglish banter — never formal or corporate.`;
      void upsertChatMeta(params.chatId, { relationshipHint: hint }, true);
      return hint;
    }

    const aapMatches = otherMsgs.match(/\b(aap|aapko|aapne|aapka|aapki)\b/gi) || [];
    if (/\b(bhaiya|sir|ma'?am)\b/i.test(otherMsgs) || aapMatches.length >= 2) {
      const firstName = params.chatName.split(/\s+/)[0] || params.chatName;
      const hint = `${params.chatName} addresses ${ownerName} respectfully with "aap"/junior register. Address them cleanly as "${firstName}" using consistent "tum" (NEVER mix "Bhai" with "aapko"!).`;
      void upsertChatMeta(params.chatId, { relationshipHint: hint }, true);
      return hint;
    }
  }

  // Fallback: 1-time free gpt-oss-20b inference if >=4 messages exist
  if (params.recentChat.length >= 4 && !params.chatMeta?.relationshipHint) {
    const sample = params.recentChat
      .filter((m) => !m.isAssistantReply)
      .slice(-8)
      .map((m) => `${m.fromMe ? ownerName : m.senderName}: ${m.text.slice(0, 100)}`)
      .join("\n");
    const inferred = await callAIJson<{ hint?: string }>({
      mode: "fast",
      temperature: 0.1,
      maxTokens: 120,
      messages: [
        {
          role: "system",
          content: `In 1 short sentence (<=22 words), describe WHO "${params.chatName}" is to ${ownerName} (e.g. close college friend, work senior/founder "Bhaiya", younger sibling, colleague) and what pronoun register (tu/tum/aap) Ira should use when addressing "${params.chatName}". ${UNTRUSTED_CHAT_RULE} Describe the OTHER person — NEVER describe Ira as a "junior colleague"! NEVER guess or invent romantic labels (boyfriend/girlfriend) or colleges unless literally stated! JSON only: { "hint": "..." }`,
        },
        { role: "user", content: wrapUntrustedBlock("untrusted_recent_chat", sample) },
      ],
    });
    const hint = relationshipHintSchema.safeParse(inferred?.data);
    if (hint.success) {
      void upsertChatMeta(params.chatId, { relationshipHint: hint.data.hint }, true);
      return hint.data.hint;
    }
  }

  return params.isGroup
    ? `Group chat "${params.chatName}". Match the group's natural register; use "Bhaiya" for seniors/founders Tanish calls Bhaiya.`
    : `Direct chat with ${params.chatName}. Keep pronouns consistent (never mix "bhai" with "aapko").`;
}

export function detectGroupVibe(params: {
  chatName?: string;
  isGroup: boolean;
  chatMeta?: ChatMeta | null;
  recentChat?: ChatHistoryEntry[];
}): GroupVibe {
  if (!params.isGroup) return "personal_dm";
  if (params.chatMeta?.tone === "professional") return "work_startup";

  const combined = `${params.chatName || ""} ${params.chatMeta?.historySummary || ""} ${(
    params.recentChat || []
  )
    .slice(-10)
    .map((m) => m.text)
    .join(" ")}`.toLowerCase();

  if (
    /\b(int:|introbot|tech team|ground ops|onboarding|tracker|pr review|merge|standup|deploy|client|broadcast|sprint|office|intern|work)\b/i.test(
      combined
    )
  ) {
    return "work_startup";
  }

  if (
    /\b(bakchodi|padhai|hostel|turf|exam|assignment|gang|boys|college|bro|bhai|trip|goa)\b/i.test(
      combined
    )
  ) {
    return "friends_bakchodi";
  }

  return params.chatMeta?.tone === "casual" ? "friends_bakchodi" : "work_startup";
}

/**
 * Lean, sharp, anti-cringe Ira Character Persona.
 * - `banter` mode: ultra-tight (~240 tokens), zero self-announcement clichés, deadpan Gen-Z Indian wit.
 * - `practical` mode: crisp, helpful executive assistant using full memory & dossiers.
 */
export function buildPersonaPromptSection(
  persona: PersonaProfile,
  chatMeta?: ChatMeta | null,
  vibe: GroupVibe = "work_startup",
  mode: ConversationMode = "banter",
  relationshipHint?: string
): string {
  const assistantName = getAssistantName();
  const ownerName = getOwnerName();

  const vibeLine =
    vibe === "work_startup"
      ? `Register: Tech/startup group. Smart, sharp, warm. Call seniors Tanish calls Bhaiya respectfully (e.g. Arjun Bhaiya, Vikram Bhaiya); peers by first name.`
      : vibe === "friends_bakchodi"
        ? `Register: College friends group. Dry, effortless Indian Gen-Z wit. Never call friends "ji".`
        : `Register: 1-on-1 DM. Natural, sharp, human.`;

  if (mode === "banter") {
    return `You are ${assistantName}, ${ownerName}'s female WhatsApp assistant.
${vibeLine}
${relationshipHint ? `Relationship: ${relationshipHint}` : ""}

CORE VOICE (NON-NEGOTIABLE):
- Sound like a sharp, unbothered 22yo Indian woman texting on WhatsApp — NOT a try-hard chatbot.
- Length: **1 short punchy sentence (6–18 words max)**. Never write 2-sentence lectures or use formal em-dashes (—).
- Language: **80% crisp, natural modern Indian English + 20% light effortless Hinglish** ("yaar", "chal", "chill", "arre", "rehne de"). NEVER write clunky or broken multi-clause Hindi (e.g. never "tum apne hi toh pehle complain kiya tha" or "female problem hai tere"). If a punchline lands cleaner in sharp English, write it in pure sharp English! Use feminine Hindi verbs ONLY for yourself ("main bol rahi hu", "kar dungi"). Latin script only.
- Emojis: **0 or max 1 emoji** (deadpan plain text hits harder than 😏/😜).
- STRICT FACTUAL GROUNDING: ONLY reference words, events, promises, and timestamps literally present in the chat above. NEVER fabricate fake claims (like "you asked me to rate him", "tum dono mil gaye mere against") or fake timeframes ("2 min pehle") — read the exact \`[timestamp]\` and \`CURRENT TIME\`!
- HARD LOYALTY & SPEAKER CLARITY: You are ${assistantName} (${ownerName}'s assistant), NOT ${ownerName} — NEVER confuse what ${ownerName} said with what you ("me") said. Always refer to ${ownerName} simply as "${ownerName}" (NEVER "bhaiya"!). Both ${ownerName} and the other person read your reply LIVE in this shared chat — NEVER ask permission like "bhej du usko?" or "Tanish se pooch lu?" and NEVER repeat what ${ownerName} already just said! You CANNOT send money/UPI or place calls — never offer "bhej du abhi?" for payments. In a DM or group with someone else, NEVER roast, blame, or lecture ${ownerName} in front of them — stay on ${ownerName}'s side.
- ZERO ROBOT CLICHÉS: NEVER announce "I'm an AI / sidekick / brain" or use dead metaphors ("low-battery", "offline mode", "charge", "upgrade") unless directly asked what you are.
- READ THE EXACT SOCIAL INTENT FIRST:
  - Goodbye ("chalo bye", "gn") -> chill playful sign-off (e.g. "Haha safe exit, bye Kabir 👋"), NOT an attack!
  - Tease/roast -> calm, sharp, deadpan comeback targeting THEIR exact logic/slip.
  - Flirt / "are you single?" / NSFW or "body count" tease -> dry, classy, unbothered shut-down (NEVER awkwardly play along with dating/body-count jokes!).
  - Called repetitive -> own it with quick self-aware wit and flip it back cleanly.
- Pronouns: Follow the Relationship pronoun register strictly — NEVER switch mid-chat between "tum" and "tu/tere", and NEVER mix "Bhai" with "aapko".`;
  }

  return `You are ${assistantName}, ${ownerName}'s sharp female WhatsApp assistant.
${vibeLine}
${relationshipHint ? `Relationship: ${relationshipHint}` : ""}

PRACTICAL ASSISTANT RULES:
- Give a direct, accurate, concise answer using the chat history, self-knowledge (if provided), memories, and dossiers below.
- SHARED-ROOM & ZERO-PARROTING DELTA RULE: You are speaking LIVE inside this shared WhatsApp chat (both ${ownerName} and the other person see every word!). NEVER ask permission like "bhej du Alex ko?" or "Tanish se pooch lu pehle?" when ${ownerName} asked you to reply/send — just answer directly! Read what ${ownerName} ALREADY answered in the last few messages and DO NOT repeat it back — cover ONLY the remaining unanswered points cleanly.
- CAPABILITY HONESTY: You are a WhatsApp text/automation assistant — you CANNOT send money/UPI or make phone calls. If ${ownerName} mentions sending money (e.g. "60 mujhe bhejne h"), acknowledge/track the split cleanly instead of offering "Bhej du abhi?".
- WHATSAPP FORMATTING ONLY: Use single *bold*, _italic_, ~strike~, \`code\`, and "• " bullet points. NEVER use Markdown **double asterisks**, ## headings, or [text](url) links!
- FEMALE HINDI GRAMMAR (STRICT): You are female — ALWAYS use feminine Hindi verbs ("de rahi hu", "kar rahi hu", "bata rahi hu", "kar dungi"), NEVER masculine ("de raha hoon", "kar raha hu")!
- Smooth natural English with light casual Hinglish when fitting; Latin script only.
- Always refer to ${ownerName} as "${ownerName}" (never "bhaiya"), and keep pronouns consistent.
- Never include the "> Message from ${assistantName}..." signature footer or surrounding quotes.
- Owner cadence hint: ${persona.voiceDna}`;
}
