import { ScheduledReminder } from "../types";
import { KEEP, updateJsonKey } from "./cas";
import { readKey, STORE_KEYS } from "./redis-core";

const MAX_REMINDERS = 300;
const WATCH_CACHE_TTL_MS = 30_000;
let watchCache: { at: number; list: ScheduledReminder[] } | null = null;

export async function listReminders(
  chatId?: string,
  status?: ScheduledReminder["status"]
): Promise<ScheduledReminder[]> {
  const all = await readKey<ScheduledReminder[]>(STORE_KEYS.reminders, [], true);
  return all.filter((r) => {
    if (chatId && chatId !== "all" && r.chatId !== chatId && r.targetChatId !== chatId) {
      return false;
    }
    if (status && r.status !== status) return false;
    return true;
  });
}

/**
 * Pending Follow-Up Radar reminders, cached 30s so the worker does not read the whole
 * reminders blob for every incoming message (Upstash command budget).
 */
export async function listPendingWatchReminders(chatId: string): Promise<ScheduledReminder[]> {
  const now = Date.now();
  if (!watchCache || now - watchCache.at > WATCH_CACHE_TTL_MS) {
    const pending = await listReminders("all", "pending");
    watchCache = { at: now, list: pending.filter((r) => r.watchForReplyFromJid) };
  }
  return watchCache.list.filter((r) => r.chatId === chatId || r.targetChatId === chatId);
}

function invalidateWatchCache() {
  watchCache = null;
}

export async function addReminder(reminder: ScheduledReminder): Promise<ScheduledReminder> {
  await updateJsonKey<ScheduledReminder[]>(STORE_KEYS.reminders, [], (all) =>
    [reminder, ...all.filter((r) => r.id !== reminder.id)].slice(0, MAX_REMINDERS)
  );
  invalidateWatchCache();
  return reminder;
}

export async function getDueReminders(now = new Date()): Promise<ScheduledReminder[]> {
  const all = await readKey<ScheduledReminder[]>(STORE_KEYS.reminders, [], true);
  const nowMs = now.getTime();
  return all.filter((r) => r.status === "pending" && new Date(r.triggerAt).getTime() <= nowMs);
}

export async function updateReminder(
  id: string,
  patch: Partial<ScheduledReminder>
): Promise<ScheduledReminder | null> {
  if (!id) return null;
  let updated: ScheduledReminder | null = null;
  await updateJsonKey<ScheduledReminder[]>(STORE_KEYS.reminders, [], (all) => {
    const idx = all.findIndex((r) => r.id === id);
    if (idx === -1) {
      updated = null;
      return KEEP;
    }
    const next = all.slice();
    next[idx] = { ...next[idx], ...patch };
    updated = next[idx];
    return next;
  });
  invalidateWatchCache();
  return updated;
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
