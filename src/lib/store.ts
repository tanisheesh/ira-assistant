/**
 * Public store barrel. Every module behind it reads Redis as the source of truth and
 * writes via compare-and-swap (see `store/cas.ts`), so the Vercel app and the Render
 * worker never lose or resurrect each other's updates.
 */
export {
  isRedisConfigured,
  isSafeRecordKey,
  redisCommand,
  redisExec,
  RedisCommandError,
  STORE_KEYS,
} from "./store/redis-core";
export { DEFAULT_PERSONA, DEFAULT_WORKER_STATUS } from "./store/defaults";
export { setStoreProcessRole, isWorkerProcess } from "./store/process-role";
export {
  acquireReminderFireLock,
  acquireWorkerLock,
  releaseWorkerLock,
  renewWorkerLock,
} from "./store/locks";
export {
  addMissedPing,
  clearMissedPings,
  deleteMissedPingsByChatIds,
  getAssistantSettings,
  getFocusMode,
  getLastMemoryCompactAt,
  getMorningBriefConfig,
  getRawFocusMode,
  listMissedPings,
  setAssistantPaused,
  setFocusMode,
  setLastMemoryCompactAt,
  takeAllMissedPings,
  updateMorningBriefConfig,
} from "./store/settings-store";
export {
  appendChatHistory,
  deleteMessagesFromChatStore,
  editChatHistoryEntry,
  getChatHistory,
  mergeHistoricalChatMessages,
  rekeyChatHistoryEntry,
  removeChatHistoryEntries,
} from "./store/chat-history-store";
export {
  countChatMeta,
  getAllChatMeta,
  getChatMeta,
  healStoredChatsAndFeed,
  pruneEmptyPhantomChats,
  recordContinuousChatRead,
  upsertChatMeta,
} from "./store/chat-meta-store";
export { listLiveFeed } from "./store/live-feed-store";
export { flushChatOutbox, flushChatOutbox as flushDirtyChatHistories } from "./store/chat-outbox";
export { purgeChatFromStore } from "./store/chat-purge";
export {
  deleteSentMessages,
  purgeSentMessagesForChats,
  sentMessagesKey,
} from "./store/sent-messages";
export { purgeFullChatTrace } from "./store/full-purge";
export { getHistorySyncState, updateHistorySyncState } from "./store/history-sync-state";
export {
  addReminder,
  getDueReminders,
  listPendingWatchReminders,
  listReminders,
  updateReminder,
  updateReminderStatus,
} from "./store/reminders-store";
export {
  addExpense,
  addTask,
  listExpenses,
  listTasks,
  settleExpense,
  updateTaskStatus,
} from "./store/tasks-store";
export {
  deleteMemoryNote,
  listAllMemories,
  transformAllMemories,
  upsertMemoryNote,
} from "./store/memories-store";
export { appendStyleSample, getPersonaProfile, savePersonaProfile } from "./store/persona-store";
export {
  appendActivityLog,
  getWorkerStatus,
  listActivityLogs,
  updateWorkerStatus,
} from "./store/activity-store";
export { loadConnectionSnapshot, loadDashboardSnapshot } from "./store/snapshot";
