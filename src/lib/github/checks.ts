import { githubGet, githubGetAll, githubGetOptional } from "./client";
import { getGitHubReviewerMap, isBotReviewer } from "./config";
import {
  GitHubCheckRunItem,
  GitHubCommitStatus,
  GitHubPullDetail,
  GitHubReviewItem,
} from "./types";

const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure"]);
const NEUTRAL_CONCLUSIONS = new Set([
  "cancelled",
  "skipped",
  "neutral",
  "stale",
  "action_required",
]);

export interface CiCheck {
  name: string;
  state: "passed" | "failed" | "pending" | "neutral";
  source: "check_run" | "status";
}

export interface CiSummary {
  overall: "passed" | "failed" | "pending" | "none";
  checks: CiCheck[];
}

export interface ReviewSummary {
  approvedBy: string[];
  changesRequestedBy: string[];
  commentedBy: string[];
  waitingOn: string[];
  botReviews: string[];
  latest: Array<{ reviewer: string; state: string; body: string; submittedAt?: string }>;
}

function displayLogin(login: string): string {
  return getGitHubReviewerMap()[login.toLowerCase()]?.displayName || login;
}

export async function fetchPullDetail(
  repoFull: string,
  prNumber: number
): Promise<GitHubPullDetail> {
  return githubGet<GitHubPullDetail>(`/repos/${repoFull}/pulls/${prNumber}`);
}

export async function fetchAllReviews(
  repoFull: string,
  prNumber: number
): Promise<GitHubReviewItem[]> {
  return githubGetAll<GitHubReviewItem>(
    `/repos/${repoFull}/pulls/${prNumber}/reviews?per_page=100`
  );
}

export async function fetchCheckRuns(
  repoFull: string,
  sha?: string
): Promise<GitHubCheckRunItem[]> {
  if (!sha) return [];
  const data = await githubGetOptional<{ check_runs?: GitHubCheckRunItem[] }>(
    `/repos/${repoFull}/commits/${sha}/check-runs?per_page=50`
  );
  return data?.check_runs || [];
}

export async function fetchCommitStatus(
  repoFull: string,
  sha?: string
): Promise<GitHubCommitStatus | null> {
  if (!sha) return null;
  return githubGetOptional<GitHubCommitStatus>(`/repos/${repoFull}/commits/${sha}/status`);
}

/** Merges GitHub Actions check-runs with legacy commit statuses (Vercel, external CI). */
export function summarizeCi(
  checkRuns: GitHubCheckRunItem[],
  status: GitHubCommitStatus | null
): CiSummary {
  const checks: CiCheck[] = checkRuns.map((r) => ({
    name: r.name || "check",
    source: "check_run",
    state:
      r.status !== "completed"
        ? "pending"
        : r.conclusion && FAILED_CONCLUSIONS.has(r.conclusion)
          ? "failed"
          : r.conclusion && NEUTRAL_CONCLUSIONS.has(r.conclusion)
            ? "neutral"
            : "passed",
  }));
  for (const s of status?.statuses || []) {
    checks.push({
      name: s.context || "status",
      source: "status",
      state:
        s.state === "failure" || s.state === "error"
          ? "failed"
          : s.state === "pending"
            ? "pending"
            : "passed",
    });
  }
  if (checks.length === 0) return { overall: "none", checks };
  const overall = checks.some((c) => c.state === "failed")
    ? "failed"
    : checks.some((c) => c.state === "pending")
      ? "pending"
      : "passed";
  return { overall, checks };
}

/** Latest review state per human reviewer (incl. COMMENTED) + bot review notes. */
export function summarizeReviews(pr: GitHubPullDetail, reviews: GitHubReviewItem[]): ReviewSummary {
  const latestByUser = new Map<string, GitHubReviewItem>();
  const botReviews = new Set<string>();
  for (const r of reviews) {
    const login = r.user?.login;
    if (!login) continue;
    if (isBotReviewer(r.user)) {
      botReviews.add(login);
      continue;
    }
    const prev = latestByUser.get(login);
    // A later COMMENTED review must not hide an earlier APPROVED/CHANGES_REQUESTED verdict.
    if (!prev || r.state !== "COMMENTED" || prev.state === "COMMENTED") latestByUser.set(login, r);
  }
  const by = (state: string) =>
    Array.from(latestByUser.values())
      .filter((r) => r.state === state)
      .map((r) => displayLogin(r.user!.login!));
  return {
    approvedBy: by("APPROVED"),
    changesRequestedBy: by("CHANGES_REQUESTED"),
    commentedBy: by("COMMENTED"),
    waitingOn: (pr.requested_reviewers || [])
      .filter((r) => !isBotReviewer(r))
      .map((r) => displayLogin(r.login)),
    botReviews: Array.from(botReviews),
    latest: Array.from(latestByUser.values())
      .slice(-6)
      .map((r) => ({
        reviewer: displayLogin(r.user!.login!),
        state: r.state,
        body: (r.body || "").replace(/\s+/g, " ").trim().slice(0, 240),
        submittedAt: r.submitted_at,
      })),
  };
}

export function formatCiLine(ci: CiSummary): string {
  if (ci.overall === "none") return "";
  const failed = ci.checks.filter((c) => c.state === "failed");
  const pending = ci.checks.filter((c) => c.state === "pending");
  if (ci.overall === "failed") {
    return `❌ CI failing (${failed.length}/${ci.checks.length}): ${failed
      .slice(0, 3)
      .map((c) => c.name)
      .join(", ")}`;
  }
  if (ci.overall === "pending") return `⏳ CI running (${pending.length} pending)`;
  return `✅ CI passed (${ci.checks.length})`;
}

export function formatReviewLine(r: ReviewSummary): string {
  const parts: string[] = [];
  if (r.approvedBy.length > 0) parts.push(`✅ Approved by ${r.approvedBy.join(", ")}`);
  if (r.changesRequestedBy.length > 0) {
    parts.push(`🔁 Changes requested by ${r.changesRequestedBy.join(", ")}`);
  }
  if (r.commentedBy.length > 0) parts.push(`💬 Comments from ${r.commentedBy.join(", ")}`);
  if (r.waitingOn.length > 0) parts.push(`👀 Waiting on ${r.waitingOn.join(", ")}`);
  return parts.join(" · ");
}
