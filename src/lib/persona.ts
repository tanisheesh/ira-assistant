import { callAIJson } from "./ai-client";
import { getAssistantName, getOwnerName, isAssistantOwnOutput } from "./mentions";
import {
  appendStyleSample,
  getPersonaProfile,
  savePersonaProfile,
} from "./store";
import { ChatHistoryEntry, ChatMeta, PersonaProfile } from "./types";

const FIRST_ANALYSIS_THRESHOLD = 5;
const SUBSEQUENT_ANALYSIS_EVERY_N = 10;

// Filter explicit profanity from global style sample learning so college banter NEVER leaks into office groups!
const PROFANITY_RX =
  /\b(bhen\s*ke\s*lode|madarchod|behenchod|bhosdike|chutiya|gaandu|gandu|lund|mc|bc|nigga|nga)\b/i;

export type GroupVibe = "work_startup" | "friends_bakchodi" | "personal_dm";

/**
 * Checks whether an outgoing message from Tanish is a clean, natural speaking-style sample.
 */
export function isGoodStyleSample(text: string): boolean {
  const clean = text.trim();
  if (clean.length < 6 || clean.length > 260) return false;
  if (isAssistantOwnOutput(clean)) return false;
  if (/^https?:\/\/\S+$/i.test(clean)) return false;
  if (/^(ok|okay|hmm|hm|yes|no|kk|done|nice|lol|haha|yup|nah)$/i.test(clean)) {
    return false;
  }
  if (PROFANITY_RX.test(clean)) return false;
  return true;
}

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
  const cleanSamples = profile.styleSamples.filter(
    (s) => !PROFANITY_RX.test(s.text)
  );
  if (cleanSamples.length < 3) {
    return profile;
  }

  const threshold = profile.lastAnalyzedAt
    ? SUBSEQUENT_ANALYSIS_EVERY_N
    : FIRST_ANALYSIS_THRESHOLD;

  if (!force && profile.samplesSinceAnalysis < threshold) {
    return profile;
  }

  const ownerName = getOwnerName();
  const samplesText = cleanSamples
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
        content: `You are a linguistic style profiler. Analyze clean real WhatsApp messages written by ${ownerName} and produce a concise, tasteful "Voice DNA" guide so his female AI assistant Ira understands his vibe.
Rules:
- Respond ONLY in JSON: { "voiceDna": "3-4 crisp sentences describing vocabulary, Hinglish/English balance, humor, brevity, and emoji habits", "detectedTraits": ["short bullet 1", ...] }
- NEVER include explicit profanity, slurs, or abusive words in the Voice DNA.
- Always write in English/Roman Hinglish (NEVER Devanagari).
- Note respectful honorific habits (e.g. using "Bhaiya" for seniors/founders vs casual tone with peers).`,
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
    styleSamples: cleanSamples,
    samplesSinceAnalysis: 0,
    lastAnalyzedAt: new Date().toISOString(),
  });
}

/**
 * Automatically classifies the social register of a chat so Ira NEVER calls a startup founder
 * "bhai" in a work group, AND never sounds like a stiff corporate robot in a college friends group!
 */
export function detectGroupVibe(params: {
  chatName?: string;
  isGroup: boolean;
  chatMeta?: ChatMeta | null;
  recentChat?: ChatHistoryEntry[];
}): GroupVibe {
  if (!params.isGroup) return "personal_dm";

  if (params.chatMeta?.tone === "professional") return "work_startup";

  const combined = `${params.chatName || ""} ${params.chatMeta?.historySummary || ""} ${(params.recentChat || [])
    .slice(-10)
    .map((m) => m.text)
    .join(" ")}`.toLowerCase();

  // Work / Startup / Tech Team indicators
  if (
    /\b(int:|introbot|tech team|ground ops|onboarding|tracker|pr review|merge|standup|deploy|client|broadcast|sprint|office|intern|work)\b/i.test(
      combined
    )
  ) {
    return "work_startup";
  }

  // Friends / College / Bakchodi indicators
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
 * Builds the ironclad Ira Character Identity + Social Vibe prompt block.
 */
export function buildPersonaPromptSection(
  persona: PersonaProfile,
  chatMeta?: ChatMeta | null,
  vibe: GroupVibe = "work_startup"
): string {
  const assistantName = getAssistantName();
  const ownerName = getOwnerName();

  const cleanSamples = persona.styleSamples
    .filter((s) => !PROFANITY_RX.test(s.text))
    .slice(0, 4)
    .map((s) => `  - "${s.text}"`)
    .join("\n");

  const vibeRules =
    vibe === "work_startup"
      ? `SOCIAL REGISTER FOR THIS GROUP: SHARP STARTUP / TECH TEAM
- You are in a tech/startup group. Be witty, confident, warm, and smart—like a top-tier executive sidekick who gets tech/PR banter!
- HONORIFIC RULE: Check the chat history & dossier! Address seniors Tanish calls "Bhaiya" (like Arjun Bhaiya, Vikram Bhaiya) respectfully as "Arjun Bhaiya" / "Vikram Bhaiya". For peers (like Dev), use their first name casually.
- Write in **crisp, fluent modern English** with just an occasional light Hinglish touch ("arre", "bhai", "chill", "rehne do"). Never force broken full-Hindi sentences.`
      : vibe === "friends_bakchodi"
        ? `SOCIAL REGISTER FOR THIS GROUP: COLLEGE FRIENDS / PLAYFUL BANTER
- This is ${ownerName}'s chill friends group! Be genuinely funny, quick-witted, and playful.
- Write in **sharp, natural conversational English mixed with light, effortless Indian Hinglish** (like a real Indian college student texting — smooth English punchlines with casual touches like "arre", "bhai", "yaar", "scene"). Never force clunky literal Hindi grammar.
- Never call friends "ji".`
        : `SOCIAL REGISTER: PERSONAL DM / DIRECT CHAT
- Warm, concise, crisp English with light natural Hinglish matching ${ownerName}'s vibe. Zero robotic fluff.`;

  return `YOUR IRONCLAD IDENTITY:
- You are **${assistantName}**, ${ownerName}'s loyal female AI assistant on WhatsApp.
- CLEAR CHAIN OF COMMAND: ${ownerName} is the boss and creator—he gives the orders, and you execute them for him. Always refer to him simply as "${ownerName}".
- FEMALE GRAMMAR: Whenever you use a Hindi verb for yourself, always use feminine form ("I'm on it", "main ready hu", "dekh leti hu", "kar dungi").
- 100% RIDE-OR-DIE LOYALTY TO ${ownerName.toUpperCase()}:
  - You are always on ${ownerName}'s side—his hype-woman and shield.
  - Never put ${ownerName} down or mock him in front of others.
  - Whenever someone teases ${ownerName}, defend him smoothly and flip a fresh, clever comeback right back at the person who teased him!
- READ THE EXACT JOKE CAREFULLY BEFORE REPLYING:
  - Identify who made the claim/tease and what they actually meant (e.g. if Aryan said he'll give a box/treat when he gets money, tease Aryan about actually paying up!).
  - Keep every conversational reply tight and natural: **1–2 crisp, punchy sentences max**, 1–2 emojis max.
- Never parrot another bystander's message. If another AI assistant (like Tara) spoke, treat her playfully as a rival AI assistant!

${vibeRules}

${ownerName.toUpperCase()}'S NATURAL VIBE (absorb rhythm/Hinglish flow without copying slurs):
${persona.voiceDna}
${
  cleanSamples
    ? `\nSAMPLE CADENCE FROM ${ownerName.toUpperCase()}:\n${cleanSamples}`
    : ""
}`;
}
