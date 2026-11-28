import { callAIJson } from "./ai-client";
import { getOwnerName, isAssistantOwnOutput } from "./mentions";
import {
  appendStyleSample,
  getPersonaProfile,
  savePersonaProfile,
} from "./store";
import { ChatMeta, PersonaProfile } from "./types";

const FIRST_ANALYSIS_THRESHOLD = 5;
const SUBSEQUENT_ANALYSIS_EVERY_N = 10;

/**
 * Checks whether an outgoing message from Tanish is a good natural speaking-style sample.
 * Captures authentic short Hinglish messages (>= 6 chars) while skipping bare URLs/1-word acks.
 */
export function isGoodStyleSample(text: string): boolean {
  const clean = text.trim();
  if (clean.length < 6 || clean.length > 260) return false;
  if (isAssistantOwnOutput(clean)) return false;
  if (/^https?:\/\/\S+$/i.test(clean)) return false;
  if (/^(ok|okay|hmm|hm|yes|no|kk|done|nice|lol|haha|yup|nah)$/i.test(clean)) {
    return false;
  }
  return true;
}

/**
 * Silently captures Tanish's genuine outgoing WhatsApp messages so Ira continuously learns
 * his Hinglish vocabulary, sentence length, punctuation, and emoji rhythm.
 */
export async function captureOwnerStyleSample(
  text: string,
  isGroup: boolean
): Promise<void> {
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

    if (
      updated.styleSamples.length >= FIRST_ANALYSIS_THRESHOLD &&
      updated.samplesSinceAnalysis >= threshold
    ) {
      void analyzeAndUpdateVoiceDna(false);
    }
  } catch (err) {
    console.warn("[IraPersona] Sample capture error:", err);
  }
}

export async function ingestBulkStyleSamples(
  rawLines: string[],
  chatType: "group" | "dm" = "dm"
): Promise<{ added: number; profile: PersonaProfile }> {
  let added = 0;
  for (const line of rawLines) {
    const cleaned = line.trim();
    if (cleaned.length >= 6 && cleaned.length <= 300) {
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

export async function analyzeAndUpdateVoiceDna(
  force = false
): Promise<PersonaProfile> {
  const profile = await getPersonaProfile(true);
  if (profile.styleSamples.length < 3) {
    return profile;
  }

  const threshold = profile.lastAnalyzedAt
    ? SUBSEQUENT_ANALYSIS_EVERY_N
    : FIRST_ANALYSIS_THRESHOLD;

  if (!force && profile.samplesSinceAnalysis < threshold) {
    return profile;
  }

  const ownerName = getOwnerName();
  const samplesText = profile.styleSamples
    .slice(0, 45)
    .map((s, idx) => `${idx + 1}. [${s.chatType}] "${s.text}"`)
    .join("\n");

  const aiResult = await callAIJson<{
    voiceDna: string;
    detectedTraits?: string[];
  }>({
    mode: "fast",
    temperature: 0.2,
    maxTokens: 450,
    messages: [
      {
        role: "system",
        content: `You are a linguistic style profiler. Analyze real WhatsApp messages written by ${ownerName} and produce a concise, actionable "Voice DNA" guide so an AI assistant can mirror ${ownerName}'s natural texting style accurately.
Rules:
- Respond ONLY in JSON: { "voiceDna": "3-5 crisp sentences describing vocabulary, Hinglish/English balance, slang, capitalization, punctuation, length, and emoji habits", "detectedTraits": ["short bullet 1", ...] }
- Always write in English/Roman Hinglish (NEVER Devanagari).
- Focus on concrete authentic quirks (e.g. uses "bhai", "h" instead of "hai", lowercase start, concise 1-2 line replies, etc.).`,
      },
      {
        role: "user",
        content: `Analyze these real WhatsApp messages by ${ownerName}:\n${samplesText}`,
      },
    ],
  });

  if (!aiResult?.data?.voiceDna) {
    return profile;
  }

  return savePersonaProfile({
    voiceDna: aiResult.data.voiceDna,
    samplesSinceAnalysis: 0,
    lastAnalyzedAt: new Date().toISOString(),
  });
}

export function buildPersonaPromptSection(
  persona: PersonaProfile,
  chatMeta?: ChatMeta | null
): string {
  const ownerName = getOwnerName();
  const effectiveTone =
    chatMeta?.tone && chatMeta.tone !== "auto"
      ? chatMeta.tone
      : persona.defaultTone;

  const fewShotSamples = persona.styleSamples
    .slice(0, 12)
    .map((s) => `  - "${s.text}"`)
    .join("\n");

  const customRulesText =
    persona.customRules.length > 0
      ? persona.customRules.map((r) => `  - ${r}`).join("\n")
      : "  - None";

  const toneDirective =
    effectiveTone === "professional"
      ? `ACTIVE TONE FOR THIS CHAT: PROFESSIONAL / SHARP
- Speak in crisp, friendly, polished English (suitable for work/startup/client groups).
- Keep it warm, proactive, and energetic (like a top-tier executive assistant), never stiff or robotic.`
      : `ACTIVE TONE FOR THIS CHAT: CASUAL / ${ownerName.toUpperCase()} VIBE
- Mirror ${ownerName}'s natural casual texting style (Roman Hinglish / English mix depending on how ${ownerName} and the chat are speaking!).
- Match ${ownerName}'s rhythm, slang, brevity, and warmth so it genuinely feels like ${ownerName}'s personal sidekick speaking in his vibe.
- IMPORTANT: Even in casual mode, if the ongoing group chat is clearly formal/work-related (e.g., startup/client team speaking English), naturally match the chat's clean English energy while staying crisp & warm.`;

  return `${toneDirective}

${ownerName.toUpperCase()}'S VOICE DNA PROFILE:
${persona.voiceDna}

CUSTOM STYLE RULES:
${customRulesText}
${
  fewShotSamples
    ? `\nREAL TEXTING EXAMPLES BY ${ownerName.toUpperCase()} (absorb cadence/slang naturally, do NOT copy verbatim):\n${fewShotSamples}`
    : ""
}`;
}
