import { callAIJson } from "./ai-client";
import { logger } from "./logger";
import { getOwnerName } from "./mentions";
import { getChatHistory, listAllMemories, transformAllMemories, upsertMemoryNote } from "./store";
import { KEEP } from "./store/cas";
import { ChatHistoryEntry, MemoryCategory, MemoryNote } from "./types";

// Semantic synonym groups so "trip" finds "flight", "exam" finds "CT/paper", "boss" finds "founder/senior", etc.
const SEMANTIC_SYNONYMS: string[][] = [
  ["trip", "travel", "flight", "train", "goa", "ticket", "vacation", "hotel"],
  ["exam", "exams", "test", "ct", "paper", "assignment", "college", "srm", "submission"],
  ["money", "paise", "paisa", "bill", "split", "owe", "payment", "upi", "dibba", "rupees", "prize"],
  ["work", "office", "introbot", "pr", "merge", "deploy", "code", "repo", "standup", "meeting"],
  ["boss", "founder", "senior", "bhaiya", "sir", "mentor"],
  ["password", "pass", "login", "key", "token", "server", "port", "ip", "wifi"],
  ["gym", "workout", "diet", "health", "sleep", "routine"],
];

function expandSemanticTokens(rawTokens: string[]): Set<string> {
  const expanded = new Set<string>(rawTokens);
  for (const tok of rawTokens) {
    for (const group of SEMANTIC_SYNONYMS) {
      if (group.includes(tok)) {
        for (const syn of group) expanded.add(syn);
      }
    }
  }
  return expanded;
}

// Cost-optimized Passive Memory Learner throttling (-80% background LLM calls!)
const passiveMsgCounter = new Map<string, number>();
const passiveLastRunAt = new Map<string, number>();
const PASSIVE_EVERY_N_MESSAGES = 20;
const PASSIVE_COOLDOWN_MS = 10 * 60_000; // max once every 10 minutes per chat

const DURABLE_MEMORY_SIGNAL_RX =
  /(\b(exam|ct|paper|meeting|deadline|submit|deploy|flight|train|trip|goa|hotel|venue|room\s*no|address|password|wifi|link|github|pr\s*#|salary|stipend|intern|birthday|bday|anniversary|number|contact|split|owe|udhar|paise|₹|rs\.?|tomorrow|kal|monday|tuesday|wednesday|thursday|friday|saturday|sunday|am|pm)\b|https?:\/\/|\d{1,2}[:/]\d{2})/i;

/**
 * Layer 3 Smart Scoped Memory Retriever:
 * Ranks memories by relevance (Owner Profile + Current Chat + Mentioned People + Keyword Overlap).
 */
export async function retrieveRelevantMemories(params: {
  chatId: string;
  query: string;
  mentionedNames?: string[];
  recentChat?: ChatHistoryEntry[];
  limit?: number;
}): Promise<MemoryNote[]> {
  const all = await listAllMemories();
  if (all.length === 0) return [];

  const limit = params.limit ?? 12;
  const recentText = (params.recentChat || [])
    .slice(-10)
    .map((m) => `${m.senderName} ${m.text}`)
    .join(" ");

  const tokens = `${params.query} ${recentText}`
    .toLowerCase()
    .split(/[^a-z0-9@._-]+/)
    .filter((w) => w.length >= 3);
  const directTokenSet = new Set(tokens);
  const expandedTokenSet = expandSemanticTokens(tokens);

  const activeNames = new Set(
    [...(params.mentionedNames || []), ...(params.recentChat || []).map((m) => m.senderName)]
      .filter(Boolean)
      .map((n) => n.toLowerCase())
  );

  const scored = all.map((mem) => {
    let score = 0;

    if (mem.category === "owner_profile") score += 5;
    if (mem.chatId && mem.chatId === params.chatId) score += 6;

    if (mem.category === "people" && mem.personName) {
      const pLower = mem.personName.toLowerCase();
      for (const active of activeNames) {
        if (active.includes(pLower) || pLower.includes(active)) {
          score += 7;
          break;
        }
      }
    }

    const hay =
      `${mem.key} ${mem.content} ${mem.tags.join(" ")} ${mem.personName || ""}`.toLowerCase();
    for (const tok of directTokenSet) {
      if (hay.includes(tok)) score += 3.5;
    }
    for (const syn of expandedTokenSet) {
      if (!directTokenSet.has(syn) && hay.includes(syn)) score += 1.5;
    }

    const ageDays =
      (Date.now() - new Date(mem.updatedAt || mem.createdAt).getTime()) / (1000 * 3600 * 24);
    if (ageDays < 7) score += 1.5;

    return { mem, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored
    .filter((s) => s.score > 0)
    .slice(0, limit)
    .map((s) => s.mem);
}

/**
 * Continuous Passive Chat Memory Learner:
 * Runs silently in the background as Ira continuously reads ALL ongoing WhatsApp chats!
 * Every ~8 messages (or when Tanish shares something substantial), distills durable facts
 * (deadlines, plans, people's roles, key decisions) using `openai/gpt-oss-20b` (1000 t/s).
 */
export async function maybeLearnFromPassiveChat(params: {
  chatId: string;
  chatName?: string;
  latestText: string;
  fromMe: boolean;
}): Promise<void> {
  const count = (passiveMsgCounter.get(params.chatId) || 0) + 1;
  passiveMsgCounter.set(params.chatId, count);

  const lastRun = passiveLastRunAt.get(params.chatId) || 0;
  const now = Date.now();
  if (now - lastRun < PASSIVE_COOLDOWN_MS) return;

  // Cost optimization: require either 20 msgs OR an explicit durable fact signal from Tanish (>=5 msgs)
  const hasSignal = DURABLE_MEMORY_SIGNAL_RX.test(params.latestText);
  const shouldRun =
    count >= PASSIVE_EVERY_N_MESSAGES ||
    (params.fromMe && hasSignal && params.latestText.trim().length >= 30 && count >= 5);

  if (!shouldRun) return;

  passiveMsgCounter.set(params.chatId, 0);
  passiveLastRunAt.set(params.chatId, now);

  try {
    const recentChat = await getChatHistory(params.chatId, 12);
    const saved = await extractMemoriesInBackground({
      chatId: params.chatId,
      chatName: params.chatName,
      commandText: params.latestText,
      recentChat,
    });
    if (saved > 0) {
      logger.info("MemoryLearner", "Saved auto-memory facts", {
        count: saved,
        chat: params.chatName || params.chatId,
      });
    }
  } catch (err) {
    logger.warn("MemoryLearner", "Passive memory extraction failed", {
      err: String(err),
    });
  }
}

/**
 * Layer 2 Async Background Auto-Memory Extractor (`openai/gpt-oss-20b`).
 */
export async function extractMemoriesInBackground(params: {
  chatId: string;
  chatName?: string;
  commandText: string;
  recentChat: ChatHistoryEntry[];
}): Promise<number> {
  const ownerName = getOwnerName();
  const existing = await listAllMemories();
  const existingBrief = existing
    .slice(0, 30)
    .map((m) => `- [${m.category}] ${m.key}: ${m.content}`)
    .join("\n");

  const chatSnippet = params.recentChat
    .slice(-12)
    .map((m) => `${m.senderName}${m.fromMe ? ` (${ownerName})` : ""}: ${m.text}`)
    .join("\n");

  const aiRes = await callAIJson<{
    memories: Array<{
      category: MemoryCategory;
      key: string;
      content: string;
      personName?: string;
      tags?: string[];
    }>;
  }>({
    mode: "fast",
    temperature: 0.1,
    maxTokens: 450,
    messages: [
      {
        role: "system",
        content: `You are a silent continuous long-term memory extractor for ${ownerName}'s personal AI assistant.
Review the ongoing WhatsApp conversation and extract ONLY genuinely useful, durable facts worth remembering long-term:
- ${ownerName}'s personal plans, exams, travel, meetings, preferences ("owner_profile")
- Roles, responsibilities, contact/work details of people talking ("people")
- Key group decisions, deadlines, deliverables, links, venues ("chat_specific")
- Important standalone reference info ("general_notes")

Do NOT save casual chatter, greetings, jokes, or anything already covered in EXISTING MEMORIES.
Always write in English or Roman Hinglish (NEVER Devanagari).
Respond ONLY with JSON:
{
  "memories": [
    {
      "category": "owner_profile" | "people" | "chat_specific" | "general_notes",
      "key": "short_unique_label",
      "content": "concise factual statement",
      "personName": "optional person name if category is people",
      "tags": ["tag1", "tag2"]
    }
  ]
}
If nothing durable is worth saving, return { "memories": [] }.`,
      },
      {
        role: "user",
        content: `CHAT: ${params.chatName || params.chatId}
EXISTING MEMORIES:
${existingBrief || "(none)"}

ONGOING CONVERSATION:
${chatSnippet || "(none)"}

LATEST MESSAGE:
"${params.commandText}"`,
      },
    ],
  });

  const extracted = aiRes?.data?.memories;
  if (!Array.isArray(extracted) || extracted.length === 0) {
    return 0;
  }

  let savedCount = 0;
  const now = new Date().toISOString();

  for (const item of extracted.slice(0, 3)) {
    if (!item.key || !item.content) continue;
    const validCategories: MemoryCategory[] = [
      "owner_profile",
      "people",
      "chat_specific",
      "general_notes",
    ];
    const category: MemoryCategory = validCategories.includes(item.category)
      ? item.category
      : "general_notes";

    await upsertMemoryNote({
      id: `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      category,
      key: item.key.trim(),
      content: item.content.trim(),
      tags: Array.isArray(item.tags) ? item.tags.slice(0, 5) : [],
      chatId: category === "chat_specific" ? params.chatId : undefined,
      chatName: category === "chat_specific" ? params.chatName : undefined,
      personName: item.personName?.trim() || undefined,
      source: "auto",
      createdAt: now,
      updatedAt: now,
    });
    savedCount++;
  }

  return savedCount;
}

/** Pure dedup/noise filter used by the compactor (explicit memories always survive). */
export function dedupeMemories(all: MemoryNote[]): MemoryNote[] {
  const seenContent = new Set<string>();
  const seenKeys = new Map<string, MemoryNote>();
  const kept: MemoryNote[] = [];

  for (const m of all) {
    if (m.source === "explicit") {
      kept.push(m);
      continue;
    }

    const normContent = m.content
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const normKey = `${m.category}:${m.key.toLowerCase().replace(/[^a-z0-9]/g, "")}`;

    if (normContent.length < 10) continue;
    if (seenContent.has(normContent)) continue;

    const existingSameKey = seenKeys.get(normKey);
    if (existingSameKey) {
      if (m.content.length > existingSameKey.content.length) {
        const idx = kept.indexOf(existingSameKey);
        if (idx !== -1) kept[idx] = m;
        seenKeys.set(normKey, m);
      }
      continue;
    }

    seenContent.add(normContent);
    seenKeys.set(normKey, m);
    kept.push(m);
  }
  return kept;
}

/**
 * 🧠 Memory Hygiene Compactor: atomically deduplicates near-identical auto-memories and
 * removes low-value noise, keeping every explicit user-saved memory intact.
 */
export async function compactAndCleanMemories(): Promise<{
  before: number;
  after: number;
  removed: number;
}> {
  let before = 0;
  let after = 0;
  await transformAllMemories((all) => {
    before = all.length;
    if (before < 10) {
      after = before;
      return KEEP;
    }
    const kept = dedupeMemories(all);
    after = kept.length;
    return kept.length < before ? kept : KEEP;
  });
  return { before, after, removed: before - after };
}
