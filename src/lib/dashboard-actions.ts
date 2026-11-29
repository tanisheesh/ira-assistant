import { setAntiBanPausedLocal } from "./anti-ban";
import { getBridgeSecret } from "./auth";
import {
  getLinkedChatJids,
  loadContactBook,
  resolveFormattedPhone,
  resolveSavedDisplayName,
  setManualContactName,
} from "./contacts";
import { importWhatsAppTxtExport } from "./history-sync";
import { compactAndCleanMemories } from "./memory";
import { getOwnerName, humanizeTextMentions } from "./mentions";
import { analyzeAndUpdateVoiceDna, ingestBulkStyleSamples } from "./persona";
import { scheduleQStashCallback } from "./scheduler";
import {
  addReminder,
  addTask,
  clearMissedPings,
  deleteMemoryNote,
  healStoredChatsAndFeed,
  loadDashboardSnapshot,
  purgeFullChatTrace,
  savePersonaProfile,
  setAssistantPaused,
  setFocusMode,
  settleExpense,
  updateMorningBriefConfig,
  updateReminder,
  updateReminderStatus,
  updateTaskStatus,
  upsertChatMeta,
  upsertMemoryNote,
} from "./store";
import { ChatToneMode, MemoryCategory, RecurrenceRule, ScheduledReminder } from "./types";
import { DASHBOARD_PATCH_TYPES } from "./validators";

export type DashboardPatchType = (typeof DASHBOARD_PATCH_TYPES)[number];

export interface DashboardActionInput {
  type: DashboardPatchType;
  id?: string;
  payload?: Record<string, unknown>;
}

export interface DashboardActionResult {
  status: number;
  body: Record<string, unknown>;
}

type ActionHandler = (input: DashboardActionInput) => Promise<DashboardActionResult>;

async function proxyWorkerPost(
  endpoint: string,
  timeoutMs: number
): Promise<DashboardActionResult> {
  const workerUrl = process.env.WA_WORKER_URL;
  const secret = getBridgeSecret();
  if (!workerUrl || !secret) {
    return {
      status: 500,
      body: { ok: false, error: "Worker bridge not configured" },
    };
  }
  const res = await fetch(`${workerUrl.replace(/\/$/, "")}${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-bridge-secret": secret,
      Authorization: `Bearer ${secret}`,
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await res.json().catch(() => ({ ok: res.ok }))) as Record<string, unknown>;
  return { status: res.status, body: json };
}

const ACTION_HANDLERS: Record<DashboardPatchType, ActionHandler> = {
  async create_reminder({ payload = {} }) {
    const taskDescription = String(payload.taskDescription || "").trim();
    const triggerAt = String(payload.triggerAt || "").trim();
    const recurrence = String(payload.recurrence || "none") as RecurrenceRule;
    if (!taskDescription || !triggerAt || Number.isNaN(Date.parse(triggerAt))) {
      return {
        status: 400,
        body: { ok: false, error: "Valid taskDescription and triggerAt required" },
      };
    }
    const snap = await loadDashboardSnapshot();
    const targetChatId =
      String(payload.chatId || "") || snap.workerStatus.ownerJid || "web_console@local";
    const newRem: ScheduledReminder = {
      id: `rem_${Date.now().toString(36)}`,
      chatId: targetChatId,
      chatName: String(payload.chatName || `${getOwnerName()} (Personal)`),
      targetChatId,
      targetChatName: String(payload.chatName || `${getOwnerName()} (Personal)`),
      createdAt: new Date().toISOString(),
      triggerAt: new Date(triggerAt).toISOString(),
      recurrence,
      taskDescription,
      reminderMessage:
        String(payload.reminderMessage || "").trim() ||
        `Hey ${getOwnerName()}! ⏰ Reminder: ${taskDescription}`,
      mentionedJids: [],
      status: "pending",
      occurrenceCount: 0,
    };
    const qId = await scheduleQStashCallback(newRem);
    if (qId) newRem.qstashMessageId = qId;
    await addReminder(newRem);
    return { status: 200, body: { ok: true, reminder: newRem } };
  },

  async edit_reminder({ id = "", payload = {} }) {
    const updated = await updateReminder(id, {
      ...(typeof payload.taskDescription === "string" && payload.taskDescription.trim()
        ? { taskDescription: payload.taskDescription.trim() }
        : {}),
      ...(typeof payload.reminderMessage === "string" && payload.reminderMessage.trim()
        ? { reminderMessage: payload.reminderMessage.trim() }
        : {}),
      ...(typeof payload.triggerAt === "string" &&
      payload.triggerAt.trim() &&
      !Number.isNaN(Date.parse(payload.triggerAt))
        ? { triggerAt: new Date(payload.triggerAt).toISOString() }
        : {}),
    });
    if (updated && updated.status === "pending") {
      void scheduleQStashCallback(updated);
    }
    return { status: 200, body: { ok: true, updated } };
  },

  async cancel_reminder({ id = "" }) {
    const updated = await updateReminderStatus(id, "cancelled");
    return { status: 200, body: { ok: true, updated } };
  },

  async add_task({ payload = {} }) {
    const title = String(payload.title || "").trim();
    if (!title) {
      return { status: 400, body: { ok: false, error: "title required" } };
    }
    const saved = await addTask({
      id: `task_${Date.now().toString(36)}`,
      chatId: String(payload.chatId || "personal"),
      chatName: String(payload.chatName || "Personal"),
      title,
      assigneeName: payload.assigneeName ? String(payload.assigneeName).trim() : undefined,
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    return { status: 200, body: { ok: true, task: saved } };
  },

  async toggle_task({ id = "" }) {
    const snap = await loadDashboardSnapshot();
    const task = snap.tasks.find((t) => t.id === id);
    const nextStatus = task?.status === "done" ? "pending" : "done";
    const updated = await updateTaskStatus(id, nextStatus, "all");
    return { status: 200, body: { ok: true, updated } };
  },

  async delete_task({ id = "" }) {
    const updated = await updateTaskStatus(id, "delete", "all");
    return { status: 200, body: { ok: true, updated } };
  },

  async settle_expense({ id = "" }) {
    const settled = await settleExpense(id, "all");
    return { status: 200, body: { ok: true, settled } };
  },

  async add_memory({ payload = {} }) {
    const key = String(payload.key || "").trim();
    const content = String(payload.content || "").trim();
    const category = String(payload.category || "general_notes") as MemoryCategory;
    const personName = payload.personName ? String(payload.personName).trim() : undefined;
    if (!key || !content) {
      return {
        status: 400,
        body: { ok: false, error: "key and content are required" },
      };
    }
    const now = new Date().toISOString();
    const saved = await upsertMemoryNote({
      id: `mem_${Date.now().toString(36)}`,
      category,
      key,
      content,
      personName,
      tags: [],
      source: "explicit",
      createdAt: now,
      updatedAt: now,
    });
    return { status: 200, body: { ok: true, saved } };
  },

  async delete_memory({ id = "" }) {
    const deleted = await deleteMemoryNote(id);
    return { status: 200, body: { ok: true, deleted } };
  },

  async compact_memories() {
    const stats = await compactAndCleanMemories();
    return { status: 200, body: { ok: true, ...stats } };
  },

  async update_persona({ payload = {} }) {
    const updated = await savePersonaProfile({
      ...(typeof payload.voiceDna === "string" ? { voiceDna: payload.voiceDna } : {}),
      ...(payload.defaultTone === "casual" || payload.defaultTone === "professional"
        ? { defaultTone: payload.defaultTone }
        : {}),
      ...(Array.isArray(payload.customRules)
        ? { customRules: payload.customRules.map(String) }
        : {}),
    });
    return { status: 200, body: { ok: true, persona: updated } };
  },

  async train_style_samples({ payload = {} }) {
    const rawText = String(payload.samplesText || "");
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const result = await ingestBulkStyleSamples(lines, "dm");
    return { status: 200, body: { ok: true, ...result } };
  },

  async reanalyze_style() {
    const profile = await analyzeAndUpdateVoiceDna(true);
    return { status: 200, body: { ok: true, persona: profile } };
  },

  async set_chat_tone({ payload = {} }) {
    const chatId = String(payload.chatId || "");
    const tone = String(payload.tone || "auto") as ChatToneMode;
    if (!chatId) {
      return { status: 400, body: { ok: false, error: "chatId required" } };
    }
    const meta = await upsertChatMeta(chatId, { tone }, true);
    return { status: 200, body: { ok: true, meta } };
  },

  async update_dossier({ payload = {} }) {
    const chatId = String(payload.chatId || "");
    if (!chatId) {
      return { status: 400, body: { ok: false, error: "chatId required" } };
    }
    const patch: { historySummary?: string; relationshipHint?: string } = {};
    if (typeof payload.historySummary === "string") {
      patch.historySummary = payload.historySummary.trim();
    }
    if (typeof payload.relationshipHint === "string") {
      patch.relationshipHint = payload.relationshipHint.trim();
    }
    const meta = await upsertChatMeta(chatId, patch, true);
    return { status: 200, body: { ok: true, meta } };
  },

  async toggle_pause({ payload = {} }) {
    const paused = Boolean(payload.paused);
    const settings = await setAssistantPaused(paused);
    setAntiBanPausedLocal(paused);
    return { status: 200, body: { ok: true, settings } };
  },

  async toggle_focus({ payload = {} }) {
    const active = Boolean(payload.active);
    const mins = Number(payload.durationMinutes || 120);
    const focus = await setFocusMode({
      active,
      reason: String(payload.reason || "busy"),
      autoReplyInDms: Boolean(payload.autoReplyInDms),
      untilISO: active ? new Date(Date.now() + Math.max(5, mins) * 60_000).toISOString() : null,
      startedAt: active ? new Date().toISOString() : null,
    });
    if (!active) await clearMissedPings();
    return { status: 200, body: { ok: true, focus } };
  },

  async update_morning_brief({ payload = {} }) {
    const cfg = await updateMorningBriefConfig({
      ...(typeof payload.enabled === "boolean" ? { enabled: payload.enabled } : {}),
      ...(typeof payload.hour === "number" ? { hour: payload.hour } : {}),
      ...(typeof payload.minute === "number" ? { minute: payload.minute } : {}),
    });
    return { status: 200, body: { ok: true, morningBrief: cfg } };
  },

  async start_full_history_sync() {
    return proxyWorkerPost("/relink-full-sync", 10_000);
  },

  async disconnect_whatsapp() {
    return proxyWorkerPost("/disconnect-whatsapp", 10_000);
  },

  async import_chat_txt({ payload = {} }) {
    const chatName = String(payload.chatName || "Imported Chat");
    const rawText = String(payload.rawText || "");
    const isGroup = payload.isGroup !== false;
    if (!rawText.trim()) {
      return {
        status: 400,
        body: { ok: false, error: "Uploaded file is empty" },
      };
    }
    const result = await importWhatsAppTxtExport({ chatName, rawText, isGroup });
    return { status: 200, body: { ok: true, ...result } };
  },

  async sync_contacts() {
    return proxyWorkerPost("/sync-contacts", 20_000);
  },

  async heal_dossiers() {
    await loadContactBook(true);
    const healed = await healStoredChatsAndFeed(
      (cid) => resolveSavedDisplayName(cid) || resolveFormattedPhone(cid),
      (summary, pNames) => humanizeTextMentions(summary, pNames || {})
    );
    return { status: 200, body: { ok: true, ...healed } };
  },

  async rename_chat({ payload = {} }) {
    const chatId = String(payload.chatId || "").trim();
    const name = String(payload.name || "").trim();
    if (!chatId || !name) {
      return {
        status: 400,
        body: { ok: false, error: "chatId and name are required" },
      };
    }
    await setManualContactName(chatId, name);
    const meta = await upsertChatMeta(chatId, { name }, true);
    return { status: 200, body: { ok: true, meta } };
  },

  async purge_chat({ id, payload = {} }) {
    const chatId = String(payload.chatId || id || "").trim();
    const mode = payload.mode === "clear" ? "clear" : "delete";
    if (!chatId) {
      return { status: 400, body: { ok: false, error: "chatId is required" } };
    }
    await loadContactBook(false);
    const aliases = getLinkedChatJids(chatId);
    const res = await purgeFullChatTrace(aliases.length > 0 ? aliases : [chatId], mode);
    return { status: 200, body: { ok: true, ...res } };
  },
};

export async function executeDashboardAction(
  input: DashboardActionInput
): Promise<DashboardActionResult> {
  const handler = ACTION_HANDLERS[input.type];
  if (!handler) {
    return { status: 400, body: { ok: false, error: "Unknown action" } };
  }
  return handler(input);
}
