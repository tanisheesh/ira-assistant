import { sleep } from "./anti-ban";
import { logger } from "./logger";
import { digestChatHistoryToDossier } from "./history-digest";
import { analyzeAndUpdateVoiceDna, isGoodStyleSample } from "./persona";
import {
  appendStyleSample,
  flushDirtyChatHistories,
  getAllChatMeta,
  getChatMeta,
  getHistorySyncState,
  mergeHistoricalChatMessages,
  recordContinuousChatRead,
  updateHistorySyncState,
  upsertChatMeta,
} from "./store";
import { ChatHistoryEntry } from "./types";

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
  quotedMessageId?: string;
  quotedPreview?: string;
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
let digestWorkerRunning = false;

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
      messageId: r.messageId,
      senderName: r.senderName,
      senderJid: r.senderJid,
      text: r.text,
      timestamp: r.timestampISO,
      fromMe: r.fromMe,
      ...(r.quotedMessageId ? { quotedMessageId: r.quotedMessageId } : {}),
      ...(r.quotedPreview ? { quotedPreview: r.quotedPreview } : {}),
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
