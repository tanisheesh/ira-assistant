import { callAIJson } from "./ai-client";
import { sleep } from "./anti-ban";
import { logger } from "./logger";
import { getOwnerName } from "./mentions";
import { analyzeAndUpdateVoiceDna, isGoodStyleSample } from "./persona";
import {
  appendActivityLog,
  appendStyleSample,
  flushDirtyChatHistories,
  getAllChatMeta,
  getChatHistory,
  getChatMeta,
  getHistorySyncState,
  mergeHistoricalChatMessages,
  recordContinuousChatRead,
  updateHistorySyncState,
  upsertChatMeta,
  upsertMemoryNote,
} from "./store";
import { ChatHistoryEntry, ChatMeta, MemoryCategory } from "./types";

export interface HistoricalMessageRecord {
  messageId: string;
  chatId: string;
  chatName: string;
  isGroup: boolean;
  senderName: string;
  senderJid: string;
  fromMe: boolean;
  text: string;
  timestampISO: string;
}

interface PendingDigestJob {
  chatId: string;
  chatName: string;
  isGroup: boolean;
  messages: ChatHistoryEntry[];
}

// Memory-bounded background digest queue (safe on 512MB Render container!)
const digestQueue = new Map<string, PendingDigestJob>();
const MAX_MESSAGES_PER_DIGEST_JOB = 500;
const CHUNK_SIZE = 120;
let digestWorkerRunning = false;

// Cost-optimized rolling counter: update chat dossier every 60 new msgs (max once per 6h per chat)
const liveMsgsSinceDossierMerge = new Map<string, number>();
const lastDossierMergeAt = new Map<string, number>();
const DOSSIER_MERGE_EVERY_N_NEW_MSGS = 60;
const DOSSIER_MERGE_COOLDOWN_MS = 6 * 3600_000;

/**
 * Ingests an entire chunk of historical WhatsApp messages (from `messaging-history.set`
 * OR from an uploaded WhatsApp `.txt` export), merges them with live chat history,
 * learns Tanish's Voice DNA from his real historical outgoing texts, and queues each chat
 * for deep A-to-Z relationship & memory digestion!
 */
export async function ingestHistoricalBatch(params: {
  messages: HistoricalMessageRecord[];
  waSyncProgress?: number | null;
  isLatest?: boolean;
  source?: "whatsapp_sync" | "txt_upload";
}): Promise<{
  messagesIngested: number;
  chatsTouched: number;
  styleSamplesAdded: number;
}> {
  if (params.messages.length === 0) {
    return { messagesIngested: 0, chatsTouched: 0, styleSamplesAdded: 0 };
  }

  const prevState = await getHistorySyncState(false);
  const startedAt = prevState.startedAt || new Date().toISOString();

  // Group chronologically by chatId
  const byChat = new Map<string, HistoricalMessageRecord[]>();
  for (const m of params.messages) {
    if (!m.chatId || !m.text || !m.text.trim()) continue;
    const arr = byChat.get(m.chatId) || [];
    arr.push(m);
    byChat.set(m.chatId, arr);
  }

  let styleSamplesAdded = 0;
  let totalIngested = 0;

  for (const [chatId, records] of byChat.entries()) {
    records.sort((a, b) => new Date(a.timestampISO).getTime() - new Date(b.timestampISO).getTime());

    const latest = records[records.length - 1];
    const entries: ChatHistoryEntry[] = records.map((r) => ({
      senderName: r.senderName,
      senderJid: r.senderJid,
      text: r.text,
      timestamp: r.timestampISO,
      fromMe: r.fromMe,
    }));

    // 1. Merge seamlessly into per-chat recent context buffer (last 60 chronological messages)
    await mergeHistoricalChatMessages(chatId, entries);
    totalIngested += records.length;

    // 2. Register chat in chatsMeta with real name, messageCount, & latest preview
    const existingMeta = await getChatMeta(chatId);
    const nextMsgCount = Math.max(existingMeta?.messageCount || 0, records.length);

    await upsertChatMeta(
      chatId,
      {
        name: latest.chatName,
        isGroup: latest.isGroup,
        messageCount: nextMsgCount,
        lastMessagePreview: latest.text.slice(0, 140),
        lastSenderName: latest.senderName,
        lastMessageAt: latest.timestampISO,
      },
      false
    );

    // Record the most recent message of this chat in Live Feed so Dashboard shows activity immediately
    await recordContinuousChatRead({
      messageId: latest.messageId,
      chatId,
      chatName: latest.chatName,
      isGroup: latest.isGroup,
      senderName: latest.senderName,
      fromMe: latest.fromMe,
      text: latest.text,
      timestampISO: latest.timestampISO,
    });

    // 3. Collect real historical messages sent by Tanish to calibrate Voice DNA immediately!
    const ownerMsgs = records.filter((r) => r.fromMe && isGoodStyleSample(r.text));
    // Pick up to 8 diverse samples per chat (spread across old & recent)
    const step = Math.max(1, Math.floor(ownerMsgs.length / 8));
    for (let i = 0; i < ownerMsgs.length && styleSamplesAdded < 80; i += step) {
      const sample = ownerMsgs[i];
      await appendStyleSample({
        text: sample.text.trim(),
        capturedAt: sample.timestampISO,
        chatType: sample.isGroup ? "group" : "dm",
      });
      styleSamplesAdded++;
    }

    // 4. Queue chat for deep A-to-Z historical summary & memory extraction if it has enough substance
    if (entries.length >= 4) {
      const existingJob = digestQueue.get(chatId);
      const mergedForJob = existingJob ? [...existingJob.messages, ...entries] : entries;
      // Keep chronologically sorted and capped per job so RAM stays tiny on 512MB servers
      mergedForJob.sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      );
      digestQueue.set(chatId, {
        chatId,
        chatName: latest.chatName,
        isGroup: latest.isGroup,
        messages: mergedForJob.slice(-MAX_MESSAGES_PER_DIGEST_JOB),
      });
    }
  }

  await flushDirtyChatHistories();

  const allMeta = await getAllChatMeta(false);
  await updateHistorySyncState({
    phase: digestQueue.size > 0 ? "digesting" : "receiving",
    waSyncProgress:
      typeof params.waSyncProgress === "number"
        ? Math.max(prevState.waSyncProgress, params.waSyncProgress)
        : prevState.waSyncProgress,
    totalMessagesReceived: prevState.totalMessagesReceived + totalIngested,
    totalChatsDiscovered: Object.keys(allMeta).length,
    chatsQueuedForDigest: Math.max(
      prevState.chatsQueuedForDigest,
      prevState.chatsDigested + digestQueue.size
    ),
    styleSamplesLearned: prevState.styleSamplesLearned + styleSamplesAdded,
    startedAt,
  });

  // Trigger Voice DNA calibration immediately if we got enough real historical texts!
  if (styleSamplesAdded >= 5) {
    void analyzeAndUpdateVoiceDna(true);
  }

  // Kick off the paced background digest worker
  void runDigestQueueWorker();

  return {
    messagesIngested: totalIngested,
    chatsTouched: byChat.size,
    styleSamplesAdded,
  };
}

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

  // Process messages in chronological windows of CHUNK_SIZE (~120 msgs per chunk)
  const chunks: ChatHistoryEntry[][] = [];
  for (let i = 0; i < params.messages.length; i += CHUNK_SIZE) {
    chunks.push(params.messages.slice(i, i + CHUNK_SIZE));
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
   - Who this person/group is and their relationship to ${ownerName}
   - Key people in this chat (roles, nicknames, habits)
   - Important past topics, projects, trips, plans, decisions, commitments, and unresolved threads
   - Merge old facts from EXISTING DOSSIER with NEW developments so nothing important is lost!
2. Extract ONLY high-value durable facts into "keyMemories" (max 4 items per chunk; empty array if nothing genuinely durable).
   - Categories: "owner_profile" (about ${ownerName}), "people" (about someone specific), "chat_specific" (group/project facts), "general_notes" (important numbers/links/preferences).
3. Always write in English / Roman Hinglish (NEVER Devanagari).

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

MESSAGES (${chunk.length}):
${transcript}`,
        },
      ],
    });

    if (aiRes?.data?.updatedDossier) {
      runningSummary = aiRes.data.updatedDossier.trim();
    }

    const mems = aiRes?.data?.keyMemories;
    if (Array.isArray(mems) && mems.length > 0) {
      const nowIso = new Date().toISOString();
      const validCats: MemoryCategory[] = [
        "owner_profile",
        "people",
        "chat_specific",
        "general_notes",
      ];
      for (const item of mems.slice(0, 4)) {
        if (!item.key || !item.content) continue;
        const cat: MemoryCategory = validCats.includes(item.category)
          ? item.category
          : "general_notes";
        await upsertMemoryNote({
          id: `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          category: cat,
          key: item.key.trim(),
          content: item.content.trim(),
          personName: item.personName?.trim() || undefined,
          tags: Array.isArray(item.tags) ? item.tags.slice(0, 5) : [],
          chatId: cat === "chat_specific" ? params.chatId : undefined,
          chatName: cat === "chat_specific" ? params.chatName : undefined,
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
 * Paced single-threaded background queue worker that digests queued historical chats
 * one by one (~2.5s pacing) and updates live sync progress in Upstash Redis!
 */
async function runDigestQueueWorker() {
  if (digestWorkerRunning) return;
  digestWorkerRunning = true;

  try {
    while (digestQueue.size > 0) {
      const firstEntry = digestQueue.entries().next().value as
        [string, PendingDigestJob] | undefined;
      if (!firstEntry) break;
      const [chatId, job] = firstEntry;
      digestQueue.delete(chatId);

      await updateHistorySyncState({
        phase: "digesting",
        currentChatBeingRead: job.chatName,
      });

      try {
        const res = await digestChatHistoryToDossier(job);
        const cur = await getHistorySyncState(false);
        await updateHistorySyncState({
          chatsDigested: cur.chatsDigested + 1,
          memoriesExtracted: cur.memoriesExtracted + res.memoriesSaved,
          currentChatBeingRead: digestQueue.size > 0 ? job.chatName : null,
        });
        logger.info("HistorySync", "Digested chat history", {
          chat: job.chatName,
          messages: job.messages.length,
          memoriesSaved: res.memoriesSaved,
        });
      } catch (err) {
        logger.warn("HistorySync", "Digest failed", {
          chat: job.chatName,
          err: String(err),
        });
      }

      // Gentle 2.5s pause between chats so live commands stay <400ms instant
      if (digestQueue.size > 0) {
        await sleep(2500);
      }
    }

    // Final Voice DNA calibration once all queued historical chats finish!
    await analyzeAndUpdateVoiceDna(true);

    await updateHistorySyncState({
      phase: "completed",
      waSyncProgress: 100,
      currentChatBeingRead: null,
      completedAt: new Date().toISOString(),
    });
  } finally {
    digestWorkerRunning = false;
  }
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
    console.warn("[History Connect] Rolling dossier update failed:", err);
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

/**
 * Parses standard WhatsApp exported `.txt` chat files (Android & iOS formats!)
 * so Tanish can also upload years-old chat exports directly from the Dashboard!
 */
export async function importWhatsAppTxtExport(params: {
  chatName: string;
  rawText: string;
  isGroup?: boolean;
}): Promise<{
  messagesParsed: number;
  memoriesSaved: number;
  styleSamplesAdded: number;
}> {
  const ownerName = getOwnerName();
  const ownerLower = ownerName.toLowerCase();
  const cleanChatName =
    params.chatName
      .replace(/^WhatsApp Chat with\s+/i, "")
      .replace(/\.txt$/i, "")
      .trim() || "Imported Chat";
  const chatId = `import_${cleanChatName.toLowerCase().replace(/[^a-z0-9]+/g, "_")}@imported`;

  // Matches both Android ("12/05/2025, 2:15 pm - Tanish: hello") and iOS ("[12/05/25, 2:15:30 PM] Tanish: hello")
  const lineRegex =
    /^(?:\[)?(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[aApP][mM])?)(?:\]\s*|\s*-\s*)([^:]+):\s*(.+)$/;

  const lines = params.rawText.split(/\r?\n/);
  const parsed: HistoricalMessageRecord[] = [];
  let idx = 0;

  for (const rawLine of lines) {
    const line = rawLine.replace(/^\u200e/, "").trim();
    if (!line) continue;
    const match = line.match(lineRegex);
    if (!match) {
      // Continuation line of previous multi-line message
      if (parsed.length > 0 && parsed[parsed.length - 1].text.length < 400) {
        parsed[parsed.length - 1].text += ` ${line}`;
      }
      continue;
    }

    const [, dateStr, timeStr, rawSender, body] = match;
    if (
      /<media omitted>|this message was deleted|messages and calls are end-to-end encrypted/i.test(
        body
      )
    ) {
      continue;
    }

    const senderName = rawSender.trim();
    const fromMe =
      senderName.toLowerCase().includes(ownerLower) || senderName.toLowerCase() === "you";

    // Parse dd/mm/yy (India/default) vs mm/dd/yy (US) + real message time!
    let timestampISO = new Date().toISOString();
    const dateParts = dateStr.split("/").map((n) => parseInt(n, 10));
    if (dateParts.length === 3) {
      const yr = dateParts[2] < 100 ? 2000 + dateParts[2] : dateParts[2];
      // If second number > 12, it's US MM/DD/YY; otherwise default to Indian DD/MM/YY
      const isUSFormat = dateParts[1] > 12 && dateParts[0] <= 12;
      const month = isUSFormat ? dateParts[0] : dateParts[1];
      const day = isUSFormat ? dateParts[1] : dateParts[0];

      // Parse timeStr (e.g. "2:15 pm", "14:30:05")
      let hh = 12;
      let mm = 0;
      const tm = timeStr.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*([aApP][mM])?/);
      if (tm) {
        hh = parseInt(tm[1], 10);
        mm = parseInt(tm[2], 10);
        const mer = tm[3]?.toLowerCase();
        if (mer === "pm" && hh < 12) hh += 12;
        if (mer === "am" && hh === 12) hh = 0;
      }

      const parsedDate = new Date(
        `${yr}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+05:30`
      );
      if (!Number.isNaN(parsedDate.getTime())) {
        timestampISO = parsedDate.toISOString();
      }
    }

    parsed.push({
      messageId: `txt_${Date.now()}_${idx++}`,
      chatId,
      chatName: cleanChatName,
      isGroup: params.isGroup ?? true,
      senderName: fromMe ? ownerName : senderName,
      senderJid: fromMe
        ? "owner@imported"
        : `${senderName.toLowerCase().replace(/\s+/g, "_")}@imported`,
      fromMe,
      text: body.trim(),
      timestampISO,
    });
  }

  if (parsed.length === 0) {
    return { messagesParsed: 0, memoriesSaved: 0, styleSamplesAdded: 0 };
  }

  // Keep latest 600 messages for deep digestion (fast & comprehensive)
  const bounded = parsed.slice(-600);
  let styleSamplesAdded = 0;
  const ownerMsgs = bounded.filter((m) => m.fromMe && isGoodStyleSample(m.text));
  const step = Math.max(1, Math.floor(ownerMsgs.length / 20));
  for (let i = 0; i < ownerMsgs.length && styleSamplesAdded < 20; i += step) {
    await appendStyleSample({
      text: ownerMsgs[i].text,
      capturedAt: ownerMsgs[i].timestampISO,
      chatType: bounded[0].isGroup ? "group" : "dm",
    });
    styleSamplesAdded++;
  }

  const entries: ChatHistoryEntry[] = bounded.map((r) => ({
    senderName: r.senderName,
    senderJid: r.senderJid,
    text: r.text,
    timestamp: r.timestampISO,
    fromMe: r.fromMe,
  }));

  await mergeHistoricalChatMessages(chatId, entries);
  await flushDirtyChatHistories([chatId]);

  const digest = await digestChatHistoryToDossier({
    chatId,
    chatName: cleanChatName,
    isGroup: params.isGroup ?? true,
    messages: entries,
  });

  if (styleSamplesAdded >= 3) {
    await analyzeAndUpdateVoiceDna(true);
  }

  await appendActivityLog({
    type: "memory",
    chatId,
    chatName: cleanChatName,
    input: `Imported WhatsApp chat export (${parsed.length} msgs)`,
    output: `Indexed ${bounded.length} historical messages from "${cleanChatName}", updated deep dossier, extracted ${digest.memoriesSaved} long-term memories & ${styleSamplesAdded} style samples.`,
  });

  return {
    messagesParsed: parsed.length,
    memoriesSaved: digest.memoriesSaved,
    styleSamplesAdded,
  };
}
