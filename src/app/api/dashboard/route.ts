import { NextRequest, NextResponse } from "next/server";
import {
  getFastModelName,
  getPaidAiUsageToday,
  getPrimaryModelName,
  isAIConfigured,
} from "@/lib/ai-client";
import { getAntiBanMetrics } from "@/lib/anti-ban";
import { rateLimitedResponse, unauthorizedResponse } from "@/lib/api/route-guards";
import { getSessionFromRequest } from "@/lib/auth";
import { IRA_CHAT_HISTORY_WINDOW } from "@/lib/ira-chat-merge";
import { loadContactBook, resolveFormattedPhone, resolveSavedDisplayName } from "@/lib/contacts";
import { executeDashboardAction } from "@/lib/dashboard-actions";
import { logger } from "@/lib/logger";
import { getAssistantName, getOwnerName, humanizeTextMentions } from "@/lib/mentions";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import {
  getChatHistory,
  getChatMeta,
  isRedisConfigured,
  loadConnectionSnapshot,
  loadDashboardSnapshot,
} from "@/lib/store";
import { dashboardPatchSchema, dashboardQuerySchema } from "@/lib/validators";

const isNumericLabel = (s?: string) => !s || /^\+?\d{7,}$/.test(s.replace(/[\s\-()]/g, ""));

const OWNER_LOGIN_REQUIRED = "Unauthorized — owner email login required";

/**
 * Per-owner GET budgets per minute. One open tab polls ~20/min (chat 4s + snapshot 15s) and QR
 * relinking 30/min, so these leave room for several tabs/devices; the heavy backup export is tight.
 */
const GET_LIMITS = {
  status: { bucket: "dashboard_get_status", limit: 240 },
  backup: { bucket: "dashboard_get_export", limit: 5 },
  default: { bucket: "dashboard_get", limit: 240 },
} as const;

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return unauthorizedResponse(OWNER_LOGIN_REQUIRED);

  const query = dashboardQuerySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!query.success) {
    return NextResponse.json(
      { ok: false, error: query.error.issues[0]?.message || "Invalid query" },
      { status: 400 }
    );
  }
  const limits = GET_LIMITS[query.data.view ?? query.data.export ?? "default"];
  const rl = await checkRateLimit({
    bucket: limits.bucket,
    identifier: session.email,
    limit: limits.limit,
    windowSeconds: 60,
  });
  if (!rl.allowed) return rateLimitedResponse(rl);

  try {
    // Lightweight QR/connection poll: worker status + sync state only (~2 Redis commands).
    if (query.data.view === "status") {
      const status = await loadConnectionSnapshot();
      return NextResponse.json(
        { ok: true, ...status },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    // 5-min cached contact book (avoids re-downloading 376KB from Redis on every poll!)
    await loadContactBook(false);

    if (query.data.export === "backup") {
      const snapshot = await loadDashboardSnapshot();
      const dateStr = new Date().toISOString().slice(0, 10);
      const backupPayload = {
        exportedAt: new Date().toISOString(),
        service: "ira-assistant",
        memories: snapshot.memories,
        chatsMeta: snapshot.chatsMeta,
        reminders: snapshot.reminders,
        tasks: snapshot.tasks,
        expenses: snapshot.expenses,
        persona: snapshot.persona,
        morningBrief: snapshot.morningBrief,
      };
      return new NextResponse(JSON.stringify(backupPayload, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="ira-backup-${dateStr}.json"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const chatHistoryId = query.data.chatHistory;
    if (chatHistoryId) {
      const [meta, rawMessages] = await Promise.all([
        getChatMeta(chatHistoryId),
        getChatHistory(chatHistoryId, IRA_CHAT_HISTORY_WINDOW),
      ]);
      const messages = rawMessages.map((m) => ({
        ...m,
        senderName:
          !m.fromMe && isNumericLabel(m.senderName)
            ? resolveSavedDisplayName(m.senderJid) ||
              resolveFormattedPhone(m.senderJid) ||
              m.senderName
            : m.senderName,
        text: humanizeTextMentions(m.text, meta?.participantNames),
      }));
      return NextResponse.json({ ok: true, chatId: chatHistoryId, meta, messages });
    }

    const [snapshot, paidAiUsage] = await Promise.all([
      loadDashboardSnapshot(),
      getPaidAiUsageToday(),
    ]);
    const healedChatsMeta: typeof snapshot.chatsMeta = Object.create(null);

    for (const [cid, meta] of Object.entries(snapshot.chatsMeta)) {
      const resolved = !meta.isGroup
        ? resolveSavedDisplayName(cid) || resolveFormattedPhone(cid)
        : undefined;
      const finalName =
        resolved && (isNumericLabel(meta.name) || meta.name === "Direct Chat")
          ? resolved
          : meta.name;

      const isEmptyGhostLid =
        !meta.isGroup &&
        isNumericLabel(finalName) &&
        !meta.historySummary &&
        !meta.lastMessagePreview &&
        (!meta.messageCount || meta.messageCount === 0);
      if (isEmptyGhostLid) continue;

      healedChatsMeta[cid] = {
        ...meta,
        name: finalName,
        historySummary: meta.historySummary
          ? humanizeTextMentions(meta.historySummary, meta.participantNames)
          : undefined,
        lastMessagePreview: meta.lastMessagePreview
          ? humanizeTextMentions(meta.lastMessagePreview, meta.participantNames)
          : undefined,
      };
    }

    const healedLiveFeed = snapshot.liveFeed.map((item) => {
      const meta = healedChatsMeta[item.chatId];
      const resolvedChat =
        (!item.isGroup &&
          (resolveSavedDisplayName(item.chatId) || resolveFormattedPhone(item.chatId))) ||
        (meta?.name && !isNumericLabel(meta.name) ? meta.name : undefined) ||
        item.chatName;
      const resolvedSender =
        !item.fromMe && isNumericLabel(item.senderName)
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
      config: {
        assistantName: getAssistantName(),
        ownerName: getOwnerName(),
        timezone: process.env.TIMEZONE || "Asia/Kolkata",
        groqConfigured: isAIConfigured(),
        groqModel: getPrimaryModelName(),
        groqFastModel: getFastModelName(),
        githubConfigured: Boolean(process.env.GITHUB_TOKEN),
        redisConfigured: isRedisConfigured(),
        qstashConfigured: Boolean(process.env.QSTASH_TOKEN),
      },
      antiBan: snapshot.workerStatus.antiBan || getAntiBanMetrics(snapshot.settings.paused),
      paidAiUsage,
      ...snapshot,
      chatsMeta: healedChatsMeta,
      liveFeed: healedLiveFeed,
      reminders: healedReminders,
    });
  } catch (err) {
    logger.error("DashboardAPI", "GET snapshot failed", err);
    return NextResponse.json(
      { ok: false, error: "Failed to load dashboard state" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return unauthorizedResponse(OWNER_LOGIN_REQUIRED);

  const rl = await checkRateLimit({
    bucket: "dashboard_patch",
    identifier: `${session.email}:${getClientIp(req)}`,
    limit: 60,
    windowSeconds: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many requests. Please slow down." },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSeconds) },
      }
    );
  }

  try {
    const rawBody: unknown = await req.json().catch(() => null);
    const parsed = dashboardPatchSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: parsed.error.issues[0]?.message || "Invalid dashboard action",
        },
        { status: 400 }
      );
    }

    const result = await executeDashboardAction(parsed.data);
    return NextResponse.json(result.body, { status: result.status });
  } catch (err) {
    logger.error("DashboardAPI", "PATCH action failed", err);
    return NextResponse.json({ ok: false, error: "Internal server error" }, { status: 500 });
  }
}
