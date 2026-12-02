import { getPaidAiUsageToday, getPrimaryModelName } from "./ai-client";
import { getAntiBanMetrics } from "./anti-ban";
import { getContactBookStats } from "./contacts";
import { runGitHubTool } from "./github";
import { getAssistantName, getOwnerName } from "./mentions";
import {
  getAllChatMeta,
  getAssistantSettings,
  getFocusMode,
  getWorkerStatus,
  listAllMemories,
  listExpenses,
  listMissedPings,
  listReminders,
  listTasks,
} from "./store";

/**
 * GitHub PR status skill (org-scoped): PR detail with reviews + CI when a number is given,
 * a repo's open PRs for a repo, otherwise the owner's open PRs.
 */
export async function fetchGitHubPRStatus(params: {
  repoQuery?: string;
  prNumber?: number;
}): Promise<string> {
  const res = await runGitHubTool(
    params.prNumber
      ? { intent: "pr_detail", repo: params.repoQuery, number: params.prNumber }
      : params.repoQuery
        ? { intent: "repo_prs", repo: params.repoQuery }
        : { intent: "my_prs" }
  );
  return res.replyBody;
}

/**
 * Daily Morning Brief Generator (sent at configured IST time or on "Ira morning brief")
 */
export async function buildMorningBriefMessage(): Promise<string> {
  const ownerName = getOwnerName();
  const tz = process.env.TIMEZONE || "Asia/Kolkata";
  const [reminders, tasks, expenses, missed, chatsMeta] = await Promise.all([
    listReminders("all", "pending"),
    listTasks("all", "pending"),
    listExpenses("all", "open"),
    listMissedPings(),
    getAllChatMeta(),
  ]);

  const dateLabel = new Date().toLocaleDateString("en-IN", {
    timeZone: tz,
    weekday: "long",
    day: "numeric",
    month: "short",
  });

  const sections: string[] = [`☀️ *Good morning ${ownerName}!* (${dateLabel})`];

  if (reminders.length > 0) {
    const remLines = reminders.slice(0, 5).map((r) => {
      const t = new Date(r.triggerAt).toLocaleTimeString("en-IN", {
        timeZone: tz,
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      });
      return `• *${t}* — ${r.taskDescription}${r.chatName ? ` _(${r.chatName})_` : ""}`;
    });
    sections.push(`⏰ *Pending Reminders (${reminders.length}):*\n${remLines.join("\n")}`);
  } else {
    sections.push("⏰ *Reminders:* All clear today.");
  }

  if (tasks.length > 0) {
    const taskLines = tasks
      .slice(0, 5)
      .map((t, i) => `${i + 1}. ${t.title}${t.assigneeName ? ` (@${t.assigneeName})` : ""}`);
    sections.push(`📋 *Open Tasks (${tasks.length}):*\n${taskLines.join("\n")}`);
  }

  if (expenses.length > 0) {
    const expLines = expenses.slice(0, 4).map((e) => {
      const dir =
        e.direction === "they_owe_me"
          ? `${e.personName} owes you`
          : e.direction === "i_owe_them"
            ? `You owe ${e.personName}`
            : `Split w/ ${e.personName}`;
      return `• ₹${e.amount} — ${dir} (${e.description})`;
    });
    sections.push(`💸 *Open Splits (${expenses.length}):*\n${expLines.join("\n")}`);
  }

  if (missed.length > 0) {
    sections.push(`🔔 *Unread Focus Pings:* ${missed.length} waiting.`);
  }

  const cutoff = Date.now() - 14 * 3600_000;
  const activeOvernight = Object.values(chatsMeta)
    .filter((c) => c.isGroup && c.lastMessageAt && new Date(c.lastMessageAt).getTime() >= cutoff)
    .sort(
      (a, b) => new Date(b.lastMessageAt || 0).getTime() - new Date(a.lastMessageAt || 0).getTime()
    )
    .slice(0, 3);

  if (activeOvernight.length > 0) {
    const grpLines = activeOvernight.map(
      (g) =>
        `• *${g.name}:* ${g.lastSenderName ? `${g.lastSenderName}: ` : ""}${(g.lastMessagePreview || "").slice(0, 75)}`
    );
    sections.push(`💬 *Recent Active Groups:*\n${grpLines.join("\n")}`);
  }

  return sections.join("\n\n");
}

/**
 * Quick Self-Chat Admin Status Card (`ira status`)
 */
export async function buildAdminStatusMessage(): Promise<string> {
  const [ws, settings, focus, reminders, tasks, expenses, memories, chatsMeta, paidUsage] =
    await Promise.all([
      getWorkerStatus(),
      getAssistantSettings(),
      getFocusMode(),
      listReminders("all", "pending"),
      listTasks("all", "pending"),
      listExpenses("all", "open"),
      listAllMemories(),
      getAllChatMeta(),
      getPaidAiUsageToday(),
    ]);

  const antiBan = ws.antiBan || getAntiBanMetrics(settings.paused);
  const contacts = getContactBookStats();
  const hrs = Math.floor((ws.uptimeSeconds || 0) / 3600);
  const mins = Math.floor(((ws.uptimeSeconds || 0) % 3600) / 60);

  return [
    `⚡ *${getAssistantName()} System Status*`,
    `• State: ${settings.paused ? "⏸️ Paused" : "🟢 Live 24/7"} (Uptime: ${hrs}h ${mins}m)`,
    `• Active Brain: \`${getPrimaryModelName()}\` (Paid Today: ${paidUsage.used}/${paidUsage.limit})`,
    `• Read: ${(ws.totalMessagesRead || 0).toLocaleString()} msgs across ${Object.keys(chatsMeta).length} chats`,
    `• Contacts Synced: ${contacts.savedPhonebookNames} saved names`,
    `• Memory Vault: ${memories.length} facts | Tasks: ${tasks.length} | Reminders: ${reminders.length} | Splits: ${expenses.length}`,
    `• Focus Mode: ${focus.active ? `🔒 ON (${focus.reason || "busy"})` : "Off"}`,
    `• Anti-Ban: ${antiBan.sentLastMinute}/${antiBan.maxPerMinute} min · ${antiBan.sentLastHour}/${antiBan.maxPerHour} hr · ${antiBan.sentToday ?? 0}/${antiBan.maxPerDay ?? 150} day`,
  ].join("\n");
}

/**
 * Crisp Command Cheat-Sheet (`ira help`)
 */
export function buildHelpMessage(): string {
  const name = getAssistantName();
  return [
    `✨ *${name} Quick Commands:*`,
    `• *Reminders:* \`${name} remind @Name at 2PM to ...\`, \`${name} har roz 9 baje personally remind...\`, \`${name} snooze 15m\``,
    `• *Follow-Up Radar:* \`${name} if @Name doesn't reply in 2h, ping them\``,
    `• *GitHub (team chat + Self-Chat):* \`${name} my prs\`, \`${name} pr status blitz 266\`, \`${name} kya CI pass hua #266 mein?\`, \`${name} kisne review kiya?\`, \`${name} prs to review\`, \`${name} pr review puchka @Sam\``,
    `• *Voice & Vision:* Send/quote any Voice Note or Screenshot + \`${name}\``,
    `• *Tasks & Splits:* \`${name} add task ...\`, \`${name} note 335 split with @Name\`, \`${name} hisaab dikhao\``,
    `• *Focus Mode:* \`${name} focus 2 hours\` / \`${name} focus off\``,
    `• *Memory & Brief:* \`${name} morning brief\`, \`${name} yaad rakhna ...\`, \`${name} compact memory\``,
    `• *Controls:* \`${name} status\`, \`${name} pause\`, \`${name} resume\``,
  ].join("\n");
}
