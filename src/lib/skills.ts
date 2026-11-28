import { getPaidAiUsageToday, getPrimaryModelName } from "./ai-client";
import { getAntiBanMetrics } from "./anti-ban";
import { getContactBookStats } from "./contacts";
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
 * 🐙 GitHub PR Live Status Skill (uses GITHUB_TOKEN):
 * Lets Tanish check open PRs or a specific PR right inside WhatsApp groups like INT: Introbot Tech Team!
 */
export async function fetchGitHubPRStatus(params: {
  repoQuery?: string;
  prNumber?: number;
}): Promise<string> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    return "GitHub integration abhi configured nahi hai (GITHUB_TOKEN missing in env).";
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "ira-whatsapp-assistant",
  };

  try {
    let repoFull = (params.repoQuery || "").trim();

    // Resolve short repo name (e.g. "cluster-admin" or "blitz") against user's accessible repos!
    if (repoFull && !repoFull.includes("/")) {
      const searchRes = await fetch(`https://api.github.com/user/repos?per_page=100&sort=pushed`, {
        headers,
        signal: AbortSignal.timeout(8000),
      });
      if (searchRes.ok) {
        const repos = (await searchRes.json()) as Array<{
          full_name: string;
          name: string;
        }>;
        const qLower = repoFull.toLowerCase();
        const match =
          repos.find((r) => r.name.toLowerCase() === qLower) ||
          repos.find((r) => r.name.toLowerCase().includes(qLower)) ||
          repos.find((r) => r.full_name.toLowerCase().includes(qLower));
        if (match) {
          repoFull = match.full_name;
        } else {
          repoFull = `tanisheesh/${repoFull}`;
        }
      }
    }

    if (!repoFull) {
      // Show recently active open PRs authored by or involving Tanish across GitHub
      const qRes = await fetch(
        `https://api.github.com/search/issues?q=is:pr+is:open+involves:tanisheesh&sort=updated&per_page=6`,
        { headers, signal: AbortSignal.timeout(8000) }
      );
      if (!qRes.ok) {
        return `GitHub API returned HTTP ${qRes.status}.`;
      }
      const data = (await qRes.json()) as {
        items?: Array<{
          number: number;
          title: string;
          repository_url: string;
          user?: { login: string };
          draft?: boolean;
        }>;
      };
      const items = data.items || [];
      if (items.length === 0) {
        return "No open PRs involving you right now — all clear! ✅";
      }
      const lines = items.map((pr) => {
        const repoName = pr.repository_url.split("/").slice(-1)[0];
        return `• *${repoName}#${pr.number}* — ${pr.title} _(${pr.user?.login || "?"}${pr.draft ? ", draft" : ""})_`;
      });
      return `🐙 *Open GitHub PRs (${items.length}):*\n${lines.join("\n")}`;
    }

    // Specific PR details
    if (params.prNumber) {
      const prRes = await fetch(
        `https://api.github.com/repos/${repoFull}/pulls/${params.prNumber}`,
        { headers, signal: AbortSignal.timeout(8000) }
      );
      if (!prRes.ok) {
        return `Couldn't find PR #${params.prNumber} in *${repoFull}* (HTTP ${prRes.status}).`;
      }
      const pr = (await prRes.json()) as {
        number: number;
        title: string;
        state: string;
        merged: boolean;
        draft: boolean;
        mergeable_state?: string;
        user?: { login: string };
        additions?: number;
        deletions?: number;
        changed_files?: number;
        html_url: string;
      };
      const statusBadge = pr.merged
        ? "✅ Merged"
        : pr.state === "closed"
          ? "❌ Closed"
          : pr.draft
            ? "📝 Draft"
            : "🟢 Open";
      return `🐙 *${repoFull}#${pr.number}* (${statusBadge})\n*${pr.title}*\nBy @${pr.user?.login || "?"} • ${pr.changed_files ?? 0} files (+${pr.additions ?? 0} / -${pr.deletions ?? 0})\n${pr.html_url}`;
    }

    // List open PRs in that repo
    const prsRes = await fetch(
      `https://api.github.com/repos/${repoFull}/pulls?state=open&per_page=8`,
      { headers, signal: AbortSignal.timeout(8000) }
    );
    if (!prsRes.ok) {
      return `Couldn't read PRs for *${repoFull}* (HTTP ${prsRes.status}).`;
    }
    const prs = (await prsRes.json()) as Array<{
      number: number;
      title: string;
      draft: boolean;
      user?: { login: string };
    }>;
    if (prs.length === 0) {
      return `🐙 *${repoFull}* has zero open PRs right now! ✅`;
    }
    const lines = prs.map(
      (p) => `• *#${p.number}* ${p.title} _(${p.user?.login || "?"}${p.draft ? ", draft" : ""})_`
    );
    return `🐙 *Open PRs in ${repoFull} (${prs.length}):*\n${lines.join("\n")}`;
  } catch (err) {
    return `GitHub check failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/**
 * ☀️ Daily Morning Brief Generator (sent at 8:30 AM IST or on "Ira morning brief")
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

  // Highlight most active groups in the last 14 hours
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
 * 📱 Quick Self-Chat Admin Status Card (`ira status`)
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
 * 📖 Crisp Command Cheat-Sheet (`ira help`)
 */
export function buildHelpMessage(): string {
  const name = getAssistantName();
  return [
    `✨ *${name} Quick Commands:*`,
    `• *Reminders:* \`${name} remind @Name at 2PM to ...\`, \`${name} har roz 9 baje personally remind...\`, \`${name} snooze 15m\``,
    `• *Follow-Up Radar:* \`${name} if @Name doesn't reply in 2h, ping them\``,
    `• *Voice & Vision:* Send/quote any Voice Note or Screenshot + \`${name}\``,
    `• *Tasks & Splits:* \`${name} add task ...\`, \`${name} note 335 split with @Name\`, \`${name} hisaab dikhao\``,
    `• *GitHub PRs:* \`${name} check open PRs in cluster-admin\`, \`${name} status of PR #266 in blitz\``,
    `• *Focus & Brief:* \`${name} focus 2 hours\`, \`${name} morning brief\`, \`${name} status\``,
    `• *Memory & Search:* \`${name} yaad rakhna ...\`, \`${name} search ...\`, \`${name} compact memory\``,
    `• *Control:* \`${name} yahan formal rehna\`, \`${name} pause\` / \`${name} resume\``,
  ].join("\n");
}
