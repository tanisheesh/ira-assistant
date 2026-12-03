import { calculateReminderStaggerMs, sleep } from "./anti-ban";
import { logger } from "./logger";
import { sendOwnerPushNotification } from "./push";
import {
  appendAssistantSignature,
  getBareIdFromJid,
  humanizeTextMentions,
  normalizeJid,
} from "./mentions";
import {
  acquireReminderFireLock,
  appendActivityLog,
  getAssistantSettings,
  getDueReminders,
  listPendingWatchReminders,
  listReminders,
  updateReminder,
  updateReminderStatus,
} from "./store";
import { ScheduledReminder } from "./types";
import { getQStashSigningKeys, getRemindCallbackUrl } from "./qstash-signature";
import { computeNextRecurrenceISO } from "./recurrence";
import { dispatchWhatsAppMessage } from "./whatsapp-dispatch";
import { WEB_CONSOLE_CHAT_ID } from "./web-console";

export { computeNextRecurrenceISO } from "./recurrence";
export { checkAndSendFocusExpiryDigest, checkAndSendMorningBrief } from "./daily-briefs";
export { dispatchWhatsAppMessage, registerLocalWhatsAppSender } from "./whatsapp-dispatch";

export async function scheduleQStashCallback(reminder: ScheduledReminder): Promise<string | null> {
  const qstashToken = process.env.QSTASH_TOKEN;
  // Same URL /api/remind expects in the signature's `sub` claim.
  const targetEndpoint = getRemindCallbackUrl();
  if (!qstashToken || !targetEndpoint) return null;
  if (getQStashSigningKeys().length === 0) {
    logger.warn(
      "IraScheduler",
      "QSTASH_*_SIGNING_KEY missing: /api/remind will reject this callback until they are set"
    );
  }

  const qstashBase = (process.env.QSTASH_URL || "https://qstash.upstash.io").replace(/\/$/, "");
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

  if (!delivered && destinationChatId !== WEB_CONSOLE_CHAT_ID) {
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
