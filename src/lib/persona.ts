import { callAIJson } from "./ai-client";
import { relationshipHintSchema, UNTRUSTED_CHAT_RULE, voiceDnaSchema } from "./ai/llm-json-schemas";
import { wrapUntrustedBlock } from "./brain/schemas";
import { logger } from "./logger";
import { getOwnerName, isAssistantOwnOutput } from "./mentions";
import { appendStyleSample, getPersonaProfile, savePersonaProfile, upsertChatMeta } from "./store";
import { ChatHistoryEntry, ChatMeta, PersonaProfile } from "./types";

export { buildPersonaPromptSection, detectGroupVibe } from "./persona-prompt";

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
