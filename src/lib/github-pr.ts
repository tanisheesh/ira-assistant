import { logger } from "./logger";
import {
  appendAssistantSignature,
  getBareIdFromJid,
  humanizeTextMentions,
  normalizeJid,
} from "./mentions";
import { dispatchWhatsAppMessage } from "./scheduler";
import {
  appendActivityLog,
  appendChatHistory,
  getAssistantSettings,
  getChatMeta,
  isRedisConfigured,
  redisCommand,
} from "./store";
import { MentionedUser } from "./types";

const DEFAULT_TECH_TEAM_CHAT_ID = "";
const DEFAULT_GITHUB_ORG = "introbotai";
const DEFAULT_GITHUB_USER = "tanisheesh";

const PR_WATCHER_SEEDED_KEY = "ira:github:pr_watcher:seeded:v1";
const PR_POSTED_PREFIX = "ira:github:pr_posted:v1:";
const PR_POSTED_TTL_SECONDS = 30 * 24 * 3600;
const MAX_AUTO_POST_AGE_MS = 12 * 3600_000;

export interface ResolvedReviewer {
  githubLogin?: string;
  jid?: string;
  bareId?: string;
  displayName: string;
}

/**
 * Verified Introbot Tech Team GitHub login (lowercase) -> WhatsApp LID JID & saved display name.
 * Also dynamically cross-checked against live `INT: Introbot Tech Team` participantNames!
 */
function getGitHubReviewerMap(): Record<string, { jid: string; displayName: string }> {
  const raw = process.env.GITHUB_REVIEWER_MAP_JSON?.trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, { jid?: string; displayName?: string }>;
    const clean: Record<string, { jid: string; displayName: string }> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.jid === "string" && typeof v.displayName === "string") {
        clean[k.toLowerCase()] = { jid: v.jid, displayName: v.displayName };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

const memoryPostedPrs = new Set<string>();
let memorySeeded = false;

export function getTechTeamChatId(): string {
  return process.env.TECH_TEAM_CHAT_ID?.trim() || DEFAULT_TECH_TEAM_CHAT_ID;
}

export function getGitHubOrg(): string {
  return process.env.GITHUB_ORG?.trim() || DEFAULT_GITHUB_ORG;
}

export function getGitHubUsername(): string {
  return process.env.GITHUB_USERNAME?.trim() || DEFAULT_GITHUB_USER;
}

/**
 * Enforces strict privacy scope: Introbot GitHub PR commands work ONLY inside
 * `INT: Introbot Tech Team` or Tanish's own Self-Chat (never leak private repos in other chats!).
 */
export function isGitHubAllowedInChat(chatId: string, isSelfChat: boolean): boolean {
  if (isSelfChat) return true;
  const techId = getTechTeamChatId();
  if (!techId) return false;
  return normalizeJid(chatId) === normalizeJid(techId);
}

function getGitHubHeaders(): Record<string, string> | null {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) return null;
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "ira-whatsapp-assistant",
  };
}

function isBotReviewer(user: { login?: string; type?: string }): boolean {
  const login = (user.login || "").toLowerCase();
  if (!login) return true;
  if (user.type === "Bot" || login.endsWith("[bot]") || login.endsWith("-bot")) return true;
  return /^(coderabbitai|dependabot|renovate|github-actions|vercel|sonarcloud|introbot0101)$/i.test(
    login
  );
}

/**
 * Maps GitHub `requested_reviewers` to exact WhatsApp JIDs inside `INT: Introbot Tech Team`.
 */
export async function resolveGitHubReviewersToWhatsApp(
  requestedReviewers: Array<{ login: string; type?: string; name?: string | null }>
): Promise<ResolvedReviewer[]> {
  const humanReviewers = requestedReviewers.filter((r) => !isBotReviewer(r));
  if (humanReviewers.length === 0) return [];

  const techMeta = await getChatMeta(getTechTeamChatId());
  const participantNames = techMeta?.participantNames || {};

  const resolved: ResolvedReviewer[] = [];
  const seen = new Set<string>();

  for (const rev of humanReviewers) {
    const loginLower = rev.login.toLowerCase();
    const mapped = getGitHubReviewerMap()[loginLower];

    if (mapped) {
      const liveDisplay = participantNames[mapped.jid] || mapped.displayName;
      const key = mapped.jid;
      if (!seen.has(key)) {
        seen.add(key);
        resolved.push({
          githubLogin: rev.login,
          jid: mapped.jid,
          bareId: getBareIdFromJid(mapped.jid),
          displayName: liveDisplay,
        });
      }
      continue;
    }

    // Dynamic fallback: match login/first-name against live group participants
    const searchTokens = [loginLower, ...(rev.name || "").toLowerCase().split(/\s+/)].filter(
      (t) => t.length >= 3
    );

    let matchedJid: string | undefined;
    let matchedName: string | undefined;
    for (const [k, name] of Object.entries(participantNames)) {
      if (!k.includes("@")) continue;
      const nLower = name.toLowerCase();
      if (
        searchTokens.some((tok) => nLower.includes(tok) || tok.includes(nLower.split(/\s+/)[0]))
      ) {
        matchedJid = normalizeJid(k);
        matchedName = name;
        break;
      }
    }

    const dedupKey = matchedJid || loginLower;
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      resolved.push({
        githubLogin: rev.login,
        jid: matchedJid,
        bareId: matchedJid ? getBareIdFromJid(matchedJid) : undefined,
        displayName: matchedName || rev.name || rev.login,
      });
    }
  }

  return resolved;
}

/**
 * Formats the exact Introbot Tech Team PR Review Request template:
 *
 * *REQUEST FOR PR REVIEW*
 *
 * *<repo-name>*
 *
 * <PR Title>
 *
 * https://github.com/introbotai/<repo-name>/pull/<number>
 *
 * @<Reviewer>
 */
export function formatPrReviewRequestMessage(params: {
  repoName: string;
  title: string;
  htmlUrl: string;
  reviewers: ResolvedReviewer[];
  mode: "whatsapp-socket" | "display";
}): {
  text: string;
  displayText: string;
  mentionedJids: string[];
  mentionNames: Record<string, string>;
} {
  const mentionedJids: string[] = [];
  const mentionNames: Record<string, string> = {};

  const socketTags: string[] = [];
  const displayTags: string[] = [];

  for (const r of params.reviewers) {
    if (r.jid && r.bareId) {
      mentionedJids.push(r.jid);
      mentionNames[r.jid] = r.displayName;
      mentionNames[r.bareId] = r.displayName;
      socketTags.push(`@${r.bareId}`);
      displayTags.push(`@${r.displayName}`);
    } else {
      socketTags.push(`@${r.displayName}`);
      displayTags.push(`@${r.displayName}`);
    }
  }

  const buildBody = (tags: string[]) => {
    const blocks = [
      "*REQUEST FOR PR REVIEW*",
      `*${params.repoName}*`,
      params.title.trim(),
      params.htmlUrl,
    ];
    if (tags.length > 0) blocks.push(tags.join(" "));
    return blocks.join("\n\n");
  };

  const socketText = buildBody(socketTags);
  const displayText = buildBody(displayTags);

  return {
    text: params.mode === "whatsapp-socket" ? socketText : displayText,
    displayText,
    mentionedJids: Array.from(new Set(mentionedJids)),
    mentionNames,
  };
}

async function hasPrBeenPosted(prKey: string): Promise<boolean> {
  if (memoryPostedPrs.has(prKey)) return true;
  if (!isRedisConfigured()) return false;
  const exists = await redisCommand<string | null>(["GET", `${PR_POSTED_PREFIX}${prKey}`]);
  if (exists) {
    memoryPostedPrs.add(prKey);
    return true;
  }
  return false;
}

/**
 * Atomically claims a PR key via Redis `SET NX EX` so neither concurrent worker ticks
 * nor manual + auto-watcher overlap can ever double-post the same PR!
 */
export async function claimPrPostedLock(prKey: string): Promise<boolean> {
  if (memoryPostedPrs.has(prKey)) return false;
  if (!isRedisConfigured()) {
    memoryPostedPrs.add(prKey);
    return true;
  }
  const res = await redisCommand<string | null>([
    "SET",
    `${PR_POSTED_PREFIX}${prKey}`,
    new Date().toISOString(),
    "NX",
    "EX",
    PR_POSTED_TTL_SECONDS,
  ]);
  if (res === "OK") {
    memoryPostedPrs.add(prKey);
    return true;
  }
  memoryPostedPrs.add(prKey);
  return false;
}

export function resetPrWatcherMemoryForTest() {
  memoryPostedPrs.clear();
  memorySeeded = false;
}

interface GitHubPullDetail {
  number: number;
  title: string;
  state: string;
  merged?: boolean;
  draft: boolean;
  html_url: string;
  created_at?: string;
  additions?: number;
  deletions?: number;
  changed_files?: number;
  head?: { sha?: string };
  user?: { login?: string };
  requested_reviewers?: Array<{ login: string; type?: string; name?: string | null }>;
}

async function fetchPullDetails(
  repoFull: string,
  prNumber: number,
  headers: Record<string, string>
): Promise<GitHubPullDetail | null> {
  const res = await fetch(`https://api.github.com/repos/${repoFull}/pulls/${prNumber}`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  return (await res.json()) as GitHubPullDetail;
}

async function fetchPrChecksAndReviews(
  repoFull: string,
  pr: GitHubPullDetail,
  headers: Record<string, string>
): Promise<{ ciSummary: string; reviewSummary: string }> {
  let ciSummary = "";
  let reviewSummary = "";

  const sha = pr.head?.sha;
  const [checksRes, reviewsRes] = await Promise.all([
    sha
      ? fetch(`https://api.github.com/repos/${repoFull}/commits/${sha}/check-runs?per_page=20`, {
          headers,
          signal: AbortSignal.timeout(7000),
        }).catch(() => null)
      : Promise.resolve(null),
    fetch(`https://api.github.com/repos/${repoFull}/pulls/${pr.number}/reviews?per_page=20`, {
      headers,
      signal: AbortSignal.timeout(7000),
    }).catch(() => null),
  ]);

  if (checksRes?.ok) {
    const data = (await checksRes.json()) as {
      check_runs?: Array<{ status: string; conclusion: string | null }>;
    };
    const runs = data.check_runs || [];
    if (runs.length > 0) {
      const failing = runs.filter(
        (r) => r.conclusion === "failure" || r.conclusion === "timed_out"
      );
      const pending = runs.filter((r) => r.status !== "completed");
      if (failing.length > 0) ciSummary = `❌ CI failing (${failing.length}/${runs.length})`;
      else if (pending.length > 0) ciSummary = `⏳ CI running (${pending.length} pending)`;
      else ciSummary = `✅ CI passed (${runs.length})`;
    }
  }

  const latestByUser = new Map<string, string>();
  if (reviewsRes?.ok) {
    const reviews = (await reviewsRes.json()) as Array<{
      state: string;
      user?: { login?: string; type?: string };
    }>;
    for (const r of reviews) {
      if (!r.user?.login || isBotReviewer(r.user)) continue;
      if (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED") {
        latestByUser.set(r.user.login, r.state);
      }
    }
  }

  const approved = Array.from(latestByUser.entries())
    .filter(([, s]) => s === "APPROVED")
    .map(([u]) => getGitHubReviewerMap()[u.toLowerCase()]?.displayName || u);
  const changesReq = Array.from(latestByUser.entries())
    .filter(([, s]) => s === "CHANGES_REQUESTED")
    .map(([u]) => getGitHubReviewerMap()[u.toLowerCase()]?.displayName || u);
  const waiting = (pr.requested_reviewers || [])
    .filter((r) => !isBotReviewer(r))
    .map((r) => getGitHubReviewerMap()[r.login.toLowerCase()]?.displayName || r.login);

  const parts: string[] = [];
  if (approved.length > 0) parts.push(`✅ Approved by ${approved.join(", ")}`);
  if (changesReq.length > 0) parts.push(`🔁 Changes requested by ${changesReq.join(", ")}`);
  if (waiting.length > 0) parts.push(`👀 Waiting on ${waiting.join(", ")}`);
  reviewSummary = parts.join(" · ");

  return { ciSummary, reviewSummary };
}

/**
 * Option C — Autonomous 2-Minute Introbot PR Watcher:
 * Detects newly opened non-draft PRs by Tanish in `org:introbotai` that have a human
 * requested reviewer assigned, and auto-posts the exact `*REQUEST FOR PR REVIEW*`
 * message with clickable blue `@reviewer` tags straight to `INT: Introbot Tech Team`!
 *
 * First-run safety: seeds all currently open PRs on first boot so existing PRs are NEVER spammed!
 */
export async function checkAndAutoPostNewIntrobotPRs(): Promise<number> {
  if (process.env.GITHUB_AUTO_PR_WATCHER === "false") return 0;
  const headers = getGitHubHeaders();
  if (!headers) return 0;

  const settings = await getAssistantSettings();
  if (settings.paused) return 0;

  const org = getGitHubOrg();
  const user = getGitHubUsername();
  const techChatId = getTechTeamChatId();

  try {
    const searchUrl = `https://api.github.com/search/issues?q=is:pr+is:open+org:${encodeURIComponent(org)}+author:${encodeURIComponent(user)}+draft:false&sort=created&order=desc&per_page=10`;
    const searchRes = await fetch(searchUrl, {
      headers,
      signal: AbortSignal.timeout(9000),
    });
    if (!searchRes.ok) return 0;

    const searchData = (await searchRes.json()) as {
      items?: Array<{ number: number; repository_url: string; created_at?: string }>;
    };
    const items = searchData.items || [];

    // First-run seeding: mark all currently open PRs as already seen so we NEVER spam old PRs!
    const isSeeded = isRedisConfigured()
      ? Boolean(await redisCommand<string | null>(["GET", PR_WATCHER_SEEDED_KEY]))
      : memorySeeded;

    if (!isSeeded) {
      for (const item of items) {
        const repoFull = item.repository_url.replace(/^https:\/\/api\.github\.com\/repos\//, "");
        await claimPrPostedLock(`${repoFull}#${item.number}`);
      }
      if (isRedisConfigured()) {
        await redisCommand(["SET", PR_WATCHER_SEEDED_KEY, new Date().toISOString()]);
      } else {
        memorySeeded = true;
      }
      logger.info("GitHubPRWatcher", "Seeded existing open introbotai PRs (0 spam)", {
        seededCount: items.length,
      });
      return 0;
    }

    let postedCount = 0;
    for (const item of items) {
      const repoFull = item.repository_url.replace(/^https:\/\/api\.github\.com\/repos\//, "");
      const repoName = repoFull.split("/").slice(-1)[0] || repoFull;
      const prKey = `${repoFull}#${item.number}`;

      if (await hasPrBeenPosted(prKey)) continue;

      // Safety guard: never auto-post PRs created >12 hours ago
      if (item.created_at) {
        const ageMs = Date.now() - new Date(item.created_at).getTime();
        if (ageMs > MAX_AUTO_POST_AGE_MS) {
          await claimPrPostedLock(prKey);
          continue;
        }
      }

      const pr = await fetchPullDetails(repoFull, item.number, headers);
      if (!pr || pr.state !== "open" || pr.draft) continue;

      // CRITICAL: wait until Tanish has assigned at least 1 human reviewer on GitHub!
      const reviewers = await resolveGitHubReviewersToWhatsApp(pr.requested_reviewers || []);
      if (reviewers.length === 0) continue;

      // Atomic Redis NX lock prevents duplicate posts across restarts/ticks
      const claimed = await claimPrPostedLock(prKey);
      if (!claimed) continue;

      const formatted = formatPrReviewRequestMessage({
        repoName,
        title: pr.title,
        htmlUrl: pr.html_url,
        reviewers,
        mode: "whatsapp-socket",
      });

      const finalSocketText = appendAssistantSignature(formatted.text);
      const finalDisplayText = appendAssistantSignature(formatted.displayText);

      const sent = await dispatchWhatsAppMessage({
        chatId: techChatId,
        text: finalSocketText,
        mentions: formatted.mentionedJids,
      });

      if (sent) {
        postedCount++;
        await appendChatHistory(
          techChatId,
          {
            senderName: "Tanish (Ira)",
            senderJid: "owner",
            text: formatted.displayText,
            timestamp: new Date().toISOString(),
            fromMe: true,
            isAssistantReply: true,
          },
          true
        );
        await appendActivityLog({
          type: "github",
          chatId: techChatId,
          chatName: "INT: Introbot Tech Team",
          input: `Auto-detected new PR ${prKey}`,
          output: humanizeTextMentions(finalDisplayText, formatted.mentionNames),
        });
        logger.info("GitHubPRWatcher", "Auto-posted PR review request", {
          pr: prKey,
          reviewers: reviewers.map((r) => r.displayName).join(", "),
        });
      }
    }

    return postedCount;
  } catch (err) {
    logger.warn("GitHubPRWatcher", "Poll error", { err: String(err) });
    return 0;
  }
}

/**
 * On-demand `ira pr review [repo] [pr#] [@Reviewer]` builder:
 * Works with full URL, repo + number, repo only (latest open PR), or just `@Reviewer` (latest PR across introbotai!).
 */
export async function buildOnDemandPrReviewRequest(params: {
  commandText: string;
  explicitMentions: MentionedUser[];
  mode: "whatsapp-socket" | "display";
}): Promise<{
  ok: boolean;
  text: string;
  displayText: string;
  mentionedJids: string[];
  prKey?: string;
}> {
  const headers = getGitHubHeaders();
  if (!headers) {
    return {
      ok: false,
      text: "GitHub integration abhi configured nahi hai (`GITHUB_TOKEN` missing).",
      displayText: "GitHub integration abhi configured nahi hai (`GITHUB_TOKEN` missing).",
      mentionedJids: [],
    };
  }

  const org = getGitHubOrg();
  const user = getGitHubUsername();

  // Strip @mentions and "pr review" prefix to parse optional URL / repo / PR number
  const cleaned = params.commandText
    .replace(/@\S+/g, " ")
    .replace(/\b(post|send|to\s+tech\s*team|request\s+for|pr\s+review|review\s+pr)\b/gi, " ")
    .trim();

  let repoFull = "";
  let prNumber: number | undefined;

  const urlMatch = cleaned.match(/github\.com\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)\/pull\/(\d+)/i);
  if (urlMatch) {
    repoFull = urlMatch[1];
    prNumber = parseInt(urlMatch[2], 10);
  } else {
    const numMatch = cleaned.match(/#?(\d+)\b/);
    if (numMatch) prNumber = parseInt(numMatch[1], 10);
    const repoMatch = cleaned
      .replace(/#?\d+\b/g, "")
      .trim()
      .match(/^([a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)?)$/);
    if (repoMatch) {
      repoFull = repoMatch[1].includes("/") ? repoMatch[1] : `${org}/${repoMatch[1]}`;
    }
  }

  try {
    let pr: GitHubPullDetail | null = null;

    if (repoFull && prNumber) {
      pr = await fetchPullDetails(repoFull, prNumber, headers);
    } else if (repoFull) {
      const listRes = await fetch(
        `https://api.github.com/repos/${repoFull}/pulls?state=open&sort=created&direction=desc&per_page=10`,
        { headers, signal: AbortSignal.timeout(8000) }
      );
      if (listRes.ok) {
        const list = (await listRes.json()) as GitHubPullDetail[];
        pr =
          list.find((p) => p.user?.login?.toLowerCase() === user.toLowerCase()) || list[0] || null;
      }
    } else {
      // No repo specified -> grab Tanish's latest open PR across introbotai org!
      const sRes = await fetch(
        `https://api.github.com/search/issues?q=is:pr+is:open+org:${encodeURIComponent(org)}+author:${encodeURIComponent(user)}&sort=created&order=desc&per_page=3`,
        { headers, signal: AbortSignal.timeout(8000) }
      );
      if (sRes.ok) {
        const sData = (await sRes.json()) as {
          items?: Array<{ number: number; repository_url: string }>;
        };
        const latest = sData.items?.[0];
        if (latest) {
          repoFull = latest.repository_url.replace(/^https:\/\/api\.github\.com\/repos\//, "");
          pr = await fetchPullDetails(repoFull, latest.number, headers);
        }
      }
    }

    if (!pr) {
      const msg = repoFull
        ? `No matching open PR found in *${repoFull}*.`
        : `No open PRs found for *${user}* in *${org}*.`;
      return { ok: false, text: msg, displayText: msg, mentionedJids: [] };
    }

    const repoName = repoFull.split("/").slice(-1)[0] || repoFull;
    const prKey = `${repoFull}#${pr.number}`;

    // Explicit WhatsApp @mentions always win; otherwise auto-resolve from GitHub requested_reviewers!
    let reviewers: ResolvedReviewer[] = [];
    if (params.explicitMentions.length > 0) {
      reviewers = params.explicitMentions.map((m) => ({
        jid: m.jid,
        bareId: m.bareId,
        displayName: m.displayName || m.bareId,
      }));
    } else {
      reviewers = await resolveGitHubReviewersToWhatsApp(pr.requested_reviewers || []);
    }

    const formatted = formatPrReviewRequestMessage({
      repoName,
      title: pr.title,
      htmlUrl: pr.html_url,
      reviewers,
      mode: params.mode,
    });

    await claimPrPostedLock(prKey);

    return {
      ok: true,
      text: formatted.text,
      displayText: formatted.displayText,
      mentionedJids: formatted.mentionedJids,
      prKey,
    };
  } catch (err) {
    const errMsg = `GitHub PR lookup failed: ${err instanceof Error ? err.message : String(err)}`;
    return { ok: false, text: errMsg, displayText: errMsg, mentionedJids: [] };
  }
}

/**
 * Smart Introbot PR Status Lookup (with CI Check Runs + Review Approvals!).
 */
export async function fetchIntrobotPRStatus(params: {
  repoQuery?: string;
  prNumber?: number;
}): Promise<string> {
  const headers = getGitHubHeaders();
  if (!headers) {
    return "GitHub integration abhi configured nahi hai (GITHUB_TOKEN missing in env).";
  }

  const org = getGitHubOrg();
  const user = getGitHubUsername();

  try {
    let repoFull = (params.repoQuery || "").trim();
    if (repoFull && !repoFull.includes("/")) {
      repoFull = `${org}/${repoFull}`;
    }

    if (!repoFull) {
      const qRes = await fetch(
        `https://api.github.com/search/issues?q=is:pr+is:open+org:${encodeURIComponent(org)}+involves:${encodeURIComponent(user)}&sort=updated&per_page=6`,
        { headers, signal: AbortSignal.timeout(8000) }
      );
      if (!qRes.ok) return `GitHub API returned HTTP ${qRes.status}.`;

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
        return `No open PRs in *${org}* involving you right now — all clear! ✅`;
      }
      const lines = items.map((pr) => {
        const repoName = pr.repository_url.split("/").slice(-1)[0];
        return `• *${repoName}#${pr.number}* — ${pr.title} _(${pr.user?.login || "?"}${pr.draft ? ", draft" : ""})_`;
      });
      return `🐙 *Open ${org} PRs (${items.length}):*\n${lines.join("\n")}`;
    }

    if (params.prNumber) {
      const pr = await fetchPullDetails(repoFull, params.prNumber, headers);
      if (!pr) return `Couldn't find PR #${params.prNumber} in *${repoFull}*.`;

      const { ciSummary, reviewSummary } = await fetchPrChecksAndReviews(repoFull, pr, headers);
      const statusBadge = pr.merged
        ? "✅ Merged"
        : pr.state === "closed"
          ? "❌ Closed"
          : pr.draft
            ? "📝 Draft"
            : "🟢 Open";

      const lines = [
        `🐙 *${repoFull}#${pr.number}* (${statusBadge})`,
        `*${pr.title}*`,
        `By @${pr.user?.login || "?"} • ${pr.changed_files ?? 0} files (+${pr.additions ?? 0} / -${pr.deletions ?? 0})`,
      ];
      if (reviewSummary) lines.push(reviewSummary);
      if (ciSummary) lines.push(ciSummary);
      lines.push(pr.html_url);
      return lines.join("\n");
    }

    const prsRes = await fetch(
      `https://api.github.com/repos/${repoFull}/pulls?state=open&per_page=8`,
      { headers, signal: AbortSignal.timeout(8000) }
    );
    if (!prsRes.ok) return `Couldn't read PRs for *${repoFull}* (HTTP ${prsRes.status}).`;

    const prs = (await prsRes.json()) as GitHubPullDetail[];
    if (prs.length === 0) {
      return `🐙 *${repoFull}* has zero open PRs right now! ✅`;
    }
    const lines = prs.map((p) => {
      const reviewers = (p.requested_reviewers || [])
        .filter((r) => !isBotReviewer(r))
        .map((r) => getGitHubReviewerMap()[r.login.toLowerCase()]?.displayName || r.login);
      const revNote = reviewers.length > 0 ? ` · 👀 ${reviewers.join(", ")}` : "";
      return `• *#${p.number}* ${p.title} _(${p.user?.login || "?"}${p.draft ? ", draft" : ""}${revNote})_`;
    });
    return `🐙 *Open PRs in ${repoFull} (${prs.length}):*\n${lines.join("\n")}`;
  } catch (err) {
    return `GitHub check failed: ${err instanceof Error ? err.message : String(err)}`;
  }
}
