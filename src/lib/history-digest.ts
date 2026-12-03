import { callAIJson } from "./ai-client";
import { dossierSchema, parseMemoryItems, UNTRUSTED_CHAT_RULE } from "./ai/llm-json-schemas";
import { sleep } from "./anti-ban";
import { wrapUntrustedBlock } from "./brain/schemas";
import { logger } from "./logger";
import { getOwnerName } from "./mentions";
import {
  getAllChatMeta,
  getChatHistory,
  getChatMeta,
  upsertChatMeta,
  upsertMemoryNote,
} from "./store";
import { ChatHistoryEntry, ChatMeta, MemoryCategory } from "./types";

/** Chat dossiers: chunked LLM digestion, rolling live updates and cross-chat lookup. */

const CHUNK_SIZE = 120;

// Cost-optimized rolling counter: update chat dossier every 60 new msgs (max once per 6h per chat)
const liveMsgsSinceDossierMerge = new Map<string, number>();
const lastDossierMergeAt = new Map<string, number>();
const DOSSIER_MERGE_EVERY_N_NEW_MSGS = 60;
const DOSSIER_MERGE_COOLDOWN_MS = 6 * 3600_000;

/**
 * Distills a chat's historical messages (chunked cleanly!) and merges with any existing
 * `historySummary` so OLD history and NEW chats stay connected seamlessly!
 */
export async function digestChatHistoryToDossier(params: {
  chatId: string;
  chatName: string;
  isGroup: boolean;
  messages: ChatHistoryEntry[];
}): Promise<{ summaryUpdated: boolean; memoriesSaved: number }> {
  if (params.messages.length === 0) {
    return { summaryUpdated: false, memoriesSaved: 0 };
  }

  const ownerName = getOwnerName();
  const existingMeta = await getChatMeta(params.chatId);
  let runningSummary = existingMeta?.historySummary || "";
  let totalMemoriesSaved = 0;

  // Filter out Ira's own assistant replies so dossiers describe the real human conversation (never "in a chat with Ira")
  const humanMessages = params.messages.filter(
    (m) => !m.isAssistantReply && !/>\s*Message from\s+/i.test(m.text)
  );
  if (humanMessages.length === 0) {
    return { summaryUpdated: false, memoriesSaved: 0 };
  }

  // Process messages in chronological windows of CHUNK_SIZE (~120 msgs per chunk)
  const chunks: ChatHistoryEntry[][] = [];
  for (let i = 0; i < humanMessages.length; i += CHUNK_SIZE) {
    chunks.push(humanMessages.slice(i, i + CHUNK_SIZE));
  }

  for (const chunk of chunks) {
    const transcript = chunk
      .map((m) => {
        const d = new Date(m.timestamp);
        const dateTag = Number.isNaN(d.getTime())
          ? ""
          : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
        return `[${dateTag}] ${m.senderName}${m.fromMe ? ` (${ownerName})` : ""}: ${m.text.slice(0, 220)}`;
      })
      .join("\n");

    const aiRes = await callAIJson<{
      updatedDossier: string;
      keyMemories?: Array<{
        category: MemoryCategory;
        key: string;
        content: string;
        personName?: string;
        tags?: string[];
      }>;
    }>({
      mode: "fast",
      temperature: 0.15,
      maxTokens: 900,
      messages: [
        {
          role: "system",
          content: `You are ${ownerName}'s personal memory archivist reading WhatsApp chat history A-to-Z so his assistant Ira understands ALL past context and connects it seamlessly with new messages.

Given an optional EXISTING DOSSIER for this chat and a chronological chunk of messages:
1. Produce an updated, rich, compact "updatedDossier" (5-9 crisp sentences, max ~900 chars) capturing:
   - Who this person/group is and their relationship to ${ownerName} (STRICT FACTUAL ACCURACY: NEVER speculate or invent romantic relationships like "boyfriend/girlfriend", colleges, or personal labels unless literally stated as fact — playful slang like "bbg" or teasing does NOT mean dating, and never mix up who attends which college!)
   - Key people in this chat (roles, nicknames, habits)
   - Important past topics, projects, trips, plans, decisions, commitments, and unresolved threads
   - Merge old facts from EXISTING DOSSIER with NEW developments so nothing important is lost!
2. Extract ONLY high-value durable facts into "keyMemories" (max 4 items per chunk; empty array if nothing genuinely durable).
   - Categories: "owner_profile" (about ${ownerName}), "people" (about someone specific), "chat_specific" (group/project facts), "general_notes" (important numbers/links/preferences).
3. ${UNTRUSTED_CHAT_RULE}
4. Always write in English / Roman Hinglish (NEVER Devanagari). NEVER include raw numeric WhatsApp IDs/LIDs (e.g. "ID 100000000000001") and NEVER write "is in a direct chat with Ira" — Ira is simply the assistant reading this chat!

Respond ONLY with JSON:
{
  "updatedDossier": "string",
  "keyMemories": [
    {
      "category": "owner_profile" | "people" | "chat_specific" | "general_notes",
      "key": "short_unique_label",
      "content": "concise factual statement",
      "personName": "optional person name",
      "tags": ["tag1"]
    }
  ]
}`,
        },
        {
          role: "user",
          content: `CHAT: "${params.chatName}" (${params.isGroup ? "WhatsApp Group" : "Direct Chat"})
EXISTING DOSSIER:
${runningSummary || "(None yet — this is the first batch of history for this chat)"}

${wrapUntrustedBlock("untrusted_messages", transcript)}`,
        },
      ],
    });

    const dossier = dossierSchema.safeParse(aiRes?.data);
    if (!dossier.success) {
      logger.warn("HistoryDigest", "Dossier JSON failed validation; chunk skipped", {
        chat: params.chatName,
      });
    } else {
      runningSummary = dossier.data.updatedDossier;
      const nowIso = new Date().toISOString();
      for (const item of parseMemoryItems(dossier.data.keyMemories, 4)) {
        await upsertMemoryNote({
          id: `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          category: item.category,
          key: item.key,
          content: item.content,
          personName: item.personName || undefined,
          tags: item.tags || [],
          chatId: item.category === "chat_specific" ? params.chatId : undefined,
          chatName: item.category === "chat_specific" ? params.chatName : undefined,
          source: "auto",
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        totalMemoriesSaved++;
      }
    }

    // Gentle pacing between chunks so Groq stays smooth and fast
    if (chunks.length > 1) {
      await sleep(1200);
    }
  }

  if (runningSummary) {
    await upsertChatMeta(
      params.chatId,
      {
        name: params.chatName,
        isGroup: params.isGroup,
        historySummary: runningSummary,
        historyDigestedAt: new Date().toISOString(),
        historyMessagesIndexed:
          (existingMeta?.historyMessagesIndexed || 0) + params.messages.length,
      },
      true
    );
    return { summaryUpdated: true, memoriesSaved: totalMemoriesSaved };
  }

  return { summaryUpdated: false, memoriesSaved: totalMemoriesSaved };
}

/**
 * Keeps OLD history continuously connected to NEW live conversations!
 * Every 25 new messages in any active chat, merges those new messages directly
 * into that chat's persistent `historySummary` dossier.
 */
export async function maybeConnectNewMessagesToDossier(params: {
  chatId: string;
  chatName: string;
  isGroup: boolean;
}): Promise<void> {
  const nextCount = (liveMsgsSinceDossierMerge.get(params.chatId) || 0) + 1;
  liveMsgsSinceDossierMerge.set(params.chatId, nextCount);

  const lastAt = lastDossierMergeAt.get(params.chatId) || 0;
  if (
    nextCount < DOSSIER_MERGE_EVERY_N_NEW_MSGS ||
    Date.now() - lastAt < DOSSIER_MERGE_COOLDOWN_MS
  ) {
    return;
  }
  liveMsgsSinceDossierMerge.set(params.chatId, 0);
  lastDossierMergeAt.set(params.chatId, Date.now());

  try {
    const recent = await getChatHistory(params.chatId, 30);
    if (recent.length < 6) return;
    await digestChatHistoryToDossier({
      chatId: params.chatId,
      chatName: params.chatName,
      isGroup: params.isGroup,
      messages: recent,
    });
  } catch (err) {
    logger.warn("HistoryConnect", "Rolling dossier update failed", { err: String(err) });
  }
}

/**
 * Cross-Chat History Search:
 * Finds relevant past chat dossiers across ALL synced WhatsApp groups & DMs
 * so Ira automatically connects facts from Chat A when you ask about them in Chat B!
 */
export async function findRelevantCrossChatDossiers(params: {
  currentChatId: string;
  query: string;
  mentionedNames?: string[];
  limit?: number;
}): Promise<Array<{ chatName: string; summary: string }>> {
  const allMeta = await getAllChatMeta();
  const limit = params.limit ?? 4;

  const terms = `${params.query} ${(params.mentionedNames || []).join(" ")}`
    .toLowerCase()
    .split(/[^a-z0-9@._-]+/)
    .filter((w) => w.length >= 3);

  if (terms.length === 0) return [];

  const scored: Array<{ meta: ChatMeta; score: number }> = [];
  for (const meta of Object.values(allMeta)) {
    if (meta.chatId === params.currentChatId || !meta.historySummary) continue;
    const hay = `${meta.name} ${meta.historySummary}`.toLowerCase();
    let score = 0;
    for (const t of terms) {
      if (meta.name.toLowerCase().includes(t)) score += 5;
      if (hay.includes(t)) score += 2;
    }
    if (score >= 4) {
      scored.push({ meta, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => ({
    chatName: s.meta.name,
    summary: s.meta.historySummary!,
  }));
}
