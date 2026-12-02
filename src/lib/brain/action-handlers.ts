import { setAntiBanPausedLocal } from "../anti-ban";
import {
  GITHUB_SCOPE_REFUSAL,
  isGitHubAllowedInChat,
  parseGitHubUrl,
  runGitHubTool,
} from "../github";
import { compactAndCleanMemories } from "../memory";
import { analyzeAndUpdateVoiceDna } from "../persona";
import { buildAdminStatusMessage, buildHelpMessage, buildMorningBriefMessage } from "../skills";
import {
  addExpense,
  clearMissedPings,
  listExpenses,
  listMissedPings,
  setAssistantPaused,
  setFocusMode,
  settleExpense,
  upsertChatMeta,
} from "../store";
import { ChatToneMode } from "../types";
import { IraRouterDecision } from "./schemas";
import { REMINDER_TOOL_HANDLERS } from "./tools/reminder-tools";
import { TASK_MEMORY_TOOL_HANDLERS } from "./tools/task-memory-tools";
import { BrainToolContext, BrainToolResult, ToolHandler } from "./tools/tool-types";

export type { BrainToolContext, BrainToolResult } from "./tools/tool-types";

const CORE_TOOL_HANDLERS: Partial<Record<IraRouterDecision["action"], ToolHandler>> = {
  async admin_status() {
    return { replyBody: await buildAdminStatusMessage() };
  },

  async admin_help() {
    return { replyBody: buildHelpMessage() };
  },

  async morning_brief() {
    return { replyBody: await buildMorningBriefMessage() };
  },

  async github_prs({ decision, msg, isSelfChat, cleanHumanCommand }) {
    if (!isGitHubAllowedInChat(msg.chatId, isSelfChat)) {
      return { replyBody: GITHUB_SCOPE_REFUSAL };
    }
    const fromUrl = parseGitHubUrl(`${cleanHumanCommand} ${msg.quotedText || ""}`);
    const gh = decision.github;
    const res = await runGitHubTool({
      intent: fromUrl?.intent || gh?.intent || "my_prs",
      repo: fromUrl?.repo || gh?.repo,
      number: fromUrl?.number || gh?.number,
      question: gh?.question || (fromUrl ? cleanHumanCommand : null),
    });
    return { replyBody: res.replyBody, toolContextBlock: res.toolContextBlock };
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
};

export async function executeBrainToolAction(ctx: BrainToolContext): Promise<BrainToolResult> {
  const handler: ToolHandler | undefined =
    CORE_TOOL_HANDLERS[ctx.decision.action] ||
    REMINDER_TOOL_HANDLERS[ctx.decision.action] ||
    TASK_MEMORY_TOOL_HANDLERS[ctx.decision.action];
  if (!handler) return { replyBody: ctx.initialReply };
  return handler(ctx);
}
