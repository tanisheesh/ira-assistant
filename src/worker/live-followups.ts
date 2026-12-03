import { WAMessage } from "@whiskeysockets/baileys";
import { maybeConnectNewMessagesToDossier } from "../lib/history-digest";
import { logger as appLogger, sanitizeLogValue } from "../lib/logger";
import { maybeLearnFromPassiveChat } from "../lib/memory";
import { getChatMeta, getHistorySyncState, upsertChatMeta } from "../lib/store";
import { WorkerSocket, ws } from "./worker-state";

const BACKFILL_SPACING_MS = 30_000;

/** Passive memory learning + rolling dossier connector for non-triggering live messages. */
export function runPassiveLearning(args: {
  triggered: boolean;
  chatId: string;
  chatName: string;
  isGroup: boolean;
  text: string;
  fromMe: boolean;
}) {
  if (!args.text.trim()) return;
  if (!args.triggered) {
    void maybeLearnFromPassiveChat({
      chatId: args.chatId,
      chatName: args.chatName,
      latestText: args.text,
      fromMe: args.fromMe,
    });
  }
  void maybeConnectNewMessagesToDossier({
    chatId: args.chatId,
    chatName: args.chatName,
    isGroup: args.isGroup,
  });
}

/** Gentle one-per-chat on-demand history backfill (skipped once full A-to-Z sync completed). */
export async function maybeBackfillChatHistory(sock: WorkerSocket, msg: WAMessage, chatId: string) {
  if (
    ws.backfilledThisSession.has(chatId) ||
    Date.now() - ws.lastOnDemandBackfillAt <= BACKFILL_SPACING_MS ||
    typeof msg.messageTimestamp !== "number"
  ) {
    return;
  }
  ws.backfilledThisSession.add(chatId);
  const histState = await getHistorySyncState(false);
  if (histState.phase === "completed") return;
  const existingMeta = await getChatMeta(chatId);
  if (existingMeta?.backfillRequested || existingMeta?.historyDigestedAt) return;

  ws.lastOnDemandBackfillAt = Date.now();
  void upsertChatMeta(chatId, { backfillRequested: true }, false);
  try {
    await sock.fetchMessageHistory(50, msg.key, msg.messageTimestamp);
  } catch (histErr) {
    appLogger.warn("IraWorker", "On-demand history backfill skipped", {
      chatId: sanitizeLogValue(chatId, 60),
      err: sanitizeLogValue(histErr, 80),
    });
  }
}
