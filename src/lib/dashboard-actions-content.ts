import type { DashboardActionHandlerMap } from "./dashboard-action-schemas";
import { getOwnerName } from "./mentions";
import { analyzeAndUpdateVoiceDna, ingestBulkStyleSamples } from "./persona";
import { compactAndCleanMemories } from "./memory";
import { scheduleQStashCallback } from "./scheduler";
import {
  addReminder,
  addTask,
  deleteMemoryNote,
  loadDashboardSnapshot,
  savePersonaProfile,
  settleExpense,
  updateReminder,
  updateReminderStatus,
  updateTaskStatus,
  upsertMemoryNote,
} from "./store";
import type { ScheduledReminder } from "./types";
import { WEB_CONSOLE_CHAT_ID } from "./web-console";

/** Reminders, tasks, expenses, memories and persona actions for the owner dashboard. */
export const contentActionHandlers = {
  async create_reminder({ payload }) {
    const snap = await loadDashboardSnapshot();
    const targetChatId = payload.chatId || snap.workerStatus.ownerJid || WEB_CONSOLE_CHAT_ID;
    const chatName = payload.chatName || `${getOwnerName()} (Personal)`;
    const reminder: ScheduledReminder = {
      id: `rem_${Date.now().toString(36)}`,
      chatId: targetChatId,
      chatName,
      targetChatId,
      targetChatName: chatName,
      createdAt: new Date().toISOString(),
      triggerAt: new Date(payload.triggerAt).toISOString(),
      recurrence: payload.recurrence,
      taskDescription: payload.taskDescription,
      reminderMessage:
        payload.reminderMessage || `Hey ${getOwnerName()}! ⏰ Reminder: ${payload.taskDescription}`,
      mentionedJids: [],
      status: "pending",
      occurrenceCount: 0,
    };
    const qId = await scheduleQStashCallback(reminder);
    if (qId) reminder.qstashMessageId = qId;
    await addReminder(reminder);
    return { status: 200, body: { ok: true, reminder } };
  },

  async edit_reminder({ id, payload }) {
    const updated = await updateReminder(id, {
      ...(payload.taskDescription ? { taskDescription: payload.taskDescription } : {}),
      ...(payload.reminderMessage ? { reminderMessage: payload.reminderMessage } : {}),
      ...(payload.triggerAt ? { triggerAt: new Date(payload.triggerAt).toISOString() } : {}),
    });
    if (updated && updated.status === "pending") {
      await scheduleQStashCallback(updated);
    }
    return { status: 200, body: { ok: true, updated } };
  },

  async cancel_reminder({ id }) {
    const updated = await updateReminderStatus(id, "cancelled");
    return { status: 200, body: { ok: true, updated } };
  },

  async add_task({ payload }) {
    const task = await addTask({
      id: `task_${Date.now().toString(36)}`,
      chatId: payload.chatId || "personal",
      chatName: payload.chatName || "Personal",
      title: payload.title,
      assigneeName: payload.assigneeName || undefined,
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    return { status: 200, body: { ok: true, task } };
  },

  async toggle_task({ id }) {
    const snap = await loadDashboardSnapshot();
    const task = snap.tasks.find((t) => t.id === id);
    const nextStatus = task?.status === "done" ? "pending" : "done";
    const updated = await updateTaskStatus(id, nextStatus, "all");
    return { status: 200, body: { ok: true, updated } };
  },

  async delete_task({ id }) {
    const updated = await updateTaskStatus(id, "delete", "all");
    return { status: 200, body: { ok: true, updated } };
  },

  async settle_expense({ id }) {
    const settled = await settleExpense(id, "all");
    return { status: 200, body: { ok: true, settled } };
  },

  async add_memory({ payload }) {
    const now = new Date().toISOString();
    const saved = await upsertMemoryNote({
      id: `mem_${Date.now().toString(36)}`,
      category: payload.category,
      key: payload.key,
      content: payload.content,
      personName: payload.personName || undefined,
      tags: [],
      source: "explicit",
      createdAt: now,
      updatedAt: now,
    });
    return { status: 200, body: { ok: true, saved } };
  },

  async delete_memory({ id }) {
    const deleted = await deleteMemoryNote(id);
    return { status: 200, body: { ok: true, deleted } };
  },

  async compact_memories() {
    const stats = await compactAndCleanMemories();
    return { status: 200, body: { ok: true, ...stats } };
  },

  async update_persona({ payload }) {
    const persona = await savePersonaProfile({
      ...(payload.voiceDna !== undefined ? { voiceDna: payload.voiceDna } : {}),
      ...(payload.defaultTone ? { defaultTone: payload.defaultTone } : {}),
      ...(payload.customRules ? { customRules: payload.customRules } : {}),
    });
    return { status: 200, body: { ok: true, persona } };
  },

  async train_style_samples({ payload }) {
    const lines = payload.samplesText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const result = await ingestBulkStyleSamples(lines, "dm");
    return { status: 200, body: { ok: true, ...result } };
  },

  async reanalyze_style() {
    const persona = await analyzeAndUpdateVoiceDna(true);
    return { status: 200, body: { ok: true, persona } };
  },
} satisfies Partial<DashboardActionHandlerMap>;
