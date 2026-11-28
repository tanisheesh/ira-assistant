import { NextRequest, NextResponse } from "next/server";
import {
  getFastModelName,
  getPrimaryModelName,
  isAIConfigured,
} from "@/lib/ai-client";
import { getAntiBanMetrics, setAntiBanPausedLocal } from "@/lib/anti-ban";
import { getSessionFromRequest } from "@/lib/auth";
import {
  loadContactBook,
  resolveFormattedPhone,
  resolveSavedDisplayName,
  setManualContactName,
} from "@/lib/contacts";
import { importWhatsAppTxtExport } from "@/lib/history-sync";
import {
  getAssistantName,
  getOwnerName,
  humanizeTextMentions,
} from "@/lib/mentions";
import {
  analyzeAndUpdateVoiceDna,
  ingestBulkStyleSamples,
} from "@/lib/persona";
import { processDueReminders } from "@/lib/scheduler";
import {
  deleteMemoryNote,
  isRedisConfigured,
  loadDashboardSnapshot,
  savePersonaProfile,
  setAssistantPaused,
  updateReminderStatus,
  updateTaskStatus,
  upsertChatMeta,
  upsertMemoryNote,
} from "@/lib/store";
import { ChatToneMode, MemoryCategory } from "@/lib/types";

export async function GET(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized — owner email login required" },
      { status: 401 }
    );
  }

  try {
    await loadContactBook(true);
    const newlyFired = await processDueReminders();
    const snapshot = await loadDashboardSnapshot();

    // Auto-heal numeric LID / phone chatNames, senderNames, and @mentions using the persistent Contact Book!
    const isNumeric = (s?: string) =>
      !s || /^\+?\d{7,}$/.test(s.replace(/[\s\-()]/g, ""));

    const healedChatsMeta: typeof snapshot.chatsMeta = {};
    for (const [cid, meta] of Object.entries(snapshot.chatsMeta)) {
      const resolved = !meta.isGroup
        ? resolveSavedDisplayName(cid) || resolveFormattedPhone(cid)
        : undefined;
      const finalName =
        resolved && (isNumeric(meta.name) || meta.name === "Direct Chat")
          ? resolved
          : meta.name;

      // Hide empty ghost @lid stubs (0 messages, no dossier, no preview, no saved name)
      const isEmptyGhostLid =
        !meta.isGroup &&
        isNumeric(finalName) &&
        !meta.historySummary &&
        !meta.lastMessagePreview &&
        (!meta.messageCount || meta.messageCount === 0);
      if (isEmptyGhostLid) continue;

      healedChatsMeta[cid] = {
        ...meta,
        name: finalName,
        lastMessagePreview: meta.lastMessagePreview
          ? humanizeTextMentions(meta.lastMessagePreview, meta.participantNames)
          : undefined,
      };
    }

    const healedLiveFeed = snapshot.liveFeed.map((item) => {
      const meta = healedChatsMeta[item.chatId];
      const resolvedChat =
        (!item.isGroup &&
          (resolveSavedDisplayName(item.chatId) ||
            resolveFormattedPhone(item.chatId))) ||
        (meta?.name && !isNumeric(meta.name) ? meta.name : undefined) ||
        item.chatName;
      const resolvedSender =
        !item.fromMe && isNumeric(item.senderName)
          ? resolveSavedDisplayName(item.senderName) ||
            resolveFormattedPhone(item.senderName) ||
            item.senderName
          : item.senderName;
      return {
        ...item,
        chatName: resolvedChat,
        senderName: resolvedSender,
        text: humanizeTextMentions(item.text, meta?.participantNames),
      };
    });

    const healedReminders = snapshot.reminders.map((r) => ({
      ...r,
      reminderMessage: humanizeTextMentions(r.reminderMessage, r.mentionNames),
    }));

    return NextResponse.json({
      ok: true,
      ownerEmail: session.email,
      newlyFired,
      config: {
        assistantName: getAssistantName(),
        ownerName: getOwnerName(),
        timezone: process.env.TIMEZONE || "Asia/Kolkata",
        groqConfigured: isAIConfigured(),
        groqModel: getPrimaryModelName(),
        groqFastModel: getFastModelName(),
        redisConfigured: isRedisConfigured(),
        qstashConfigured: Boolean(process.env.QSTASH_TOKEN),
      },
      antiBan: snapshot.workerStatus.antiBan || getAntiBanMetrics(snapshot.settings.paused),
      ...snapshot,
      chatsMeta: healedChatsMeta,
      liveFeed: healedLiveFeed,
      reminders: healedReminders,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: String(err) },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized — owner email login required" },
      { status: 401 }
    );
  }

  try {
    const body = (await req.json()) as {
      type:
        | "cancel_reminder"
        | "toggle_task"
        | "delete_task"
        | "add_memory"
        | "delete_memory"
        | "update_persona"
        | "train_style_samples"
        | "reanalyze_style"
        | "set_chat_tone"
        | "toggle_pause"
        | "start_full_history_sync"
        | "import_chat_txt"
        | "sync_contacts"
        | "rename_chat";
      id?: string;
      payload?: Record<string, unknown>;
    };

    switch (body.type) {
      case "cancel_reminder": {
        const updated = await updateReminderStatus(body.id || "", "cancelled");
        return NextResponse.json({ ok: true, updated });
      }

      case "toggle_task": {
        const snap = await loadDashboardSnapshot();
        const task = snap.tasks.find((t) => t.id === body.id);
        const nextStatus = task?.status === "done" ? "pending" : "done";
        const updated = await updateTaskStatus(body.id || "", nextStatus, "all");
        return NextResponse.json({ ok: true, updated });
      }

      case "delete_task": {
        const updated = await updateTaskStatus(body.id || "", "delete", "all");
        return NextResponse.json({ ok: true, updated });
      }

      case "add_memory": {
        const p = body.payload || {};
        const key = String(p.key || "").trim();
        const content = String(p.content || "").trim();
        const category = (String(p.category || "general_notes") as MemoryCategory);
        const personName = p.personName ? String(p.personName).trim() : undefined;
        if (!key || !content) {
          return NextResponse.json(
            { ok: false, error: "key and content are required" },
            { status: 400 }
          );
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
        return NextResponse.json({ ok: true, saved });
      }

      case "delete_memory": {
        const deleted = await deleteMemoryNote(body.id || "");
        return NextResponse.json({ ok: true, deleted });
      }

      case "update_persona": {
        const p = body.payload || {};
        const updated = await savePersonaProfile({
          ...(typeof p.voiceDna === "string" ? { voiceDna: p.voiceDna } : {}),
          ...(p.defaultTone === "casual" || p.defaultTone === "professional"
            ? { defaultTone: p.defaultTone }
            : {}),
          ...(Array.isArray(p.customRules)
            ? { customRules: p.customRules.map(String) }
            : {}),
        });
        return NextResponse.json({ ok: true, persona: updated });
      }

      case "train_style_samples": {
        const rawText = String(body.payload?.samplesText || "");
        const lines = rawText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const result = await ingestBulkStyleSamples(lines, "dm");
        return NextResponse.json({ ok: true, ...result });
      }

      case "reanalyze_style": {
        const profile = await analyzeAndUpdateVoiceDna(true);
        return NextResponse.json({ ok: true, persona: profile });
      }

      case "set_chat_tone": {
        const chatId = String(body.payload?.chatId || "");
        const tone = (String(body.payload?.tone || "auto") as ChatToneMode);
        if (!chatId) {
          return NextResponse.json(
            { ok: false, error: "chatId required" },
            { status: 400 }
          );
        }
        const meta = await upsertChatMeta(chatId, { tone });
        return NextResponse.json({ ok: true, meta });
      }

      case "toggle_pause": {
        const paused = Boolean(body.payload?.paused);
        const settings = await setAssistantPaused(paused);
        setAntiBanPausedLocal(paused);
        return NextResponse.json({ ok: true, settings });
      }

      case "start_full_history_sync": {
        const workerUrl = process.env.WA_WORKER_URL;
        const secret =
          process.env.BRIDGE_SECRET || "ira-super-secret-key-change-me";
        if (!workerUrl) {
          return NextResponse.json(
            { ok: false, error: "WA_WORKER_URL not configured" },
            { status: 500 }
          );
        }
        const res = await fetch(
          `${workerUrl.replace(/\/$/, "")}/relink-full-sync`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-bridge-secret": secret,
              Authorization: `Bearer ${secret}`,
            },
          }
        );
        const json = await res.json().catch(() => ({ ok: res.ok }));
        return NextResponse.json(json, { status: res.status });
      }

      case "import_chat_txt": {
        const p = body.payload || {};
        const chatName = String(p.chatName || "Imported Chat");
        const rawText = String(p.rawText || "");
        const isGroup = p.isGroup !== false;
        if (!rawText.trim()) {
          return NextResponse.json(
            { ok: false, error: "Uploaded file is empty" },
            { status: 400 }
          );
        }
        const result = await importWhatsAppTxtExport({
          chatName,
          rawText,
          isGroup,
        });
        return NextResponse.json({ ok: true, ...result });
      }

      case "sync_contacts": {
        const workerUrl = process.env.WA_WORKER_URL;
        const secret =
          process.env.BRIDGE_SECRET || "ira-super-secret-key-change-me";
        if (!workerUrl) {
          return NextResponse.json(
            { ok: false, error: "WA_WORKER_URL not configured" },
            { status: 500 }
          );
        }
        const res = await fetch(
          `${workerUrl.replace(/\/$/, "")}/sync-contacts`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-bridge-secret": secret,
              Authorization: `Bearer ${secret}`,
            },
          }
        );
        const json = await res.json().catch(() => ({ ok: res.ok }));
        return NextResponse.json(json, { status: res.status });
      }

      case "rename_chat": {
        const chatId = String(body.payload?.chatId || "").trim();
        const name = String(body.payload?.name || "").trim();
        if (!chatId || !name) {
          return NextResponse.json(
            { ok: false, error: "chatId and name are required" },
            { status: 400 }
          );
        }
        await setManualContactName(chatId, name);
        const meta = await upsertChatMeta(chatId, { name }, true);
        return NextResponse.json({ ok: true, meta });
      }

      default:
        return NextResponse.json(
          { ok: false, error: "Unknown action" },
          { status: 400 }
        );
    }
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: String(err) },
      { status: 500 }
    );
  }
}
