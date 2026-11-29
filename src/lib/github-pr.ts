import { logger } from "./logger";
import { sendOwnerPushNotification } from "./push";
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

const PR_WATCHER_SEEDED_KEY = "ira:github:pr_watcher:seeded:v2";
const PR_STATE_PREFIX = "ira:github:pr_state:v2:";
const PR_LOCK_PREFIX = "ira:github:pr_lock:v2:";
const PR_STATE_TTL_SECONDS = 30 * 24 * 3600;

export interface ResolvedReviewer {
  githubLogin?: string;
  jid?: string;
  bareId?: string;
  displayName: string;
}

export interface PrWatcherState {
  lastSeenReviewers: string[];
  alertedReviewIds: number[];
  alertedCiFailureShas: string[];
  updatedAt: string;
}

export interface PrWatcherTickResult {
  postedReviews: number;
  alertsSent: number;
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

const memoryPrStates = new Map<string, PrWatcherState>();
const memoryShortLocks = new Map<string, number>();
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

function isBotReviewer(user?: { login?: string; type?: string }): boolean {
  const login = (user?.login || "").toLowerCase();
  if (!login) return true;
  if (user?.type === "Bot" || login.endsWith("[bot]") || login.endsWith("-bot")) return true;
  return /^(coderabbitai|dependabot|renovate|github-actions|vercel|sonarcloud|introbot0101)$/i.test(
    login
  );
}

function resolveFriendlyLoginName(
  login: string,
  participantNames: Record<string, string> = {}
): string {
  const mapped = getGitHubReviewerMap()[login.toLowerCase()];
  if (mapped) {
    return participantNames[mapped.jid] || mapped.displayName;
  }
  return login;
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

async function loadPrWatcherState(prKey: string): Promise<PrWatcherState | null> {
  if (!isRedisConfigured()) {
    return memoryPrStates.get(prKey) || null;
  }
  const raw = await redisCommand<string | null>(["GET", `${PR_STATE_PREFIX}${prKey}`]);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PrWatcherState>;
    return {
      lastSeenReviewers: Array.isArray(parsed.lastSeenReviewers) ? parsed.lastSeenReviewers : [],
      alertedReviewIds: Array.isArray(parsed.alertedReviewIds) ? parsed.alertedReviewIds : [],
      alertedCiFailureShas: Array.isArray(parsed.alertedCiFailureShas)
        ? parsed.alertedCiFailureShas
        : [],
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

async function savePrWatcherState(prKey: string, state: PrWatcherState): Promise<void> {
  const normalized: PrWatcherState = {
    lastSeenReviewers: Array.from(
      new Set(state.lastSeenReviewers.map((s) => s.toLowerCase()))
    ).sort(),
    alertedReviewIds: Array.from(new Set(state.alertedReviewIds)).slice(-40),
    alertedCiFailureShas: Array.from(new Set(state.alertedCiFailureShas)).slice(-10),
    updatedAt: new Date().toISOString(),
  };

  if (!isRedisConfigured()) {
    memoryPrStates.set(prKey, normalized);
    return;
  }
  await redisCommand([
    "SET",
    `${PR_STATE_PREFIX}${prKey}`,
    JSON.stringify(normalized),
    "EX",
    PR_STATE_TTL_SECONDS,
  ]);
}

async function acquireShortPrLock(lockSuffix: string, ttlSeconds: number): Promise<boolean> {
  const now = Date.now();
  const existingExp = memoryShortLocks.get(lockSuffix);
  if (existingExp && existingExp > now) return false;
  memoryShortLocks.set(lockSuffix, now + ttlSeconds * 1000);

  if (!isRedisConfigured()) return true;
  const res = await redisCommand<string | null>([
    "SET",
    `${PR_LOCK_PREFIX}${lockSuffix}`,
    "1",
    "NX",
    "EX",
    ttlSeconds,
  ]);
  return res === "OK";
}

export function resetPrWatcherMemoryForTest() {
  memoryPrStates.clear();
  memoryShortLocks.clear();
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
  updated_at?: string;
  additions?: number;
  deletions?: number;
  changed_files?: number;
  head?: { sha?: string };
  user?: { login?: string };
  requested_reviewers?: Array<{ login: string; type?: string; name?: string | null }>;
}

interface GitHubReviewItem {
  id: number;
  state: string;
  body?: string | null;
  submitted_at?: string;
  user?: { login?: string; type?: string };
}

interface GitHubCheckRunItem {
  name?: string;
  status: string;
  conclusion: string | null;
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

async function fetchPrReviewsAndCheckRuns(
  repoFull: string,
  pr: GitHubPullDetail,
  headers: Record<string, string>
): Promise<{ reviews: GitHubReviewItem[]; checkRuns: GitHubCheckRunItem[] }> {
  const sha = pr.head?.sha;
  const [checksRes, reviewsRes] = await Promise.all([
    sha
      ? fetch(`https://api.github.com/repos/${repoFull}/commits/${sha}/check-runs?per_page=30`, {
          headers,
          signal: AbortSignal.timeout(7000),
        }).catch(() => null)
      : Promise.resolve(null),
    fetch(`https://api.github.com/repos/${repoFull}/pulls/${pr.number}/reviews?per_page=30`, {
      headers,
      signal: AbortSignal.timeout(7000),
    }).catch(() => null),
  ]);

  let checkRuns: GitHubCheckRunItem[] = [];
  if (checksRes?.ok) {
    const data = (await checksRes.json()) as { check_runs?: GitHubCheckRunItem[] };
    checkRuns = data.check_runs || [];
  }

  let reviews: GitHubReviewItem[] = [];
  if (reviewsRes?.ok) {
    const data = (await reviewsRes.json()) as GitHubReviewItem[];
    reviews = Array.isArray(data) ? data : [];
  }

  return { reviews, checkRuns };
}

async function fetchPrChecksAndReviews(
  repoFull: string,
  pr: GitHubPullDetail,
  headers: Record<string, string>
): Promise<{ ciSummary: string; reviewSummary: string }> {
  const { reviews, checkRuns } = await fetchPrReviewsAndCheckRuns(repoFull, pr, headers);

  let ciSummary = "";
  if (checkRuns.length > 0) {
    const failing = checkRuns.filter(
      (r) => r.conclusion === "failure" || r.conclusion === "timed_out"
    );
    const pending = checkRuns.filter((r) => r.status !== "completed");
    if (failing.length > 0) ciSummary = `❌ CI failing (${failing.length}/${checkRuns.length})`;
    else if (pending.length > 0) ciSummary = `⏳ CI running (${pending.length} pending)`;
    else ciSummary = `✅ CI passed (${checkRuns.length})`;
  }

  const latestByUser = new Map<string, string>();
  for (const r of reviews) {
    if (!r.user?.login || isBotReviewer(r.user)) continue;
    if (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED") {
      latestByUser.set(r.user.login, r.state);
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

  return { ciSummary, reviewSummary: parts.join(" · ") };
}

/**
 * Autonomous 2-Minute Introbot PR Watcher:
 * 1. Tech Team Group (`INT: Introbot Tech Team`):
 *    - Detects ANY newly assigned, changed, added, or re-requested human reviewer on any open
 *      non-draft PR by Tanish in `org:introbotai` (including Draft -> Ready PRs of any age!).
 *    - Posts exact `*REQUEST FOR PR REVIEW*` with clickable blue `@reviewer` tags + signature.
 * 2. Owner Self-Chat ONLY (`ownerJid`):
 *    - Sends instant private pings when a human reviewer submits `APPROVED` or `CHANGES_REQUESTED`,
 *      or when CI checks fail on the latest commit SHA.
 *
 * First-run safety: seeds current reviewers, review IDs, and failing SHAs on first boot -> 0 spam!
 */
export async function checkAndAutoPostNewIntrobotPRs(
  ownerJid?: string
): Promise<PrWatcherTickResult> {
  if (process.env.GITHUB_AUTO_PR_WATCHER === "false") {
    return { postedReviews: 0, alertsSent: 0 };
  }
  const headers = getGitHubHeaders();
  if (!headers) return { postedReviews: 0, alertsSent: 0 };

  const settings = await getAssistantSettings();
  if (settings.paused) return { postedReviews: 0, alertsSent: 0 };

  const org = getGitHubOrg();
  const user = getGitHubUsername();
  const userLower = user.toLowerCase();
  const techChatId = getTechTeamChatId();

  try {
    const searchUrl = `https://api.github.com/search/issues?q=is:pr+is:open+org:${encodeURIComponent(org)}+author:${encodeURIComponent(user)}+draft:false&sort=updated&order=desc&per_page=15`;
    const searchRes = await fetch(searchUrl, {
      headers,
      signal: AbortSignal.timeout(9000),
    });
    if (!searchRes.ok) return { postedReviews: 0, alertsSent: 0 };

    const searchData = (await searchRes.json()) as {
      items?: Array<{ number: number; repository_url: string }>;
    };
    const items = searchData.items || [];

    const isSeeded = isRedisConfigured()
      ? Boolean(await redisCommand<string | null>(["GET", PR_WATCHER_SEEDED_KEY]))
      : memorySeeded;

    // First-run seeding: capture current reviewers, review IDs & CI state without spamming!
    if (!isSeeded) {
      for (const item of items) {
        const repoFull = item.repository_url.replace(/^https:\/\/api\.github\.com\/repos\//, "");
        const prKey = `${repoFull}#${item.number}`;
        const pr = await fetchPullDetails(repoFull, item.number, headers);
        if (!pr || pr.state !== "open" || pr.draft) continue;

        const { reviews, checkRuns } = await fetchPrReviewsAndCheckRuns(repoFull, pr, headers);
        const humanReqLogins = (pr.requested_reviewers || [])
          .filter((r) => !isBotReviewer(r))
          .map((r) => r.login.toLowerCase());
        const existingReviewIds = reviews
          .filter(
            (r) =>
              r.id &&
              !isBotReviewer(r.user) &&
              (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED")
          )
          .map((r) => r.id);
        const failingNow = checkRuns.some(
          (c) =>
            c.status === "completed" && (c.conclusion === "failure" || c.conclusion === "timed_out")
        );

        await savePrWatcherState(prKey, {
          lastSeenReviewers: humanReqLogins,
          alertedReviewIds: existingReviewIds,
          alertedCiFailureShas: failingNow && pr.head?.sha ? [pr.head.sha] : [],
          updatedAt: new Date().toISOString(),
        });
      }

      if (isRedisConfigured()) {
        await redisCommand(["SET", PR_WATCHER_SEEDED_KEY, new Date().toISOString()]);
      } else {
        memorySeeded = true;
      }
      logger.info("GitHubPRWatcher", "Seeded v2 state for existing open introbotai PRs (0 spam)", {
        seededCount: items.length,
      });
      return { postedReviews: 0, alertsSent: 0 };
    }

    const techMeta = await getChatMeta(techChatId);
    const participantNames = techMeta?.participantNames || {};

    let postedReviews = 0;
    let alertsSent = 0;

    for (const item of items) {
      const repoFull = item.repository_url.replace(/^https:\/\/api\.github\.com\/repos\//, "");
      const repoName = repoFull.split("/").slice(-1)[0] || repoFull;
      const prKey = `${repoFull}#${item.number}`;

      const pr = await fetchPullDetails(repoFull, item.number, headers);
      if (!pr || pr.state !== "open" || pr.draft) continue;

      const existingState = await loadPrWatcherState(prKey);
      const isFreshPr = existingState === null;
      const state: PrWatcherState = existingState || {
        lastSeenReviewers: [],
        alertedReviewIds: [],
        alertedCiFailureShas: [],
        updatedAt: new Date().toISOString(),
      };
      let stateChanged = isFreshPr;

      // -----------------------------------------------------------------------
      // A. REVIEWER ASSIGNED / CHANGED / RE-REQUESTED -> INT: Introbot Tech Team
      // -----------------------------------------------------------------------
      const humanRequested = (pr.requested_reviewers || []).filter((r) => !isBotReviewer(r));
      const currentLogins = Array.from(
        new Set(humanRequested.map((r) => r.login.toLowerCase()))
      ).sort();
      const prevSet = new Set(state.lastSeenReviewers.map((s) => s.toLowerCase()));
      const newlyAssigned = humanRequested.filter((r) => !prevSet.has(r.login.toLowerCase()));

      if (newlyAssigned.length > 0) {
        const resolvedReviewers = await resolveGitHubReviewersToWhatsApp(newlyAssigned);
        if (resolvedReviewers.length > 0) {
          const newLoginsKey = newlyAssigned
            .map((r) => r.login.toLowerCase())
            .sort()
            .join(",");
          const lockOk = await acquireShortPrLock(`post:${prKey}:${newLoginsKey}`, 90);

          if (lockOk) {
            const formatted = formatPrReviewRequestMessage({
              repoName,
              title: pr.title,
              htmlUrl: pr.html_url,
              reviewers: resolvedReviewers,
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
              postedReviews++;
              const wasReviewerChange = prevSet.size > 0;
              state.lastSeenReviewers = currentLogins;
              stateChanged = true;

              const actionLabel = wasReviewerChange
                ? `Reviewer updated on ${prKey}`
                : `Reviewer assigned on ${prKey}`;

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
                input: actionLabel,
                output: humanizeTextMentions(finalDisplayText, formatted.mentionNames),
              });
              logger.info("GitHubPRWatcher", "Auto-posted PR review request", {
                pr: prKey,
                reviewers: resolvedReviewers.map((r) => r.displayName).join(", "),
              });
            }
          }
        }
      } else if (currentLogins.join(",") !== [...prevSet].sort().join(",")) {
        // Reviewer completed review or was removed -> sync state so future re-request triggers cleanly!
        state.lastSeenReviewers = currentLogins;
        stateChanged = true;
      }

      // -----------------------------------------------------------------------
      // B. PRIVATE SELF-CHAT ALERTS (APPROVED / CHANGES_REQUESTED / CI FAILED)
      // -----------------------------------------------------------------------
      if (ownerJid) {
        const { reviews, checkRuns } = await fetchPrReviewsAndCheckRuns(repoFull, pr, headers);

        // 1. Human PR reviews (exclude Tanish's own reviews and bots)
        const relevantReviews = reviews
          .filter(
            (r) =>
              r.id &&
              r.user?.login &&
              !isBotReviewer(r.user) &&
              r.user.login.toLowerCase() !== userLower &&
              (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED")
          )
          .sort((a, b) => a.id - b.id);

        const alertedSet = new Set(state.alertedReviewIds);
        for (const rev of relevantReviews) {
          if (alertedSet.has(rev.id)) continue;

          // If this PR was just discovered (e.g. old Draft flipped to Ready), don't spam >1h old reviews
          if (isFreshPr && rev.submitted_at) {
            const ageMs = Date.now() - new Date(rev.submitted_at).getTime();
            if (ageMs > 60 * 60_000) {
              state.alertedReviewIds.push(rev.id);
              alertedSet.add(rev.id);
              stateChanged = true;
              continue;
            }
          }

          const revLock = await acquireShortPrLock(`rev:${prKey}:${rev.id}`, 600);
          if (!revLock) continue;

          const reviewerName = resolveFriendlyLoginName(rev.user!.login!, participantNames);
          const cleanBody = (rev.body || "").replace(/\s+/g, " ").trim().slice(0, 160);

          const alertBody =
            rev.state === "APPROVED"
              ? `✅ *${reviewerName}* approved *${repoName}#${pr.number}* — ready to merge!\n_${pr.title}_\n${pr.html_url}`
              : `🔁 *${reviewerName}* requested changes on *${repoName}#${pr.number}*\n_${pr.title}_${cleanBody ? `\n"${cleanBody}"` : ""}\n${pr.html_url}`;

          const signedAlert = appendAssistantSignature(alertBody);
          const sent = await dispatchWhatsAppMessage({
            chatId: ownerJid,
            text: signedAlert,
            isScheduled: true,
          });
          if (sent) {
            alertsSent++;
            state.alertedReviewIds.push(rev.id);
            alertedSet.add(rev.id);
            stateChanged = true;
            await appendActivityLog({
              type: "github",
              chatId: ownerJid,
              chatName: "Self-Chat (PR Alert)",
              input: `${rev.state} on ${prKey} by ${reviewerName}`,
              output: signedAlert,
            });
            void sendOwnerPushNotification({
              title:
                rev.state === "APPROVED"
                  ? `PR Approved: ${repoName}#${pr.number}`
                  : `Changes Requested: ${repoName}#${pr.number}`,
              body: `${reviewerName} on "${pr.title}"`,
              tag: `ira-pr-${repoName}-${pr.number}`,
              url: "/",
            });
          }
        }

        // 2. CI Check Run Failures (max once per head commit SHA)
        const headSha = pr.head?.sha;
        if (headSha && !state.alertedCiFailureShas.includes(headSha)) {
          const failingRuns = checkRuns.filter(
            (c) =>
              c.status === "completed" &&
              (c.conclusion === "failure" || c.conclusion === "timed_out")
          );
          if (failingRuns.length > 0) {
            const ciLock = await acquireShortPrLock(`ci:${prKey}:${headSha}`, 600);
            if (ciLock) {
              const failingNames = failingRuns
                .map((r) => r.name || "check")
                .slice(0, 3)
                .join(", ");
              const moreSuffix = failingRuns.length > 3 ? ` +${failingRuns.length - 3} more` : "";
              const ciBody = `❌ *CI failed* on *${repoName}#${pr.number}* (${failingNames}${moreSuffix})\n_${pr.title}_\n${pr.html_url}`;
              const signedCi = appendAssistantSignature(ciBody);
              const sent = await dispatchWhatsAppMessage({
                chatId: ownerJid,
                text: signedCi,
                isScheduled: true,
              });
              if (sent) {
                alertsSent++;
                state.alertedCiFailureShas.push(headSha);
                stateChanged = true;
                await appendActivityLog({
                  type: "github",
                  chatId: ownerJid,
                  chatName: "Self-Chat (CI Alert)",
                  input: `CI failed on ${prKey} (${headSha.slice(0, 7)})`,
                  output: signedCi,
                });
                void sendOwnerPushNotification({
                  title: `CI Failed: ${repoName}#${pr.number}`,
                  body: `Failing: ${failingNames}${moreSuffix}`,
                  tag: `ira-ci-${repoName}-${pr.number}`,
                  url: "/",
                });
              }
            }
          }
        }
      }

      if (stateChanged) {
        await savePrWatcherState(prKey, state);
      }
    }

    return { postedReviews, alertsSent };
  } catch (err) {
    logger.warn("GitHubPRWatcher", "Poll error", { err: String(err) });
    return { postedReviews: 0, alertsSent: 0 };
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

    // Sync current requested reviewers into watcher state so the background watcher won't duplicate
    // this exact assignment, while STILL firing if Tanish later changes/adds a reviewer!
    const existing = await loadPrWatcherState(prKey);
    const currentHumanLogins = (pr.requested_reviewers || [])
      .filter((r) => !isBotReviewer(r))
      .map((r) => r.login.toLowerCase());
    await savePrWatcherState(prKey, {
      lastSeenReviewers: currentHumanLogins,
      alertedReviewIds: existing?.alertedReviewIds || [],
      alertedCiFailureShas: existing?.alertedCiFailureShas || [],
      updatedAt: new Date().toISOString(),
    });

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
