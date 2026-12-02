import { resolveSavedDisplayName } from "../../contacts";
import { formatOutgoingMentions } from "../../mentions";
import { scheduleQStashCallback } from "../../scheduler";
import { addReminder, listReminders, updateReminder, updateReminderStatus } from "../../store";
import { ScheduledReminder } from "../../types";

import { ToolHandler } from "./tool-types";

/** Reminder & follow-up tool handlers (schedule, snooze, list, cancel). */
export const REMINDER_TOOL_HANDLERS: Record<string, ToolHandler> = {
  async schedule_reminder({
    decision,
    mentions,
    mode,
    groupParticipantJids,
    combinedMentionNames,
    msg,
    resolvedChatName,
    ownerName,
    initialReply,
  }) {
    if (!decision.reminder) return { replyBody: initialReply };

    const formattedReminderMsg = formatOutgoingMentions(
      decision.reminder.scheduledMessage,
      mentions,
      mode,
      groupParticipantJids,
      combinedMentionNames
    );
    const mentionNamesMap: Record<string, string> = {};
    for (const m of mentions) {
      if (m.displayName) mentionNamesMap[m.jid] = m.displayName;
    }

    const deliverToDm = Boolean(decision.reminder.deliverToOwnerDm && msg.ownerJid);
    const watchTarget = decision.reminder.watchForReply ? mentions[0] : undefined;

    const newReminder: ScheduledReminder = {
      id: `rem_${Date.now().toString(36)}`,
      chatId: msg.chatId,
      chatName: resolvedChatName,
      targetChatId: deliverToDm ? msg.ownerJid : msg.chatId,
      targetChatName: deliverToDm ? `${ownerName} (Personal DM)` : resolvedChatName,
      createdAt: new Date().toISOString(),
      triggerAt: decision.reminder.triggerAtISO,
      recurrence: decision.reminder.recurrence || "none",
      taskDescription: decision.reminder.taskDescription,
      reminderMessage: formattedReminderMsg.text,
      mentionedJids: deliverToDm ? [] : formattedReminderMsg.mentionedJids,
      mentionNames: mentionNamesMap,
      watchForReplyFromJid: watchTarget?.jid,
      watchForReplyFromName:
        watchTarget?.displayName ||
        (watchTarget ? resolveSavedDisplayName(watchTarget.jid) : undefined),
      status: "pending",
      occurrenceCount: 0,
    };

    const qstashId = await scheduleQStashCallback(newReminder);
    if (qstashId) newReminder.qstashMessageId = qstashId;

    await addReminder(newReminder);

    let replyBody = initialReply;
    if (watchTarget && replyBody && !replyBody.toLowerCase().includes("auto-cancel")) {
      replyBody += ` _(Auto-cancels if ${watchTarget.displayName || "they"} reply before then!)_`;
    }
    return { replyBody, scheduledReminder: newReminder };
  },

  async snooze_reminder({ decision, isSelfChat, msg, initialReply }) {
    const mins = Math.max(1, decision.snooze?.minutes || 15);
    const allChatReminders = await listReminders(isSelfChat ? "all" : msg.chatId);
    const query = (decision.snooze?.query || "").toLowerCase();
    const target =
      allChatReminders.find(
        (r) =>
          (r.status === "pending" || r.status === "sent") &&
          (!query || r.taskDescription.toLowerCase().includes(query))
      ) || allChatReminders[0];

    if (target) {
      const newTrigger = new Date(Date.now() + mins * 60_000).toISOString();
      const updated = await updateReminder(target.id, {
        triggerAt: newTrigger,
        status: "pending",
      });
      if (updated) {
        void scheduleQStashCallback(updated);
        return {
          replyBody: initialReply || `Snoozed *"${target.taskDescription}"* by ${mins} mins! ⏰`,
        };
      }
    }
    return { replyBody: "Koi recent reminder nahi mila snooze karne ke liye." };
  },

  async list_reminders({ decision, isSelfChat, msg, timezone }) {
    const scopeChat = decision.scope === "all_chats" || isSelfChat ? "all" : msg.chatId;
    const pending = await listReminders(scopeChat, "pending");
    if (pending.length === 0) {
      return {
        replyBody:
          scopeChat === "all"
            ? "Zero pending reminders across all chats! ✨"
            : "Is chat mein abhi koi pending reminder nahi hai! ✨",
      };
    }
    const lines = pending.map((r, idx) => {
      const timeStr = new Date(r.triggerAt).toLocaleString("en-IN", {
        timeZone: timezone,
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
        day: "numeric",
        month: "short",
      });
      const recBadge = r.recurrence && r.recurrence !== "none" ? ` [${r.recurrence}]` : "";
      const radar = r.watchForReplyFromJid ? " 🎯" : "";
      const chatTag = scopeChat === "all" && r.chatName ? ` _(${r.chatName})_` : "";
      return `${idx + 1}. ⏰ *${timeStr}*${recBadge}${radar} — ${r.taskDescription}${chatTag}`;
    });
    return { replyBody: `📋 *Pending Reminders (${pending.length}):*\n${lines.join("\n")}` };
  },

  async cancel_reminder({ decision, isSelfChat, msg }) {
    const pending = await listReminders(isSelfChat ? "all" : msg.chatId, "pending");
    const query = (decision.cancelReminderIdOrQuery || "").toLowerCase();
    if (query === "all") {
      for (const r of pending) {
        await updateReminderStatus(r.id, "cancelled");
      }
      return { replyBody: `Done! Cancelled all ${pending.length} pending reminders. ✅` };
    }
    const target =
      pending.find(
        (r) => r.id.toLowerCase().includes(query) || r.taskDescription.toLowerCase().includes(query)
      ) || pending[0];

    if (target) {
      await updateReminderStatus(target.id, "cancelled");
      return { replyBody: `Cancelled reminder: *"${target.taskDescription}"* ✅` };
    }
    return { replyBody: "Koi matching pending reminder nahi mila cancel karne ke liye." };
  },
};
