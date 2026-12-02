import {
  fetchAllReviews,
  fetchCheckRuns,
  fetchCommitStatus,
  fetchPullDetail,
  summarizeCi,
  summarizeReviews,
} from "./checks";
import { githubGet, githubGetOptional } from "./client";
import { getGitHubOrg, getGitHubReviewerMap, isBotReviewer, repoFullFromApiUrl } from "./config";
import {
  GitHubComment,
  GitHubCommit,
  GitHubFileChange,
  GitHubPullDetail,
  GitHubSearchIssue,
  GitHubWorkflowRun,
} from "./types";

const clip = (s: string | null | undefined, n: number) =>
  (s || "")
    .replace(/\n*>\s*Message from[^\n]*/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, n);

export interface IssueListItem {
  repo: string;
  number: number;
  title: string;
  author?: string;
  draft?: boolean;
  updatedAt?: string;
  url?: string;
}

async function searchIssues(
  qualifiers: string[]
): Promise<{ total: number; items: IssueListItem[] }> {
  const q = qualifiers.map((part) => encodeURIComponent(part)).join("+");
  const data = await githubGet<{ total_count?: number; items?: GitHubSearchIssue[] }>(
    `/search/issues?q=${q}&sort=updated&order=desc&per_page=30`
  );
  const items = (data.items || []).map((i) => ({
    repo: repoFullFromApiUrl(i.repository_url),
    number: i.number,
    title: i.title,
    author: i.user?.login,
    draft: i.draft,
    updatedAt: i.updated_at,
    url: i.html_url,
  }));
  return { total: data.total_count ?? items.length, items };
}

export function queryMyOpenPrs(login: string) {
  return searchIssues([
    "is:pr",
    "is:open",
    `org:${getGitHubOrg()}`,
    `author:${login}`,
    "archived:false",
  ]);
}

export function queryReviewRequests(login: string) {
  return searchIssues([
    "is:pr",
    "is:open",
    `org:${getGitHubOrg()}`,
    `review-requested:${login}`,
    "archived:false",
  ]);
}

export function queryAssignedIssues(login: string) {
  return searchIssues(["is:issue", "is:open", `org:${getGitHubOrg()}`, `assignee:${login}`]);
}

/** Finds which org repo "#266" belongs to among PRs involving the owner (open or recent). */
export async function findPrRepoByNumber(login: string, prNumber: number): Promise<string[]> {
  const res = await searchIssues(["is:pr", `org:${getGitHubOrg()}`, `involves:${login}`]);
  return Array.from(new Set(res.items.filter((i) => i.number === prNumber).map((i) => i.repo)));
}

export async function queryRepoPrs(repoFull: string) {
  const prs = await githubGet<GitHubPullDetail[]>(
    `/repos/${repoFull}/pulls?state=open&per_page=20`
  );
  return prs.map((p) => ({
    number: p.number,
    title: p.title,
    author: p.user?.login,
    draft: p.draft,
    url: p.html_url,
    waitingOn: (p.requested_reviewers || [])
      .filter((r) => !isBotReviewer(r))
      .map((r) => getGitHubReviewerMap()[r.login.toLowerCase()]?.displayName || r.login),
  }));
}

/** Full PR picture: status, mergeability, reviews (all pages), CI (checks + statuses), files, comments. */
export async function queryPrDetail(repoFull: string, prNumber: number) {
  const pr = await fetchPullDetail(repoFull, prNumber);
  const sha = pr.head?.sha;
  const [reviews, checkRuns, status, files, comments] = await Promise.all([
    fetchAllReviews(repoFull, prNumber),
    fetchCheckRuns(repoFull, sha),
    fetchCommitStatus(repoFull, sha),
    githubGetOptional<GitHubFileChange[]>(`/repos/${repoFull}/pulls/${prNumber}/files?per_page=30`),
    githubGetOptional<GitHubComment[]>(
      `/repos/${repoFull}/issues/${prNumber}/comments?per_page=30`
    ),
  ]);
  return {
    repo: repoFull,
    number: pr.number,
    title: pr.title,
    url: pr.html_url,
    state: pr.merged ? "merged" : pr.state,
    draft: pr.draft,
    author: pr.user?.login,
    baseBranch: pr.base?.ref,
    headBranch: pr.head?.ref,
    mergeable: pr.mergeable ?? null,
    mergeableState: pr.mergeable_state,
    mergedBy: pr.merged_by?.login,
    mergedAt: pr.merged_at,
    createdAt: pr.created_at,
    updatedAt: pr.updated_at,
    labels: (pr.labels || []).map((l) => l.name).filter(Boolean),
    size: {
      files: pr.changed_files ?? 0,
      additions: pr.additions ?? 0,
      deletions: pr.deletions ?? 0,
    },
    description: clip(pr.body, 1500),
    reviews: summarizeReviews(pr, reviews),
    ci: summarizeCi(checkRuns, status),
    files: (files || []).slice(0, 30).map((f) => ({
      file: f.filename,
      status: f.status,
      changes: `+${f.additions ?? 0}/-${f.deletions ?? 0}`,
    })),
    recentComments: (comments || []).slice(-10).map((c) => ({
      by: c.user?.login,
      at: c.created_at,
      text: clip(c.body, 300),
    })),
  };
}

export async function queryIssueDetail(repoFull: string, issueNumber: number) {
  const [issue, comments] = await Promise.all([
    githubGet<GitHubSearchIssue & { body?: string | null; assignees?: Array<{ login?: string }> }>(
      `/repos/${repoFull}/issues/${issueNumber}`
    ),
    githubGetOptional<GitHubComment[]>(
      `/repos/${repoFull}/issues/${issueNumber}/comments?per_page=30`
    ),
  ]);
  return {
    repo: repoFull,
    number: issue.number,
    title: issue.title,
    url: issue.html_url,
    state: issue.state,
    isPullRequest: Boolean(issue.pull_request),
    author: issue.user?.login,
    assignees: (issue.assignees || []).map((a) => a.login).filter(Boolean),
    labels: (issue.labels || []).map((l) => l.name).filter(Boolean),
    description: clip(issue.body, 1500),
    recentComments: (comments || []).slice(-8).map((c) => ({
      by: c.user?.login,
      at: c.created_at,
      text: clip(c.body, 300),
    })),
  };
}

export async function queryRecentCommits(repoFull: string) {
  const commits = await githubGet<GitHubCommit[]>(`/repos/${repoFull}/commits?per_page=10`);
  return commits.map((c) => ({
    sha: c.sha.slice(0, 7),
    message: clip(c.commit?.message?.split("\n")[0], 140),
    author: c.author?.login || c.commit?.author?.name,
    date: c.commit?.author?.date,
    url: c.html_url,
  }));
}

export async function queryCiRuns(repoFull: string) {
  const data = await githubGet<{ workflow_runs?: GitHubWorkflowRun[] }>(
    `/repos/${repoFull}/actions/runs?per_page=6`
  );
  return (data.workflow_runs || []).map((r) => ({
    workflow: r.name,
    branch: r.head_branch,
    status: r.status,
    conclusion: r.conclusion,
    at: r.created_at,
    url: r.html_url,
  }));
}
