import {
  getAllChatMeta,
  getHistorySyncState,
  listLiveFeed,
  purgeChatFromStore,
} from "./store/chats-store";
import {
  DEFAULT_PERSONA,
  DEFAULT_WORKER_STATUS,
  deleteMissedPingsByChatIds,
  getAssistantSettings,
  getFocusMode,
  getMorningBriefConfig,
  listMissedPings,
  readKey,
  STORE_KEYS as KEYS,
  writeKey,
} from "./store/redis-core";
import {
  ActivityLog,
  ExpenseItem,
  MemoryCategory,
  MemoryNote,
  PersonaProfile,
  ScheduledReminder,
  StyleSample,
  TaskItem,
  WorkerConnectionStatus,
} from "./types";

export {
  acquireReminderFireLock,
  acquireWorkerLock,
  addMissedPing,
  clearMissedPings,
  getAssistantSettings,
  getFocusMode,
  getLastMemoryCompactAt,
  getMorningBriefConfig,
  isRedisConfigured,
  isSafeRecordKey,
  listMissedPings,
  redisCommand,
  releaseWorkerLock,
  renewWorkerLock,
  setAssistantPaused,
  setFocusMode,
  setLastMemoryCompactAt,
  updateMorningBriefConfig,
} from "./store/redis-core";

export {
  appendChatHistory,
  attachMessageIdToLastAssistantReply,
  deleteMessagesFromChatStore,
  flushDirtyChatHistories,
  getAllChatMeta,
  getChatHistory,
  getChatMeta,
  getHistorySyncState,
  healStoredChatsAndFeed,
  listLiveFeed,
  mergeHistoricalChatMessages,
  pruneEmptyPhantomChats,
  purgeChatFromStore,
  recordContinuousChatRead,
  updateHistorySyncState,
  upsertChatMeta,
} from "./store/chats-store";

// ==========================================================
// REMINDERS
// ==========================================================

export async function listReminders(
  chatId?: string,
  status?: ScheduledReminder["status"]
): Promise<ScheduledReminder[]> {
  const all = await readKey<ScheduledReminder[]>(KEYS.reminders, [], true);
  return all.filter((r) => {
    if (chatId && chatId !== "all" && r.chatId !== chatId && r.targetChatId !== chatId) {
      return false;
    }
    if (status && r.status !== status) return false;
    return true;
  });
}

export async function addReminder(reminder: ScheduledReminder): Promise<ScheduledReminder> {
  const all = await readKey<ScheduledReminder[]>(KEYS.reminders, [], true);
  all.unshift(reminder);
  await writeKey(KEYS.reminders, all.slice(0, 300));
  return reminder;
}

export async function getDueReminders(now = new Date()): Promise<ScheduledReminder[]> {
  const all = await readKey<ScheduledReminder[]>(KEYS.reminders, [], true);
  const nowMs = now.getTime();
  return all.filter((r) => r.status === "pending" && new Date(r.triggerAt).getTime() <= nowMs);
}

export async function updateReminder(
  id: string,
  patch: Partial<ScheduledReminder>
): Promise<ScheduledReminder | null> {
  const all = await readKey<ScheduledReminder[]>(KEYS.reminders, [], true);
  const idx = all.findIndex((r) => r.id === id || r.id.startsWith(id));
  if (idx === -1) return null;
  all[idx] = { ...all[idx], ...patch };
  await writeKey(KEYS.reminders, all);
  return all[idx];
}

export async function updateReminderStatus(
  id: string,
  status: ScheduledReminder["status"],
  extra?: Partial<ScheduledReminder>
): Promise<ScheduledReminder | null> {
  return updateReminder(id, {
    ...extra,
    status,
    ...(status === "sent" ? { sentAt: new Date().toISOString() } : {}),
  });
}

// ==========================================================
// MASTER TASK LIST
// ==========================================================

export async function listTasks(chatId?: string, status?: TaskItem["status"]): Promise<TaskItem[]> {
  const all = await readKey<TaskItem[]>(KEYS.tasks, [], true);
  return all.filter((t) => {
    if (chatId && chatId !== "all" && t.chatId !== chatId) return false;
    if (status && t.status !== status) return false;
    return true;
  });
}

export async function addTask(task: TaskItem): Promise<TaskItem> {
  const all = await readKey<TaskItem[]>(KEYS.tasks, [], true);
  all.unshift(task);
  await writeKey(KEYS.tasks, all.slice(0, 300));
  return task;
}

export async function updateTaskStatus(
  queryOrId: string,
  status: TaskItem["status"] | "delete",
  chatId?: string
): Promise<TaskItem | null> {
  const all = await readKey<TaskItem[]>(KEYS.tasks, [], true);
  const q = queryOrId.trim().toLowerCase();

  const scoped = all.filter((t) => !chatId || chatId === "all" || t.chatId === chatId);

  let target: TaskItem | undefined;
  const numIdx = Number(q);
  if (!Number.isNaN(numIdx) && numIdx >= 1 && numIdx <= scoped.length) {
    target = scoped[numIdx - 1];
  } else {
    target = scoped.find(
      (t) =>
        t.id.toLowerCase() === q ||
        t.id.toLowerCase().startsWith(q) ||
        t.title.toLowerCase().includes(q)
    );
  }

  if (!target) return null;

  let nextList = all;
  if (status === "delete") {
    nextList = all.filter((t) => t.id !== target!.id);
  } else {
    target.status = status;
    if (status === "done") target.completedAt = new Date().toISOString();
  }

  await writeKey(KEYS.tasks, nextList);
  return target;
}

// ==========================================================
// GROUP EXPENSE / SPLIT LEDGER
// ==========================================================

export async function listExpenses(
  chatId?: string,
  status?: ExpenseItem["status"]
): Promise<ExpenseItem[]> {
  const all = await readKey<ExpenseItem[]>(KEYS.expenses, [], true);
  return all.filter((e) => {
    if (chatId && chatId !== "all" && e.chatId !== chatId) return false;
    if (status && e.status !== status) return false;
    return true;
  });
}

export async function addExpense(expense: ExpenseItem): Promise<ExpenseItem> {
  const all = await readKey<ExpenseItem[]>(KEYS.expenses, [], true);
  all.unshift(expense);
  await writeKey(KEYS.expenses, all.slice(0, 300));
  return expense;
}

export async function settleExpense(
  idOrPerson: string,
  chatId?: string
): Promise<ExpenseItem | null> {
  const all = await readKey<ExpenseItem[]>(KEYS.expenses, [], true);
  const q = idOrPerson.trim().toLowerCase();
  const target = all.find(
    (e) =>
      e.status === "open" &&
      (!chatId || chatId === "all" || e.chatId === chatId) &&
      (e.id.toLowerCase() === q ||
        e.personName.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q))
  );
  if (!target) return null;
  target.status = "settled";
  target.settledAt = new Date().toISOString();
  await writeKey(KEYS.expenses, all);
  return target;
}

// ==========================================================
// 3-LAYER LONG-TERM MEMORIES
// ==========================================================

export async function listAllMemories(category?: MemoryCategory): Promise<MemoryNote[]> {
  const all = await readKey<MemoryNote[]>(KEYS.memories, [], true);
  if (!category) return all;
  return all.filter((m) => m.category === category);
}

export async function replaceAllMemories(memories: MemoryNote[]): Promise<void> {
  await writeKey(KEYS.memories, memories.slice(0, 500));
}

export async function upsertMemoryNote(note: MemoryNote): Promise<MemoryNote> {
  const all = await readKey<MemoryNote[]>(KEYS.memories, [], true);
  const normalizedKey = note.key.trim().toLowerCase();
  const idx = all.findIndex(
    (m) => m.key.trim().toLowerCase() === normalizedKey && (m.chatId || "") === (note.chatId || "")
  );

  if (idx !== -1) {
    all[idx] = {
      ...all[idx],
      ...note,
      id: all[idx].id,
      createdAt: all[idx].createdAt,
      updatedAt: new Date().toISOString(),
    };
  } else {
    all.unshift(note);
  }

  await writeKey(KEYS.memories, all.slice(0, 500));
  return idx !== -1 ? all[idx] : note;
}

export async function deleteMemoryNote(idOrQuery: string): Promise<MemoryNote | null> {
  const all = await readKey<MemoryNote[]>(KEYS.memories, [], true);
  const q = idOrQuery.trim().toLowerCase();
  const target = all.find(
    (m) =>
      m.id.toLowerCase() === q ||
      m.key.toLowerCase() === q ||
      m.key.toLowerCase().includes(q) ||
      m.content.toLowerCase().includes(q)
  );
  if (!target) return null;

  const next = all.filter((m) => m.id !== target.id);
  await writeKey(KEYS.memories, next);
  return target;
}

// ==========================================================
// PERSONA & STYLE DNA
// ==========================================================

export async function getPersonaProfile(forceRefresh = false): Promise<PersonaProfile> {
  const loaded = await readKey<Partial<PersonaProfile>>(
    KEYS.persona,
    DEFAULT_PERSONA,
    forceRefresh,
    5000
  );
  return {
    ...DEFAULT_PERSONA,
    ...loaded,
    styleSamples: Array.isArray(loaded.styleSamples) ? loaded.styleSamples : [],
    customRules: Array.isArray(loaded.customRules)
      ? loaded.customRules
      : DEFAULT_PERSONA.customRules,
  };
}

export async function savePersonaProfile(patch: Partial<PersonaProfile>): Promise<PersonaProfile> {
  const current = await getPersonaProfile(true);
  const updated: PersonaProfile = { ...current, ...patch };
  await writeKey(KEYS.persona, updated);
  return updated;
}

export async function appendStyleSample(sample: StyleSample): Promise<PersonaProfile> {
  const current = await getPersonaProfile();
  if (current.styleSamples.some((s) => s.text.toLowerCase() === sample.text.toLowerCase())) {
    return current;
  }
  const nextSamples = [sample, ...current.styleSamples].slice(0, 80);
  const updated: PersonaProfile = {
    ...current,
    styleSamples: nextSamples,
    samplesSinceAnalysis: (current.samplesSinceAnalysis || 0) + 1,
  };
  await writeKey(KEYS.persona, updated);
  return updated;
}

// ==========================================================
// ACTIVITY LOGS & WORKER STATUS
// ==========================================================

export async function appendActivityLog(log: Omit<ActivityLog, "id" | "timestamp">): Promise<void> {
  const all = await readKey<ActivityLog[]>(KEYS.logs, [], false, 5000);
  all.unshift({
    id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    ...log,
  });
  await writeKey(KEYS.logs, all.slice(0, 150));
}

export async function listActivityLogs(): Promise<ActivityLog[]> {
  return readKey<ActivityLog[]>(KEYS.logs, [], true);
}

/**
 * Zero-Trace Chat Purge (Clear Chat OR Delete Chat):
 * Atomically removes chat history, live feed, activity logs, missed pings, auto-memories
 * (and on `"delete"`, removes `chatsMeta` hash entry + ALL memories tied to that chat/person JID).
 */
export async function purgeFullChatTrace(
  rawChatIds: string[],
  mode: "clear" | "delete"
): Promise<{
  historyCleared: number;
  feedRemoved: number;
  logsRemoved: number;
  memoriesRemoved: number;
  pingsRemoved: number;
  metaAffected: number;
}> {
  const chatIds = Array.from(new Set(rawChatIds.filter(Boolean)));
  if (chatIds.length === 0) {
    return {
      historyCleared: 0,
      feedRemoved: 0,
      logsRemoved: 0,
      memoriesRemoved: 0,
      pingsRemoved: 0,
      metaAffected: 0,
    };
  }

  const targetSet = new Set(chatIds);
  const storeRes = await purgeChatFromStore(chatIds, mode);
  const pingsRemoved = await deleteMissedPingsByChatIds(chatIds);

  // Scrub activity logs tied to this chat
  const logs = await readKey<ActivityLog[]>(KEYS.logs, [], true);
  const nextLogs = logs.filter((l) => !targetSet.has(l.chatId));
  const logsRemoved = logs.length - nextLogs.length;
  if (logsRemoved > 0) {
    await writeKey(KEYS.logs, nextLogs);
  }

  // Scrub memories tied to this chat (all auto memories on clear; ALL chat/personJid memories on delete)
  const memories = await readKey<MemoryNote[]>(KEYS.memories, [], true);
  const nextMemories = memories.filter((m) => {
    const matchesChat = Boolean(m.chatId && targetSet.has(m.chatId));
    const matchesPerson = Boolean(m.personJid && targetSet.has(m.personJid));
    if (mode === "delete") {
      return !matchesChat && !matchesPerson;
    }
    // On clear chat: wipe all auto-learned memories from that chat
    return !(matchesChat && m.source === "auto");
  });
  const memoriesRemoved = memories.length - nextMemories.length;
  if (memoriesRemoved > 0) {
    await writeKey(KEYS.memories, nextMemories);
  }

  return {
    ...storeRes,
    logsRemoved,
    memoriesRemoved,
    pingsRemoved,
  };
}

export async function getWorkerStatus(): Promise<WorkerConnectionStatus> {
  const loaded = await readKey<Partial<WorkerConnectionStatus>>(
    KEYS.workerStatus,
    DEFAULT_WORKER_STATUS,
    true
  );
  return {
    ...DEFAULT_WORKER_STATUS,
    ...loaded,
  };
}

export async function updateWorkerStatus(
  patch: Partial<WorkerConnectionStatus>
): Promise<WorkerConnectionStatus> {
  const current = await getWorkerStatus();
  const next: WorkerConnectionStatus = {
    ...current,
    ...patch,
    lastHeartbeat: new Date().toISOString(),
  };
  await writeKey(KEYS.workerStatus, next);
  return next;
}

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
