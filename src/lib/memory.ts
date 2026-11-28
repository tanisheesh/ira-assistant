import { callAIJson } from "./ai-client";
import { getOwnerName } from "./mentions";
import { listAllMemories, upsertMemoryNote } from "./store";
import { ChatHistoryEntry, MemoryCategory, MemoryNote } from "./types";

/**
 * Layer 3 Smart Scoped Memory Retriever:
 * Ranks memories by relevance instead of blindly grabbing the latest 8:
 * 1. Core `owner_profile` memories always get high priority.
 * 2. `chat_specific` memories matching the current `chatId` get boosted.
 * 3. `people` memories matching mentioned users or active speakers in recent chat get boosted.
 * 4. Keyword overlap with current command + recent chat context boosts relevant `general_notes`.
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
    .slice(-8)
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

    // 1. Always surface Owner Profile facts
    if (mem.category === "owner_profile") {
      score += 5;
    }

    // 2. Boost memories scoped to this exact group/DM
    if (mem.chatId && mem.chatId === params.chatId) {
      score += 6;
    }

    // 3. Boost memories about people mentioned or currently talking in this chat
    if (mem.category === "people" && mem.personName) {
      const pLower = mem.personName.toLowerCase();
      for (const active of activeNames) {
        if (active.includes(pLower) || pLower.includes(active)) {
          score += 7;
          break;
        }
      }
    }

    // 4. Keyword overlap across key, content, tags
    const hay = `${mem.key} ${mem.content} ${mem.tags.join(" ")} ${mem.personName || ""}`.toLowerCase();
    for (const tok of tokenSet) {
      if (hay.includes(tok)) {
        score += 3;
      }
    }

    // Slight recency bonus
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
 * Layer 2 Async Background Auto-Memory Extractor:
 * Runs fire-and-forget AFTER Ira replies (adds 0ms latency to replies!) using `openai/gpt-oss-20b`.
 * Silently extracts durable long-term facts about Tanish, people, plans, or group decisions.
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
    .slice(0, 25)
    .map((m) => `- [${m.category}] ${m.key}: ${m.content}`)
    .join("\n");

  const chatSnippet = params.recentChat
    .slice(-8)
    .map((m) => `${m.senderName}: ${m.text}`)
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
        content: `You are a silent long-term memory extractor for ${ownerName}'s personal AI assistant.
Extract ONLY genuinely useful, durable facts worth remembering long-term (e.g. ${ownerName}'s schedules/exams/travel/preferences, people's roles/contact details, project decisions, recurring habits).
Do NOT save trivial small talk, one-off greetings, or facts already present in EXISTING MEMORIES.
Respond ONLY with JSON:
{
  "memories": [
    {
      "category": "owner_profile" | "people" | "chat_specific" | "general_notes",
      "key": "short_unique_label",
      "content": "concise factual statement in English/Roman Hinglish",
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

RECENT CONTEXT:
${chatSnippet || "(none)"}

${ownerName}'S LATEST MESSAGE:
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
