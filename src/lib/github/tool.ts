import { wrapUntrustedBlock } from "../brain/schemas";
import { logger } from "../logger";
import { describeGitHubError, isGitHubConfigured, whoAmI } from "./client";
import { getGitHubOrg } from "./config";
import {
  formatCiRuns,
  formatCommits,
  formatIssueDetail,
  formatIssueList,
  formatPrDetail,
  formatRepoPrs,
  noOpenPrsText,
} from "./format";
import { GitHubRequest } from "./intent-parser";
import {
  findPrRepoByNumber,
  queryAssignedIssues,
  queryCiRuns,
  queryIssueDetail,
  queryMyOpenPrs,
  queryPrDetail,
  queryRecentCommits,
  queryRepoPrs,
  queryReviewRequests,
} from "./queries";
import { resolveRepo } from "./repos";

export interface GitHubToolResult {
  /** Deterministic WhatsApp text (used directly for listings and as the writer fallback). */
  replyBody: string;
  /** Grounded data block for the Stage-2 writer, present when a free-form question was asked. */
  toolContextBlock?: string;
}

const MAX_CONTEXT_CHARS = 7000;

function buildContextBlock(data: unknown, question: string): string {
  let json = JSON.stringify(data);
  if (json.length > MAX_CONTEXT_CHARS) json = `${json.slice(0, MAX_CONTEXT_CHARS)}…(truncated)`;
  return `LIVE GITHUB DATA (fetched ${new Date().toISOString()} — authoritative). Answer the owner's question ONLY from this data; if the answer is not in it, say you couldn't find it. Include the relevant PR/issue link. Never invent reviewers, CI results or statuses.
${wrapUntrustedBlock("untrusted_github_data", json)}
OWNER QUESTION: ${wrapUntrustedBlock("untrusted_owner_command", question)}`;
}

async function resolveRepoOrAsk(
  repo: string | null | undefined,
  login: string,
  prNumber?: number | null
): Promise<{ repoFull?: string; reply?: string }> {
  if (!repo && prNumber) {
    const repos = await findPrRepoByNumber(login, prNumber);
    if (repos.length === 1) return { repoFull: repos[0] };
    if (repos.length > 1) {
      return { reply: `#${prNumber} kai repos mein hai: ${repos.join(", ")} — kaunsa repo?` };
    }
    return {
      reply: `#${prNumber} kis repo ka hai? Repo ka naam bhi batao (e.g. \`pr status blitz ${prNumber}\`).`,
    };
  }
  const res = await resolveRepo(repo);
  if (res.outOfScope) {
    return {
      reply: `Main sirf *${getGitHubOrg()}* org ke repos dekh sakti hu — *${res.outOfScope}* scope ke bahar hai.`,
    };
  }
  if (res.repoFull) return { repoFull: res.repoFull };
  if (res.candidates.length > 0) {
    return {
      reply: `*${repo}* exact nahi mila. Inme se koi? ${res.candidates.map((c) => `\`${c}\``).join(", ")}`,
    };
  }
  return {
    reply: repo
      ? `*${repo}* naam ka repo *${getGitHubOrg()}* mein nahi mila.`
      : "Kaunsa repo? Naam batao.",
  };
}

/**
 * Executes one GitHub request inside the org scope and returns deterministic text plus,
 * when the owner asked a real question, a grounded JSON block for the conversational writer.
 * Errors are explained (bad token, SSO, rate limit…) instead of a vague "couldn't find".
 */
export async function runGitHubTool(req: GitHubRequest): Promise<GitHubToolResult> {
  if (!isGitHubConfigured()) {
    return { replyBody: "GitHub integration abhi configured nahi hai (`GITHUB_TOKEN` missing)." };
  }
  const question = req.question?.trim() || "";
  try {
    const login = await whoAmI();
    const withContext = (replyBody: string, data: unknown): GitHubToolResult =>
      question ? { replyBody, toolContextBlock: buildContextBlock(data, question) } : { replyBody };

    if (req.intent === "my_prs") {
      const list = await queryMyOpenPrs(login);
      return withContext(
        formatIssueList(`Your open ${getGitHubOrg()} PRs`, list, noOpenPrsText()),
        list
      );
    }
    if (req.intent === "review_requests") {
      const list = await queryReviewRequests(login);
      return withContext(
        formatIssueList(
          "PRs waiting for your review",
          list,
          "Koi PR tumhare review ka wait nahi kar raha. ✅"
        ),
        list
      );
    }
    if (req.intent === "assigned_issues") {
      const list = await queryAssignedIssues(login);
      return withContext(
        formatIssueList(
          "Issues assigned to you",
          list,
          "Tumhe koi open issue assigned nahi hai. ✅"
        ),
        list
      );
    }

    const target = await resolveRepoOrAsk(req.repo, login, req.number);
    if (!target.repoFull) return { replyBody: target.reply || "Kaunsa repo?" };
    const repoFull = target.repoFull;

    if (req.intent === "pr_detail" && req.number) {
      const detail = await queryPrDetail(repoFull, req.number);
      return withContext(formatPrDetail(detail), detail);
    }
    if (req.intent === "issue_detail" && req.number) {
      const detail = await queryIssueDetail(repoFull, req.number);
      return withContext(formatIssueDetail(detail), detail);
    }
    if (req.intent === "recent_commits") {
      const commits = await queryRecentCommits(repoFull);
      return withContext(formatCommits(repoFull, commits), { repo: repoFull, commits });
    }
    if (req.intent === "ci_runs") {
      const runs = await queryCiRuns(repoFull);
      return withContext(formatCiRuns(repoFull, runs), { repo: repoFull, runs });
    }
    const prs = await queryRepoPrs(repoFull);
    return withContext(formatRepoPrs(repoFull, prs), { repo: repoFull, openPrs: prs });
  } catch (err) {
    logger.warn("GitHubTool", "GitHub request failed", {
      intent: req.intent,
      err: String(err).slice(0, 160),
    });
    return { replyBody: describeGitHubError(err) };
  }
}
