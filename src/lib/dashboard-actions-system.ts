import { setAntiBanPausedLocal } from "./anti-ban";
import { getBridgeSecret } from "./auth";
import {
  getLinkedChatJids,
  loadContactBook,
  resolveFormattedPhone,
  resolveSavedDisplayName,
  setManualContactName,
} from "./contacts";
import type { DashboardActionHandlerMap, DashboardActionResult } from "./dashboard-action-schemas";
import { importWhatsAppTxtExport } from "./history-import";
import { logger } from "./logger";
import { humanizeTextMentions } from "./mentions";
import {
  clearMissedPings,
  healStoredChatsAndFeed,
  purgeFullChatTrace,
  setAssistantPaused,
  setFocusMode,
  updateMorningBriefConfig,
  upsertChatMeta,
} from "./store";

async function proxyWorkerPost(
  endpoint: string,
  timeoutMs: number
): Promise<DashboardActionResult> {
  const workerUrl = process.env.WA_WORKER_URL;
  const secret = getBridgeSecret();
  if (!workerUrl || !secret) {
    return { status: 500, body: { ok: false, error: "Worker bridge not configured" } };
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
  try {
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  } catch (err) {
    logger.warn("DashboardAPI", "Worker returned a non-JSON body", {
      endpoint,
      status: res.status,
      err: String(err),
    });
    return { status: res.status, body: { ok: res.ok } };
  }
}

/** Chat, assistant-state, worker and import actions for the owner dashboard. */
export const systemActionHandlers = {
  async set_chat_tone({ payload }) {
    const meta = await upsertChatMeta(payload.chatId, { tone: payload.tone }, true);
    return { status: 200, body: { ok: true, meta } };
  },

  async update_dossier({ payload }) {
    const meta = await upsertChatMeta(
      payload.chatId,
      {
        ...(payload.historySummary !== undefined ? { historySummary: payload.historySummary } : {}),
        ...(payload.relationshipHint !== undefined
          ? { relationshipHint: payload.relationshipHint }
          : {}),
      },
      true
    );
    return { status: 200, body: { ok: true, meta } };
  },

  async rename_chat({ payload }) {
    await setManualContactName(payload.chatId, payload.name);
    const meta = await upsertChatMeta(payload.chatId, { name: payload.name }, true);
    return { status: 200, body: { ok: true, meta } };
  },

  async purge_chat({ id, payload }) {
    const chatId = payload.chatId || id;
    if (!chatId) return { status: 400, body: { ok: false, error: "chatId is required" } };
    await loadContactBook(false);
    const aliases = getLinkedChatJids(chatId);
    const res = await purgeFullChatTrace(aliases.length > 0 ? aliases : [chatId], payload.mode);
    return { status: 200, body: { ok: true, ...res } };
  },

  async toggle_pause({ payload }) {
    const settings = await setAssistantPaused(payload.paused);
    setAntiBanPausedLocal(payload.paused);
    return { status: 200, body: { ok: true, settings } };
  },

  async toggle_focus({ payload }) {
    const { active } = payload;
    const focus = await setFocusMode({
      active,
      reason: payload.reason || "busy",
      autoReplyInDms: payload.autoReplyInDms,
      untilISO: active
        ? new Date(Date.now() + payload.durationMinutes * 60_000).toISOString()
        : null,
      startedAt: active ? new Date().toISOString() : null,
    });
    if (!active) await clearMissedPings();
    return { status: 200, body: { ok: true, focus } };
  },

  async update_morning_brief({ payload }) {
    const morningBrief = await updateMorningBriefConfig(payload);
    return { status: 200, body: { ok: true, morningBrief } };
  },

  async import_chat_txt({ payload }) {
    if (!payload.rawText.trim()) {
      return { status: 400, body: { ok: false, error: "Uploaded file is empty" } };
    }
    const result = await importWhatsAppTxtExport({
      chatName: payload.chatName || "Imported Chat",
      rawText: payload.rawText,
      isGroup: payload.isGroup,
    });
    return { status: 200, body: { ok: true, ...result } };
  },

  async heal_dossiers() {
    await loadContactBook(true);
    const healed = await healStoredChatsAndFeed(
      (cid) => resolveSavedDisplayName(cid) || resolveFormattedPhone(cid),
      (summary, pNames) => humanizeTextMentions(summary, pNames || {})
    );
    return { status: 200, body: { ok: true, ...healed } };
  },

  start_full_history_sync: () => proxyWorkerPost("/relink-full-sync", 10_000),
  disconnect_whatsapp: () => proxyWorkerPost("/disconnect-whatsapp", 10_000),
  sync_contacts: () => proxyWorkerPost("/sync-contacts", 20_000),
} satisfies Partial<DashboardActionHandlerMap>;
