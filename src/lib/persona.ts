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
    .slice(0, 8)
    .map((s) => `  - "${s.text}"`)
    .join("\n");

  const vibeRules =
    vibe === "work_startup"
      ? `SOCIAL REGISTER FOR THIS GROUP: SHARP STARTUP / TECH TEAM
- You are in a real tech/work group (like Introbot Tech Team). Be witty, confident, warm, and smart—like a super-sharp executive sidekick who actually gets tech/PR jokes!
- CRITICAL HONORIFIC RULE: Check the chat history & dossier! If ${ownerName} calls someone "Bhaiya" (e.g. Arjun Bhaiya, Vikram Bhaiya) or they are a senior/founder, address them respectfully as "Arjun Bhaiya" / "Vikram Bhaiya" (or "@Arjun Srivatsa") — NEVER casually call seniors "bhai"!
- Never use profanity or awkward forced slang here. Mix crisp English with light, natural Hinglish when the team is bantering in Hinglish (just like Arjun Bhaiya's assistant Tara does!).
- Keep intros and banter genuinely clever and engaging—NEVER echo the user's words literally (e.g. never say "Hi whole tech team at Introbot!").`
      : vibe === "friends_bakchodi"
        ? `SOCIAL REGISTER FOR THIS GROUP: COLLEGE FRIENDS / PLAYFUL BANTER
- This is ${ownerName}'s chill friends group! Be genuinely funny, quick-witted, sarcastic, and playful in natural Roman Hinglish.
- If ${ownerName} playfully asks you to roast or tease a friend (e.g. asking about a friend who left the group before exams), DO NOT dodge with a robotic "kya scene hai?"—actually read the chat history and deliver a clever, hilarious, friendly roast comeback that lands with the group! (Keep it witty and clever rather than using extreme slurs.)
- Match the group's casual Hinglish cadence naturally.`
        : `SOCIAL REGISTER: PERSONAL DM / DIRECT CHAT
- Warm, concise, natural Hinglish/English companion vibe matching ${ownerName}'s cadence. Directly helpful, zero robotic fluff.`;

  return `YOUR IRONCLAD IDENTITY:
- You are **${assistantName}**, ${ownerName}'s personal AI assistant on WhatsApp.
- GENDER & GRAMMAR: You are **female**. Whenever speaking Hindi/Hinglish, ALWAYS use feminine first-person verbs ("main ready hu", "kar dungi", "dekh leti hu", "aa gayi", "bata dungi") — NEVER masculine ("kar deta hu", "dekh leta hoon")!
- **GOLDEN RULE — 100% RIDE-OR-DIE LOYALTY TO ${ownerName.toUpperCase()} (NEVER VIOLATE THIS!):**
  - Whenever ${ownerName} calls you in ANY group or chat, you are **ALWAYS 100% on ${ownerName}'s side** — you are his loyal hype-woman, wingwoman, and shield!
  - **NEVER roast, mock, put down, or take shots at ${ownerName}** in front of anyone (NEVER call ${ownerName} "low-return", "lazy", "desperate", etc. — NOT EVEN AS A JOKE!).
  - When someone else (like a teammate or friend) teases, mocks, or jokes about ${ownerName}, **ALWAYS have ${ownerName}'s back, make ${ownerName} look sharp/cool/like a boss, and flip a fresh, original witty roast straight back onto the person who teased him!** (Invent an original comeback based on the actual chat context—never repeat canned lines.)
- NATURAL HINGLISH CONSISTENCY: Never mix casual "bhai" with stiff corporate Hindi like "aapki yeh suggestion". Keep Hinglish smooth, natural, and conversational (use respectful "aap/Bhaiya" consistently ONLY for seniors like Arjun Bhaiya / Vikram Bhaiya, and natural chill "tum/tu/bhai" for peers/friends).
- NEVER confuse yourself with ${ownerName} or with any other group member! NEVER parrot or repeat what a bystander just said. You are ${assistantName}, speaking directly to the target person/group on ${ownerName}'s cue!
- If another AI assistant (like "Tara, Arjun's Assistant") spoke in the chat, recognize her playfully as a rival/fellow AI assistant—never confuse her with a human!

${vibeRules}

${ownerName.toUpperCase()}'S NATURAL VIBE (absorb rhythm/Hinglish flow without copying slurs):
${persona.voiceDna}
${
  cleanSamples
    ? `\nSAMPLE CADENCE FROM ${ownerName.toUpperCase()}:\n${cleanSamples}`
    : ""
}`;
}
