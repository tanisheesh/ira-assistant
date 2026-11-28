import {
  calculateReminderStaggerMs,
  sleep,
} from "./anti-ban";
import { appendAssistantSignature, humanizeTextMentions } from "./mentions";
import {
  appendActivityLog,
  getAssistantSettings,
  getDueReminders,
  listReminders,
  updateReminder,
  updateReminderStatus,
} from "./store";
import { RecurrenceRule, ScheduledReminder } from "./types";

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
 * Computes the next trigger ISO timestamp for recurring reminders (`daily`, `weekdays`, `weekly`, `monthly`)
 */
export function computeNextRecurrenceISO(
  currentTriggerISO: string,
  recurrence: RecurrenceRule
): string | null {
  if (!recurrence || recurrence === "none") return null;

  const base = new Date(currentTriggerISO);
  if (Number.isNaN(base.getTime())) return null;

  const next = new Date(base.getTime());
  const now = Date.now();

  const advanceOnce = () => {
    switch (recurrence) {
      case "daily":
        next.setUTCDate(next.getUTCDate() + 1);
        break;
      case "weekdays":
        do {
          next.setUTCDate(next.getUTCDate() + 1);
          // Evaluate day of week in IST (+05:30)
          const istDate = new Date(next.getTime() + 5.5 * 3600_000);
          const day = istDate.getUTCDay();
          if (day !== 0 && day !== 6) break;
        } while (true);
        break;
      case "weekly":
        next.setUTCDate(next.getUTCDate() + 7);
        break;
      case "monthly":
        next.setUTCMonth(next.getUTCMonth() + 1);
        break;
      default:
        break;
    }
  };

  // Ensure next occurrence is strictly in the future
  let guard = 0;
  do {
    advanceOnce();
    guard++;
  } while (next.getTime() <= now && guard < 366);

  return next.toISOString();
}

/**
 * Sends a WhatsApp message either directly via the in-process Baileys socket
 * OR via HTTP call to the 24/7 WhatsApp Worker (when called from Vercel Serverless).
 */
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
  const secret = process.env.BRIDGE_SECRET || "ira-super-secret-key-change-me";
  const hfToken = process.env.WA_WORKER_HF_TOKEN;

  if (workerUrl) {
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
      });
      if (res.ok) return true;
    } catch (err) {
      console.error("[IraScheduler] Failed to reach WA_WORKER_URL:", err);
    }
  }

  return false;
}

/**
 * Optional Upstash QStash exact-second callback scheduler (used when deployed on Vercel)
 */
export async function scheduleQStashCallback(
  reminder: ScheduledReminder
): Promise<string | null> {
  const qstashToken = process.env.QSTASH_TOKEN;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;

  if (
    !qstashToken ||
    !appUrl ||
    appUrl.includes("localhost") ||
    appUrl.includes("127.0.0.1")
  ) {
    return null;
  }

  const qstashBase = (
    process.env.QSTASH_URL || "https://qstash.upstash.io"
  ).replace(/\/$/, "");
  const targetEndpoint = `${appUrl.replace(/\/$/, "")}/api/remind`;
  const notBeforeUnix = Math.floor(
    new Date(reminder.triggerAt).getTime() / 1000
  );

  try {
    const res = await fetch(
      `${qstashBase}/v2/publish/${targetEndpoint}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${qstashToken}`,
          "Content-Type": "application/json",
          "Upstash-Not-Before": String(notBeforeUnix),
          "Upstash-Retries": "3",
        },
        body: JSON.stringify({
          reminderId: reminder.id,
          secret: process.env.BRIDGE_SECRET || "ira-super-secret-key-change-me",
        }),
      }
    );

    if (res.ok) {
      const data = (await res.json()) as { messageId?: string };
      return data.messageId || null;
    }
  } catch (err) {
    console.error("[IraScheduler] QStash schedule error:", err);
  }

  return null;
}

/**
 * Executes a single reminder by ID (idempotent: never fires twice).
 * If recurring (`daily`, `weekdays`, `weekly`, `monthly`), automatically rolls forward to next trigger!
 */
export async function fireReminderById(
  reminderId: string
): Promise<{ fired: boolean; reminder?: ScheduledReminder }> {
  const settings = await getAssistantSettings();
  if (settings.paused) {
    return { fired: false };
  }

  const all = await listReminders();
  const reminder = all.find((r) => r.id === reminderId);

  if (!reminder || reminder.status !== "pending") {
    return { fired: false, reminder };
  }

  const occurrenceCount = (reminder.occurrenceCount || 0) + 1;
  const nextTriggerISO = computeNextRecurrenceISO(
    reminder.triggerAt,
    reminder.recurrence
  );

  if (nextTriggerISO) {
    // Recurring reminder: optimistically advance triggerAt immediately so it never double-fires!
    const updated = await updateReminder(reminder.id, {
      triggerAt: nextTriggerISO,
      sentAt: new Date().toISOString(),
      occurrenceCount,
    });
    if (updated) {
      void scheduleQStashCallback(updated);
    }
  } else {
    // One-off reminder: lock as sent
    await updateReminderStatus(reminder.id, "sent", { occurrenceCount });
  }

  const destinationChatId = reminder.targetChatId || reminder.chatId;
  const finalMessage = appendAssistantSignature(reminder.reminderMessage);

  const delivered = await dispatchWhatsAppMessage({
    chatId: destinationChatId,
    text: finalMessage,
    mentions: reminder.mentionedJids,
    isScheduled: true,
  });

  await appendActivityLog({
    type: "reminder_fired",
    chatId: destinationChatId,
    chatName: reminder.targetChatName || reminder.chatName,
    input: `${
      reminder.recurrence !== "none" ? `[${reminder.recurrence}] ` : ""
    }${reminder.taskDescription}`,
    output: humanizeTextMentions(finalMessage, reminder.mentionNames),
  });

  if (!delivered) {
    console.log(
      `[IraScheduler] Reminder ${reminder.id} triggered (socket offline or simulator mode).`
    );
  }

  return { fired: true, reminder };
}

/**
 * Checks and fires all due reminders with Anti-Ban staggering (4-7.5s gap if multiple are due together)
 */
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
