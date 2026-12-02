import { logger } from "../logger";
import { getAssistantSettings, getChatMeta } from "../store";
import { fetchAllReviews, fetchPullDetail } from "./checks";
import { githubGet, isGitHubConfigured, whoAmI } from "./client";
import {
  getGitHubOrg,
  getTechTeamChatId,
  isBotReviewer,
  repoFullFromApiUrl,
  repoShortName,
  resolveFriendlyLoginName,
} from "./config";
import {
  acquireShortPrLock,
  emptyPrWatcherState,
  isPrWatcherSeeded,
  loadPrWatcherState,
  markPrWatcherSeeded,
  PrWatcherState,
  savePrWatcherState,
} from "./pr-watcher-state";
import { ciFailures, postReviewerRequest, sendOwnerAlert } from "./pr-watcher-actions";
import { GitHubReviewItem } from "./types";

export interface PrWatcherTickResult {
  postedReviews: number;
  alertsSent: number;
}

const VERDICT_STATES = new Set(["APPROVED", "CHANGES_REQUESTED"]);
let warnedMissingTechChat = false;

/**
 * Autonomous 2-minute PR watcher:
 * A. Tech Team chat: posts `*REQUEST FOR PR REVIEW*` when a human reviewer is newly assigned,
 *    swapped or re-requested on the owner's open non-draft org PRs (skipped when
 *    `TECH_TEAM_CHAT_ID` is unset — no more endless retries to an empty chat id).
 * B. Owner Self-Chat: private alerts for APPROVED / CHANGES_REQUESTED reviews and CI failures
 *    (GitHub Actions check-runs AND commit statuses), once per review id / head commit.
 * First run only seeds state, so existing PRs never spam.
 */
export async function checkAndAutoPostNewIntrobotPRs(
  ownerJid?: string
): Promise<PrWatcherTickResult> {
  const none = { postedReviews: 0, alertsSent: 0 };
  if (process.env.GITHUB_AUTO_PR_WATCHER === "false" || !isGitHubConfigured()) return none;
  if ((await getAssistantSettings()).paused) return none;

  const org = getGitHubOrg();
  const techChatId = getTechTeamChatId();
  if (!techChatId && !warnedMissingTechChat) {
    warnedMissingTechChat = true;
    logger.warn(
      "GitHubPRWatcher",
      "TECH_TEAM_CHAT_ID not set; only private Self-Chat PR alerts are active"
    );
  }

  try {
    const login = await whoAmI();
    const loginLower = login.toLowerCase();
    const q = ["is:pr", "is:open", `org:${org}`, `author:${login}`, "draft:false"]
      .map(encodeURIComponent)
      .join("+");
    const search = await githubGet<{ items?: Array<{ number: number; repository_url: string }> }>(
      `/search/issues?q=${q}&sort=updated&order=desc&per_page=30`
    );
    const items = search.items || [];

    if (!(await isPrWatcherSeeded())) {
      for (const item of items) {
        const repoFull = repoFullFromApiUrl(item.repository_url);
        try {
          const pr = await fetchPullDetail(repoFull, item.number);
          if (pr.state !== "open" || pr.draft) continue;
          const [reviews, failing] = await Promise.all([
            fetchAllReviews(repoFull, pr.number),
            ciFailures(repoFull, pr.head?.sha),
          ]);
          await savePrWatcherState(`${repoFull}#${item.number}`, {
            lastSeenReviewers: (pr.requested_reviewers || [])
              .filter((r) => !isBotReviewer(r))
              .map((r) => r.login.toLowerCase()),
            alertedReviewIds: reviews
              .filter((r) => r.id && !isBotReviewer(r.user) && VERDICT_STATES.has(r.state))
              .map((r) => r.id),
            alertedCiFailureShas: failing.length > 0 && pr.head?.sha ? [pr.head.sha] : [],
            updatedAt: new Date().toISOString(),
          });
        } catch (err) {
          logger.warn("GitHubPRWatcher", "Seeding skipped a PR", {
            pr: `${repoFull}#${item.number}`,
            err: String(err).slice(0, 80),
          });
        }
      }
      await markPrWatcherSeeded();
      logger.info("GitHubPRWatcher", "Seeded watcher state for existing open PRs (0 spam)", {
        seededCount: items.length,
      });
      return none;
    }

    const participantNames = techChatId
      ? (await getChatMeta(techChatId))?.participantNames || {}
      : {};
    let postedReviews = 0;
    let alertsSent = 0;

    for (const item of items) {
      const repoFull = repoFullFromApiUrl(item.repository_url);
      const repoName = repoShortName(repoFull);
      const prKey = `${repoFull}#${item.number}`;
      try {
        const pr = await fetchPullDetail(repoFull, item.number);
        if (pr.state !== "open" || pr.draft) continue;

        const existing = await loadPrWatcherState(prKey);
        const isFreshPr = existing === null;
        const state: PrWatcherState = existing || emptyPrWatcherState();
        let changed = isFreshPr;

        // A. Reviewer assigned / swapped / re-requested → Tech Team chat
        const humanRequested = (pr.requested_reviewers || []).filter((r) => !isBotReviewer(r));
        const currentLogins = Array.from(
          new Set(humanRequested.map((r) => r.login.toLowerCase()))
        ).sort();
        const prevSet = new Set(state.lastSeenReviewers.map((s) => s.toLowerCase()));
        const newlyAssigned = humanRequested.filter((r) => !prevSet.has(r.login.toLowerCase()));
        if (newlyAssigned.length > 0 && techChatId) {
          if (
            await postReviewerRequest(
              pr,
              repoFull,
              prKey,
              newlyAssigned,
              techChatId,
              prevSet.size > 0
            )
          ) {
            postedReviews++;
            state.lastSeenReviewers = currentLogins;
            changed = true;
          }
        } else if (currentLogins.join(",") !== [...prevSet].sort().join(",")) {
          state.lastSeenReviewers = currentLogins;
          changed = true;
        }

        // B. Private Self-Chat alerts
        if (ownerJid) {
          const reviews: GitHubReviewItem[] = await fetchAllReviews(repoFull, pr.number);
          const alerted = new Set(state.alertedReviewIds);
          const verdicts = reviews
            .filter(
              (r) =>
                r.id &&
                r.user?.login &&
                !isBotReviewer(r.user) &&
                r.user.login.toLowerCase() !== loginLower &&
                VERDICT_STATES.has(r.state)
            )
            .sort((a, b) => a.id - b.id);
          for (const rev of verdicts) {
            if (alerted.has(rev.id)) continue;
            if (
              isFreshPr &&
              rev.submitted_at &&
              Date.now() - Date.parse(rev.submitted_at) > 3600_000
            ) {
              state.alertedReviewIds.push(rev.id);
              alerted.add(rev.id);
              changed = true;
              continue;
            }
            if (!(await acquireShortPrLock(`rev:${prKey}:${rev.id}`, 600))) continue;
            const who = resolveFriendlyLoginName(rev.user!.login!, participantNames);
            const note = (rev.body || "").replace(/\s+/g, " ").trim().slice(0, 160);
            const approved = rev.state === "APPROVED";
            const body = approved
              ? `✅ *${who}* approved *${repoName}#${pr.number}* — ready to merge!\n_${pr.title}_\n${pr.html_url}`
              : `🔁 *${who}* requested changes on *${repoName}#${pr.number}*\n_${pr.title}_${note ? `\n"${note}"` : ""}\n${pr.html_url}`;
            if (
              await sendOwnerAlert(ownerJid, body, `${rev.state} on ${prKey} by ${who}`, {
                title: approved
                  ? `PR Approved: ${repoName}#${pr.number}`
                  : `Changes Requested: ${repoName}#${pr.number}`,
                body: `${who} on "${pr.title}"`,
                tag: `ira-pr-${repoName}-${pr.number}`,
              })
            ) {
              alertsSent++;
              state.alertedReviewIds.push(rev.id);
              alerted.add(rev.id);
              changed = true;
            }
          }

          const headSha = pr.head?.sha;
          if (headSha && !state.alertedCiFailureShas.includes(headSha)) {
            const failing = await ciFailures(repoFull, headSha);
            if (failing.length > 0 && (await acquireShortPrLock(`ci:${prKey}:${headSha}`, 600))) {
              const names = `${failing.slice(0, 3).join(", ")}${failing.length > 3 ? ` +${failing.length - 3} more` : ""}`;
              if (
                await sendOwnerAlert(
                  ownerJid,
                  `❌ *CI failed* on *${repoName}#${pr.number}* (${names})\n_${pr.title}_\n${pr.html_url}`,
                  `CI failed on ${prKey} (${headSha.slice(0, 7)})`,
                  {
                    title: `CI Failed: ${repoName}#${pr.number}`,
                    body: `Failing: ${names}`,
                    tag: `ira-ci-${repoName}-${pr.number}`,
                  }
                )
              ) {
                alertsSent++;
                state.alertedCiFailureShas.push(headSha);
                changed = true;
              }
            }
          }
        }

        if (changed) await savePrWatcherState(prKey, state);
      } catch (err) {
        logger.warn("GitHubPRWatcher", "PR check skipped", {
          pr: prKey,
          err: String(err).slice(0, 120),
        });
      }
    }
    return { postedReviews, alertsSent };
  } catch (err) {
    logger.warn("GitHubPRWatcher", "Poll error", { err: String(err).slice(0, 160) });
    return none;
  }
}
