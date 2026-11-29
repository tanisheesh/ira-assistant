import { listActivityLogs, getWorkerStatus } from "./activity-store";
import { getAllChatMeta } from "./chat-meta-store";
import { getHistorySyncState } from "./history-sync-state";
import { listLiveFeed } from "./live-feed-store";
import { listAllMemories } from "./memories-store";
import { getPersonaProfile } from "./persona-store";
import { listReminders } from "./reminders-store";
import {
  getAssistantSettings,
  getFocusMode,
  getMorningBriefConfig,
  listMissedPings,
} from "./settings-store";
import { listExpenses, listTasks } from "./tasks-store";

export async function loadDashboardSnapshot() {
  const [
    reminders,
    tasks,
    expenses,
    memories,
    persona,
    chatsMeta,
    liveFeed,
    historySync,
    logs,
    workerStatus,
    settings,
    focusMode,
    missedPings,
    morningBrief,
  ] = await Promise.all([
    listReminders(),
    listTasks("all"),
    listExpenses("all"),
    listAllMemories(),
    getPersonaProfile(true),
    getAllChatMeta(true),
    listLiveFeed(),
    getHistorySyncState(true),
    listActivityLogs(),
    getWorkerStatus(),
    getAssistantSettings(true),
    getFocusMode(true),
    listMissedPings(),
    getMorningBriefConfig(true),
  ]);

  return {
    reminders,
    tasks,
    expenses,
    memories,
    persona,
    chatsMeta,
    liveFeed,
    historySync,
    logs,
    workerStatus,
    settings,
    focusMode,
    missedPings,
    morningBrief,
  };
}

/** Lightweight connection snapshot for fast QR polling (2 Redis commands). */
export async function loadConnectionSnapshot() {
  const [workerStatus, historySync] = await Promise.all([
    getWorkerStatus(),
    getHistorySyncState(true),
  ]);
  return { workerStatus, historySync };
}
