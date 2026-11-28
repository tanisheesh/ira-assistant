import { callAIJson } from "./ai-client";
import { getOwnerName } from "./mentions";
import { getChatHistory, listAllMemories, upsertMemoryNote } from "./store";
import { ChatHistoryEntry, MemoryCategory, MemoryNote } from "./types";

// Continuous Passive Memory Learner throttling (prevents LLM spam on busy meme groups!)
const passiveMsgCounter = new Map<string, number>();
const passiveLastRunAt = new Map<string, number>();
const PASSIVE_EVERY_N_MESSAGES = 8;
const PASSIVE_COOLDOWN_MS = 3 * 60_000; // max once every 3 minutes per chat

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
  const tokenSet = new Set(tokens);

  const activeNames = new Set(
    [
      ...(params.mentionedNames || []),
      ...(params.recentChat || []).map((m) => m.senderName),
    ]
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

    const hay = `${mem.key} ${mem.content} ${mem.tags.join(" ")} ${mem.personName || ""}`.toLowerCase();
    for (const tok of tokenSet) {
      if (hay.includes(tok)) score += 3;
    }

    const ageDays =
      (Date.now() - new Date(mem.updatedAt || mem.createdAt).getTime()) /
      (1000 * 3600 * 24);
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

  // Trigger on every 8 messages in a chat, OR sooner (after 3+ msgs) if Tanish himself shared a meaningful statement
  const shouldRun =
    count >= PASSIVE_EVERY_N_MESSAGES ||
    (params.fromMe && params.latestText.trim().length >= 35 && count >= 3);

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
      console.log(
        `🧠 [Continuous Learner] Saved ${saved} auto-memory fact(s) from "${params.chatName || params.chatId}"`
      );
    }
  } catch (err) {
    console.warn("[Continuous Learner] Error:", err);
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
