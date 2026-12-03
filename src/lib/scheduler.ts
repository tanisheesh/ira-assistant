import { calculateReminderStaggerMs, sleep } from "./anti-ban";
import { logger } from "./logger";
import { sendOwnerPushNotification } from "./push";
import {
  appendAssistantSignature,
  getBareIdFromJid,
  humanizeTextMentions,
  normalizeJid,
} from "./mentions";
import { buildMorningBriefMessage } from "./skills";
import {
  acquireReminderFireLock,
  appendActivityLog,
  getAssistantSettings,
  getDueReminders,
  getMorningBriefConfig,
  getRawFocusMode,
  listPendingWatchReminders,
  listReminders,
  setFocusMode,
  takeAllMissedPings,
  updateMorningBriefConfig,
  updateReminder,
  updateReminderStatus,
} from "./store";
import { RecurrenceRule, ScheduledReminder } from "./types";
import { getQStashSigningKeys } from "./qstash-signature";

type DirectWhatsAppSender = (payload: {
  chatId: string;
  text: string;
  mentions?: string[];
  isScheduled?: boolean;
}) => Promise<boolean>;

let localWhatsAppSender: DirectWhatsAppSender | null = null;

export function registerLocalWhatsAppSender(sender: DirectWhatsAppSender) {
  localWhatsAppSender = sender;
}

/**
 * Helper to inspect weekday (0=Sun..6=Sat) in configured IANA timezone (default Asia/Kolkata)
 */
function getLocalWeekday(date: Date, tz = process.env.TIMEZONE || "Asia/Kolkata"): number {
  const wd = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
  }).format(date);
  const map: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return map[wd] ?? date.getUTCDay();
}

/**
 * Computes the next trigger ISO timestamp for recurring reminders (`daily`, `weekdays`, `weekly`, `monthly`).
 * Fixes month-end rollover (Jan 31 -> Feb 28 instead of Mar 3) and honors configured TIMEZONE!
 */
export function computeNextRecurrenceISO(
  currentTriggerISO: string,
  recurrence: RecurrenceRule
): string | null {
  if (!recurrence || recurrence === "none") return null;

  const base = new Date(currentTriggerISO);
  if (Number.isNaN(base.getTime())) return null;

  const originalDay = base.getUTCDate();
  const next = new Date(base.getTime());
  const now = Date.now();
  const tz = process.env.TIMEZONE || "Asia/Kolkata";

  const advanceOnce = () => {
    switch (recurrence) {
      case "daily":
        next.setUTCDate(next.getUTCDate() + 1);
        break;
      case "weekdays":
        do {
          next.setUTCDate(next.getUTCDate() + 1);
          const day = getLocalWeekday(next, tz);
          if (day !== 0 && day !== 6) break;
        } while (true);
        break;
      case "weekly":
        next.setUTCDate(next.getUTCDate() + 7);
        break;
      case "monthly": {
        const targetYear = next.getUTCFullYear();
        const targetMonth = next.getUTCMonth() + 1;
        const maxDayInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
        next.setUTCDate(1);
        next.setUTCMonth(targetMonth);
        next.setUTCDate(Math.min(originalDay, maxDayInTargetMonth));
        break;
      }
      default:
        break;
    }
  };

  let guard = 0;
  do {
    advanceOnce();
    guard++;
  } while (next.getTime() <= now && guard < 366);

  return next.toISOString();
}

export async function dispatchWhatsAppMessage(payload: {
  chatId: string;
  text: string;
  mentions?: string[];
  isScheduled?: boolean;
}): Promise<boolean> {
  if (localWhatsAppSender) {
    return localWhatsAppSender(payload);
  }

  const workerUrl = process.env.WA_WORKER_URL;
  const secret = process.env.BRIDGE_SECRET?.trim();
  const hfToken = process.env.WA_WORKER_HF_TOKEN;

  if (workerUrl) {
    if (!secret) {
      logger.error(
        "IraScheduler",
        "BRIDGE_SECRET is not configured — refusing unsigned dispatch to WA_WORKER_URL"
      );
      return false;
    }
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-bridge-secret": secret,
        Authorization: hfToken ? `Bearer ${hfToken}` : `Bearer ${secret}`,
      };
      const res = await fetch(`${workerUrl.replace(/\/$/, "")}/send`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return true;
    } catch (err) {
      logger.error("IraScheduler", "Failed to reach WA_WORKER_URL", err);
    }
  }

  return false;
}

export async function scheduleQStashCallback(reminder: ScheduledReminder): Promise<string | null> {
  const qstashToken = process.env.QSTASH_TOKEN;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;

  if (!qstashToken || !appUrl || appUrl.includes("localhost") || appUrl.includes("127.0.0.1")) {
    return null;
  }
  if (getQStashSigningKeys().length === 0) {
    logger.warn(
      "IraScheduler",
      "QSTASH_*_SIGNING_KEY missing: /api/remind will reject this callback until they are set"
    );
  }

  const qstashBase = (process.env.QSTASH_URL || "https://qstash.upstash.io").replace(/\/$/, "");
  const targetEndpoint = `${appUrl.replace(/\/$/, "")}/api/remind`;
  const notBeforeUnix = Math.floor(new Date(reminder.triggerAt).getTime() / 1000);

  try {
    const res = await fetch(`${qstashBase}/v2/publish/${targetEndpoint}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${qstashToken}`,
        "Content-Type": "application/json",
        "Upstash-Not-Before": String(notBeforeUnix),
        "Upstash-Retries": "3",
      },
      // QStash signs each delivery (`Upstash-Signature`), so no shared secret travels in the body.
      body: JSON.stringify({ reminderId: reminder.id }),
      signal: AbortSignal.timeout(8000),
    });

    if (res.ok) {
      const data = (await res.json()) as { messageId?: string };
      return data.messageId || null;
    }
  } catch (err) {
    logger.error("IraScheduler", "QStash schedule error", err);
  }

  return null;
}

/**
 * Executes a single reminder by ID with an ATOMIC Redis `SET NX EX` lock -> ZERO double-fires!
 */
export async function fireReminderById(
  reminderId: string
): Promise<{ fired: boolean; reminder?: ScheduledReminder }> {
  const settings = await getAssistantSettings();
  if (settings.paused) return { fired: false };

  // Atomic distributed lock prevents Worker + QStash + Manual Click from ever double-firing!
  const locked = await acquireReminderFireLock(reminderId, 60);
  if (!locked) {
    return { fired: false };
  }

  const all = await listReminders();
  const reminder = all.find((r) => r.id === reminderId);

  if (!reminder || reminder.status !== "pending") {
    return { fired: false, reminder };
  }

  const destinationChatId = reminder.targetChatId || reminder.chatId;
  const finalMessage = appendAssistantSignature(reminder.reminderMessage);

  const delivered = await dispatchWhatsAppMessage({
    chatId: destinationChatId,
    text: finalMessage,
    mentions: reminder.mentionedJids,
    isScheduled: true,
  });

  if (!delivered && destinationChatId !== "web_console@local") {
    logger.warn(
      "IraScheduler",
      "Reminder delivery failed/refused — preserving pending occurrence for retry",
      { reminderId: reminder.id }
    );
    return { fired: false, reminder };
  }

  const occurrenceCount = (reminder.occurrenceCount || 0) + 1;
  const nextTriggerISO = computeNextRecurrenceISO(reminder.triggerAt, reminder.recurrence);

  if (nextTriggerISO) {
    const updated = await updateReminder(reminder.id, {
      triggerAt: nextTriggerISO,
      sentAt: new Date().toISOString(),
      occurrenceCount,
    });
    if (updated) {
      void scheduleQStashCallback(updated);
    }
  } else {
    await updateReminderStatus(reminder.id, "sent", { occurrenceCount });
  }

  await appendActivityLog({
    type: "reminder_fired",
    chatId: destinationChatId,
    chatName: reminder.targetChatName || reminder.chatName,
    input: `${
      reminder.recurrence !== "none" ? `[${reminder.recurrence}] ` : ""
    }${reminder.taskDescription}`,
    output: humanizeTextMentions(finalMessage, reminder.mentionNames),
  });

  void sendOwnerPushNotification({
    title: `Reminder sent (${reminder.targetChatName || reminder.chatName || "WhatsApp"})`,
    body: reminder.taskDescription,
    tag: `ira-rem-${reminder.id}`,
    url: "/",
  });

  return { fired: true, reminder };
}

export async function processDueReminders(): Promise<ScheduledReminder[]> {
  const settings = await getAssistantSettings();
  if (settings.paused) return [];

  const due = await getDueReminders(new Date());
  const firedList: ScheduledReminder[] = [];

  for (let i = 0; i < due.length; i++) {
    const staggerMs = calculateReminderStaggerMs(i);
    if (staggerMs > 0) {
      await sleep(staggerMs);
    }

    const res = await fireReminderById(due[i].id);
    if (res.fired && res.reminder) {
      firedList.push(res.reminder);
    }
  }

  return firedList;
}

/**
 * 🎯 Smart Follow-Up Radar ("Wait-For-Reply"):
 * Whenever someone sends a message in a chat, checks if there is a pending follow-up reminder
 * waiting for that person's reply — if yes, automatically cancels it so Ira never awkwardly pings
 * someone who already replied!
 */
export async function cancelFollowUpIfReplied(
  chatId: string,
  senderJid: string,
  senderName?: string
): Promise<number> {
  const watching = await listPendingWatchReminders(chatId);
  if (watching.length === 0) return 0;

  const normSender = normalizeJid(senderJid);
  const bareSender = getBareIdFromJid(normSender);
  const senderLower = (senderName || "").toLowerCase();

  let cancelledCount = 0;
  for (const r of watching) {
    const targetJid = normalizeJid(r.watchForReplyFromJid || "");
    const targetBare = getBareIdFromJid(targetJid);
    const targetNameLower = (r.watchForReplyFromName || "").toLowerCase();

    const matched =
      targetJid === normSender ||
      targetBare === bareSender ||
      (targetNameLower.length >= 3 &&
        senderLower.length >= 3 &&
        (senderLower.includes(targetNameLower) || targetNameLower.includes(senderLower)));

    if (matched) {
      await updateReminderStatus(r.id, "cancelled", {
        cancelReason: `Auto-cancelled: ${senderName || targetBare} replied before deadline`,
      });
      await appendActivityLog({
        type: "reminder_scheduled",
        chatId,
        chatName: r.chatName,
        input: `Follow-Up Radar auto-cancelled`,
        output: `✅ ${senderName || r.watchForReplyFromName || "Contact"} replied in time — cancelled follow-up "${r.taskDescription}".`,
      });
      cancelledCount++;
    }
  }

  return cancelledCount;
}

/**
 * ☀️ Daily Morning Brief Dispatcher (runs every 60s in Worker):
 * At configured time (default 8:30 AM IST), sends 1 crisp brief to Tanish's Self-Chat.
 */
export async function checkAndSendMorningBrief(ownerJid?: string | null): Promise<boolean> {
  if (!ownerJid) return false;
  const settings = await getAssistantSettings();
  if (settings.paused) return false;

  const cfg = await getMorningBriefConfig();
  if (!cfg.enabled) return false;

  const tz = process.env.TIMEZONE || "Asia/Kolkata";
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const todayStr = `${parts.year}-${parts.month}-${parts.day}`;
  if (cfg.lastSentDate === todayStr) return false;

  const curHour = parseInt(parts.hour, 10);
  const curMin = parseInt(parts.minute, 10);
  const curTotal = curHour * 60 + curMin;
  const targetTotal = cfg.hour * 60 + cfg.minute;

  // Fire within [target, target + 15min] window once per day
  if (curTotal < targetTotal || curTotal > targetTotal + 15) {
    return false;
  }

  // Optimistic lock so we never send twice in one day
  const lockOk = await acquireReminderFireLock(`morning_brief_${todayStr}`, 3600);
  if (!lockOk) return false;

  await updateMorningBriefConfig({ lastSentDate: todayStr });
  const briefBody = await buildMorningBriefMessage();
  const finalMsg = appendAssistantSignature(briefBody);

  const ok = await dispatchWhatsAppMessage({
    chatId: ownerJid,
    text: finalMsg,
    isScheduled: true,
  });

  if (ok) {
    await appendActivityLog({
      type: "command",
      chatId: ownerJid,
      chatName: "Morning Brief",
      input: `Scheduled Daily Morning Brief (${todayStr})`,
      output: finalMsg,
    });
  }
  return ok;
}

/**
 * Auto-Expiry Focus Mode Digest:
 * When Focus Mode's `untilISO` timer expires, automatically turns Focus Mode off
 * and sends a clean digest of collected missed pings straight to Tanish's Self-Chat!
 */
export async function checkAndSendFocusExpiryDigest(ownerJid: string): Promise<boolean> {
  if (!ownerJid) return false;
  const rawFocus = await getRawFocusMode(true);
  if (!rawFocus.active || !rawFocus.untilISO) return false;
  if (new Date(rawFocus.untilISO).getTime() > Date.now()) return false;

  const lockOk = await acquireReminderFireLock(`focus_expiry_${rawFocus.untilISO}`, 300);
  if (!lockOk) return false;

  await setFocusMode({ active: false, untilISO: null });
  const missed = await takeAllMissedPings();

  const body =
    missed.length === 0
      ? "🔓 *Focus Mode ended!* Zero missed urgent pings while you were focused. ✨"
      : `🔓 *Focus Mode ended!* Here are ${missed.length} missed ping(s):\n${missed
          .slice(0, 12)
          .map((p) => `• *${p.senderName}* (${p.chatName}): ${p.text.slice(0, 100)}`)
          .join("\n")}`;

  const finalMsg = appendAssistantSignature(body);
  const ok = await dispatchWhatsAppMessage({
    chatId: ownerJid,
    text: finalMsg,
    isScheduled: true,
  });

  if (ok) {
    await appendActivityLog({
      type: "focus",
      chatId: ownerJid,
      chatName: "Focus Mode Digest",
      input: `Focus timer expired (${missed.length} missed pings)`,
      output: finalMsg,
    });
    void sendOwnerPushNotification({
      title: "Focus Mode ended",
      body:
        missed.length === 0
          ? "Zero missed urgent pings while you were focused."
          : `${missed.length} missed urgent ping(s) delivered to Self-Chat.`,
      tag: "ira-focus-expiry",
      url: "/",
    });
  }
  return ok;
}
