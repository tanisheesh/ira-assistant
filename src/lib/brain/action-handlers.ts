import { setAntiBanPausedLocal } from "../anti-ban";
import { resolveSavedDisplayName } from "../contacts";
import { isGitHubAllowedInChat } from "../github-pr";
import { compactAndCleanMemories } from "../memory";
import { formatOutgoingMentions } from "../mentions";
import { analyzeAndUpdateVoiceDna } from "../persona";
import { scheduleQStashCallback } from "../scheduler";
import {
  buildAdminStatusMessage,
  buildHelpMessage,
  buildMorningBriefMessage,
  fetchGitHubPRStatus,
} from "../skills";
import {
  addExpense,
  addReminder,
  addTask,
  clearMissedPings,
  deleteMemoryNote,
  listAllMemories,
  listExpenses,
  listMissedPings,
  listReminders,
  listTasks,
  setAssistantPaused,
  setFocusMode,
  settleExpense,
  updateReminder,
  updateReminderStatus,
  updateTaskStatus,
  upsertChatMeta,
  upsertMemoryNote,
} from "../store";
import {
  ChatToneMode,
  IncomingWhatsAppMessage,
  MemoryCategory,
  MentionedUser,
  ScheduledReminder,
} from "../types";
import { IraRouterDecision } from "./schemas";

export interface BrainToolContext {
  decision: IraRouterDecision;
  msg: IncomingWhatsAppMessage;
  resolvedChatName: string;
  isGroup: boolean;
  isSelfChat: boolean;
  ownerName: string;
  cleanHumanCommand: string;
  mentions: MentionedUser[];
  mode: "whatsapp-socket" | "display";
  groupParticipantJids: string[];
  combinedMentionNames: Record<string, string>;
  timezone: string;
  initialReply: string;
}

export interface BrainToolResult {
  replyBody: string;
  scheduledReminder?: ScheduledReminder;
  /** Grounded data block (already wrapped as untrusted) for the writer to answer from. */
  toolContextBlock?: string;
}

type ToolHandler = (ctx: BrainToolContext) => Promise<BrainToolResult>;

const TOOL_HANDLERS: Partial<Record<IraRouterDecision["action"], ToolHandler>> = {
  async admin_status() {
    return { replyBody: await buildAdminStatusMessage() };
  },

  async admin_help() {
    return { replyBody: buildHelpMessage() };
  },

  async morning_brief() {
    return { replyBody: await buildMorningBriefMessage() };
  },

  async github_prs({ decision, msg, isSelfChat }) {
    if (!isGitHubAllowedInChat(msg.chatId, isSelfChat)) {
      return {
        replyBody:
          "Introbot GitHub PR checks sirf *INT: Introbot Tech Team* aur tumhare Self-Chat mein enabled hain! 🔒",
      };
    }
    return {
      replyBody: await fetchGitHubPRStatus({
        repoQuery: decision.github?.repo,
        prNumber:
          decision.github?.prNumber && decision.github.prNumber > 0
            ? decision.github.prNumber
            : undefined,
      }),
    };
  },

  async focus_mode({ decision, timezone }) {
    const active = decision.focus?.active ?? true;
    if (active) {
      const mins = Math.max(5, decision.focus?.durationMinutes || 120);
      const untilISO = new Date(Date.now() + mins * 60_000).toISOString();
      const reason = decision.focus?.reason || "busy";
      await setFocusMode({
        active: true,
        reason,
        untilISO,
        autoReplyInDms: Boolean(decision.focus?.autoReplyInDms),
        startedAt: new Date().toISOString(),
      });
      const untilLabel = new Date(untilISO).toLocaleTimeString("en-IN", {
        timeZone: timezone,
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      });
      return {
        replyBody: `🔒 *Focus Mode ON* till *${untilLabel}* (${reason}). I'll quietly collect urgent DMs & @mentions and drop a clean digest when you're back!`,
      };
    }

    await setFocusMode({ active: false, untilISO: null });
    const missed = await listMissedPings();
    await clearMissedPings();
    if (missed.length === 0) {
      return { replyBody: "🔓 *Focus Mode OFF!* Zero missed urgent pings while you were away. ✨" };
    }
    const lines = missed
      .slice(0, 10)
      .map((p) => `• *${p.senderName}* (${p.chatName}): ${p.text.slice(0, 100)}`);
    return {
      replyBody: `🔓 *Focus Mode OFF!* Here are ${missed.length} missed ping(s):\n${lines.join("\n")}`,
    };
  },

  async add_expense({
    decision,
    msg,
    resolvedChatName,
    cleanHumanCommand,
    mentions,
    initialReply,
  }) {
    const exp = decision.expense;
    if (exp && exp.amount > 0) {
      const person = exp.personName || mentions[0]?.displayName || mentions[0]?.bareId || "Friend";
      await addExpense({
        id: `exp_${Date.now().toString(36)}`,
        chatId: msg.chatId,
        chatName: resolvedChatName,
        description: exp.description || cleanHumanCommand,
        amount: exp.amount,
        currency: "INR",
        personName: person,
        direction: exp.direction || "they_owe_me",
        status: "open",
        createdAt: new Date().toISOString(),
      });
      return {
        replyBody:
          initialReply || `💸 Logged ₹${exp.amount} (${exp.description}) with *${person}*!`,
      };
    }
    return {
      replyBody: "Amount clear nahi mila — e.g. `Ira note 335 printing bill split with @Karan`.",
    };
  },

  async list_expenses({ decision, isSelfChat, msg }) {
    const scopeChat = decision.scope === "all_chats" || isSelfChat ? "all" : msg.chatId;
    const open = await listExpenses(scopeChat, "open");
    if (open.length === 0) {
      return { replyBody: "💸 Hisaab ekdum clear hai — zero pending splits! ✅" };
    }
    const lines = open.map((e, i) => {
      const dir =
        e.direction === "they_owe_me"
          ? `*${e.personName}* owes you`
          : e.direction === "i_owe_them"
            ? `You owe *${e.personName}*`
            : `Split w/ *${e.personName}*`;
      return `${i + 1}. ₹${e.amount} — ${dir} _(${e.description})_`;
    });
    return { replyBody: `💸 *Open Splits (${open.length}):*\n${lines.join("\n")}` };
  },

  async settle_expense({ decision, mentions, cleanHumanCommand, isSelfChat, msg }) {
    const settled = await settleExpense(
      decision.expenseQuery || mentions[0]?.displayName || cleanHumanCommand,
      isSelfChat ? "all" : msg.chatId
    );
    return {
      replyBody: settled
        ? `Settled! ✅ ₹${settled.amount} (${settled.description}) with *${settled.personName}* marked paid.`
        : "Koi matching open split nahi mila settle karne ke liye.",
    };
  },

  async compact_memories() {
    const stats = await compactAndCleanMemories();
    return {
      replyBody: `🧠 *Memory Hygiene Done!* Cleaned ${stats.removed} duplicate/noisy entries (${stats.before} → ${stats.after} crisp memories kept).`,
    };
  },

  async pause_assistant({ initialReply }) {
    await setAssistantPaused(true);
    setAntiBanPausedLocal(true);
    return {
      replyBody:
        initialReply ||
        "Done, silent mode par ja rahi hu 🤫 Wapas bulana ho toh `Ira resume` likh dena!",
    };
  },

  async resume_assistant({ initialReply }) {
    await setAssistantPaused(false);
    setAntiBanPausedLocal(false);
    return { replyBody: initialReply || "Back online! ⚡ Batao kya scene hai?" };
  },

  async set_chat_tone({ decision, msg, resolvedChatName, isGroup, initialReply }) {
    const nextTone: ChatToneMode = decision.chatTone || "casual";
    await upsertChatMeta(msg.chatId, { name: resolvedChatName, isGroup, tone: nextTone });
    return {
      replyBody:
        initialReply ||
        (nextTone === "professional"
          ? "Got it! ✅ Keeping it sharp & professional in this chat."
          : "Done! Ab is chat mein chill Hinglish vibe rakhenge 😎"),
    };
  },

  async learn_style() {
    const updatedPersona = await analyzeAndUpdateVoiceDna(true);
    return {
      replyBody:
        updatedPersona.styleSamples.length >= 3
          ? `Style DNA updated! 🧠 Analyzed ${updatedPersona.styleSamples.length} real messages.\n\n*Learned Vibe:* ${updatedPersona.voiceDna}`
          : `Abhi sirf ${updatedPersona.styleSamples.length} clean samples capture hue hain — thodi normal chatting ke baad try karo!`,
    };
  },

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

  async add_task({ decision, cleanHumanCommand, mentions, msg, resolvedChatName, initialReply }) {
    const title = decision.task?.title || cleanHumanCommand;
    const assigneeMention = mentions[0];
    await addTask({
      id: `task_${Date.now().toString(36)}`,
      chatId: msg.chatId,
      chatName: resolvedChatName,
      title,
      assigneeJid: assigneeMention?.jid,
      assigneeName:
        decision.task?.assigneeName || assigneeMention?.displayName || assigneeMention?.bareId,
      dueTime: decision.task?.dueTime,
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    return { replyBody: initialReply || `Added to Master Task List: *${title}* ✅` };
  },

  async list_tasks({ decision, isSelfChat, msg }) {
    const scopeChat = decision.scope === "all_chats" || isSelfChat ? "all" : msg.chatId;
    const tasks = await listTasks(scopeChat);
    if (tasks.length === 0) {
      return {
        replyBody:
          "📋 *Master Task List khali hai!* `Ira add task <title>` likh kar add kar sakte ho.",
      };
    }
    const lines = tasks.slice(0, 15).map((t, idx) => {
      const icon = t.status === "done" ? "✅" : "⬜";
      const assignee = t.assigneeName ? ` _(@${t.assigneeName})_` : "";
      const chatTag = scopeChat === "all" && t.chatName ? ` · ${t.chatName}` : "";
      return `${idx + 1}. ${icon} ${t.title}${assignee}${chatTag}`;
    });
    return {
      replyBody: `📋 *Master Task List (${tasks.filter((t) => t.status === "pending").length} pending):*\n${lines.join("\n")}`,
    };
  },

  async complete_task({ decision, isSelfChat, msg, initialReply }) {
    const updated = await updateTaskStatus(
      decision.taskQuery || "1",
      "done",
      isSelfChat ? "all" : msg.chatId
    );
    return { replyBody: updated ? `Marked done: ✅ *${updated.title}*` : initialReply };
  },

  async delete_task({ decision, isSelfChat, msg, initialReply }) {
    const removed = await updateTaskStatus(
      decision.taskQuery || "1",
      "delete",
      isSelfChat ? "all" : msg.chatId
    );
    return {
      replyBody: removed ? `Removed from Master Task List: 🗑️ *${removed.title}*` : initialReply,
    };
  },

  async save_memory({ decision, msg, resolvedChatName, initialReply }) {
    if (decision.memory) {
      const nowIso = new Date().toISOString();
      const cat: MemoryCategory = decision.memory.category || "general_notes";
      await upsertMemoryNote({
        id: `mem_${Date.now().toString(36)}`,
        category: cat,
        key: decision.memory.key,
        content: decision.memory.content,
        personName: decision.memory.personName,
        tags: decision.memory.tags || [],
        chatId: cat === "chat_specific" ? msg.chatId : undefined,
        chatName: cat === "chat_specific" ? resolvedChatName : undefined,
        source: "explicit",
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
    return { replyBody: initialReply || "Yaad rakh liya! 🧠" };
  },

  async forget_memory({ decision, cleanHumanCommand }) {
    const deleted = await deleteMemoryNote(decision.memoryQuery || cleanHumanCommand);
    return {
      replyBody: deleted
        ? `Bhool gayi! 🗑️ Removed memory: *${deleted.key}*`
        : "Is naam se koi saved memory nahi mili.",
    };
  },

  async list_memories() {
    const allMems = await listAllMemories();
    if (allMems.length === 0) {
      return {
        replyBody:
          "Abhi koi memory saved nahi hai! `Ira yaad rakhna ...` bol kar save kar sakte ho.",
      };
    }
    const lines = allMems
      .slice(0, 12)
      .map((m, i) => `${i + 1}. 🧠 *[${m.category}] ${m.key}:* ${m.content}`);
    return { replyBody: `🧠 *Saved Memories (${allMems.length}):*\n${lines.join("\n")}` };
  },
};

export async function executeBrainToolAction(ctx: BrainToolContext): Promise<BrainToolResult> {
  const handler = TOOL_HANDLERS[ctx.decision.action];
  if (!handler) return { replyBody: ctx.initialReply };
  return handler(ctx);
}
