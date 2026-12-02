import { MentionedUser } from "../types";
import { fetchPullDetail } from "./checks";
import { describeGitHubError, githubGet, isGitHubConfigured, whoAmI } from "./client";
import { getGitHubOrg, isBotReviewer, repoFullFromApiUrl, repoShortName } from "./config";
import { parseGitHubUrl } from "./intent-parser";
import { loadPrWatcherState, savePrWatcherState } from "./pr-watcher-state";
import { resolveRepo } from "./repos";
import {
  formatPrReviewRequestMessage,
  ResolvedReviewer,
  resolveGitHubReviewersToWhatsApp,
} from "./reviewers";
import { GitHubPullDetail } from "./types";

const COMMAND_WORDS =
  /\b(post|send|to\s+tech\s*team|request\s+for|pr\s+review|review\s+pr|please|pls|ira)\b/gi;

/**
 * Parses `pr review [repo] [#n] [@reviewers]`. Tagged reviewers are removed by their exact
 * display names first (so "@Arjun Bhaiya" never leaves "Bhaiya" behind as a repo), and the
 * PR number must be a standalone token (digits inside "web3-app" are not a PR number).
 */
export function parsePrReviewCommand(
  commandText: string,
  mentions: MentionedUser[]
): { url?: { repo: string; number: number }; repoQuery?: string; prNumber?: number } {
  const url = parseGitHubUrl(commandText);
  if (url?.repo && url.number) return { url: { repo: url.repo, number: url.number } };

  let cleaned = commandText;
  for (const m of mentions) {
    for (const label of [m.displayName, m.bareId].filter(Boolean) as string[]) {
      cleaned = cleaned.split(`@${label}`).join(" ");
    }
  }
  cleaned = cleaned.replace(/@\S+/g, " ").replace(COMMAND_WORDS, " ");

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const numberToken = tokens.find((t) => /^#?\d{1,6}$/.test(t));
  const repoTokens = tokens.filter((t) => t !== numberToken && /^[a-z0-9_./-]+$/i.test(t));
  return {
    prNumber: numberToken ? Number(numberToken.replace("#", "")) : undefined,
    repoQuery: repoTokens.join(" ") || undefined,
  };
}

async function findTargetPr(
  parsed: ReturnType<typeof parsePrReviewCommand>,
  login: string
): Promise<{ pr?: GitHubPullDetail; repoFull?: string; reply?: string }> {
  if (parsed.url) {
    return {
      pr: await fetchPullDetail(parsed.url.repo, parsed.url.number),
      repoFull: parsed.url.repo,
    };
  }
  if (parsed.repoQuery) {
    const res = await resolveRepo(parsed.repoQuery);
    if (!res.repoFull) {
      return {
        reply: res.candidates.length
          ? `*${parsed.repoQuery}* exact nahi mila. Inme se koi? ${res.candidates.join(", ")}`
          : `*${parsed.repoQuery}* repo *${getGitHubOrg()}* mein nahi mila.`,
      };
    }
    if (parsed.prNumber) {
      return { pr: await fetchPullDetail(res.repoFull, parsed.prNumber), repoFull: res.repoFull };
    }
    const list = await githubGet<GitHubPullDetail[]>(
      `/repos/${res.repoFull}/pulls?state=open&sort=created&direction=desc&per_page=10`
    );
    const pr = list.find((p) => p.user?.login?.toLowerCase() === login.toLowerCase()) || list[0];
    return pr
      ? { pr, repoFull: res.repoFull }
      : { reply: `No open PR found in *${res.repoFull}*.` };
  }
  const q = ["is:pr", "is:open", `org:${getGitHubOrg()}`, `author:${login}`]
    .map(encodeURIComponent)
    .join("+");
  const search = await githubGet<{ items?: Array<{ number: number; repository_url: string }> }>(
    `/search/issues?q=${q}&sort=created&order=desc&per_page=3`
  );
  const latest = search.items?.[0];
  if (!latest) return { reply: `No open PRs found for *${login}* in *${getGitHubOrg()}*.` };
  const repoFull = repoFullFromApiUrl(latest.repository_url);
  return { pr: await fetchPullDetail(repoFull, latest.number), repoFull };
}

/**
 * On-demand `ira pr review [repo] [pr#] [@Reviewer]`: full URL, repo + number, repo only
 * (latest open PR), or nothing (owner's latest open org PR).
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
  const fail = (msg: string) => ({ ok: false, text: msg, displayText: msg, mentionedJids: [] });
  if (!isGitHubConfigured())
    return fail("GitHub integration abhi configured nahi hai (`GITHUB_TOKEN` missing).");

  try {
    const login = await whoAmI();
    const target = await findTargetPr(
      parsePrReviewCommand(params.commandText, params.explicitMentions),
      login
    );
    if (!target.pr || !target.repoFull) return fail(target.reply || "Matching PR nahi mila.");
    const { pr, repoFull } = target;
    const prKey = `${repoFull}#${pr.number}`;

    const reviewers: ResolvedReviewer[] =
      params.explicitMentions.length > 0
        ? params.explicitMentions.map((m) => ({
            jid: m.jid,
            bareId: m.bareId,
            displayName: m.displayName || m.bareId,
          }))
        : await resolveGitHubReviewersToWhatsApp(pr.requested_reviewers || []);

    const formatted = formatPrReviewRequestMessage({
      repoName: repoShortName(repoFull),
      title: pr.title,
      htmlUrl: pr.html_url,
      reviewers,
      mode: params.mode,
    });

    // Sync reviewers into watcher state so the background watcher does not double-post.
    const existing = await loadPrWatcherState(prKey);
    await savePrWatcherState(prKey, {
      lastSeenReviewers: (pr.requested_reviewers || [])
        .filter((r) => !isBotReviewer(r))
        .map((r) => r.login.toLowerCase()),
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
    return fail(describeGitHubError(err));
  }
}
