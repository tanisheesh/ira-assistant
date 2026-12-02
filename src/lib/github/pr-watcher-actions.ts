import { logger } from "../logger";
import {
  appendAssistantSignature,
  getAssistantName,
  getOwnerName,
  humanizeTextMentions,
} from "../mentions";
import { sendOwnerPushNotification } from "../push";
import { dispatchWhatsAppMessage } from "../scheduler";
import { appendActivityLog, appendChatHistory, getChatMeta } from "../store";
import { fetchCheckRuns, fetchCommitStatus, summarizeCi } from "./checks";
import { repoShortName } from "./config";
import { acquireShortPrLock } from "./pr-watcher-state";
import { formatPrReviewRequestMessage, resolveGitHubReviewersToWhatsApp } from "./reviewers";
import { GitHubPullDetail } from "./types";

/** Side-effecting steps of the PR watcher: CI failure lookup, Tech Team posts, owner alerts. */

export async function ciFailures(repoFull: string, sha?: string): Promise<string[]> {
  const [runs, status] = await Promise.all([
    fetchCheckRuns(repoFull, sha),
    fetchCommitStatus(repoFull, sha),
  ]);
  return summarizeCi(runs, status)
    .checks.filter((c) => c.state === "failed")
    .map((c) => c.name);
}

export async function postReviewerRequest(
  pr: GitHubPullDetail,
  repoFull: string,
  prKey: string,
  newlyAssigned: Array<{ login: string; type?: string; name?: string | null }>,
  techChatId: string,
  wasReviewerChange: boolean
): Promise<boolean> {
  const reviewers = await resolveGitHubReviewersToWhatsApp(newlyAssigned);
  if (reviewers.length === 0) return false;
  const loginsKey = newlyAssigned
    .map((r) => r.login.toLowerCase())
    .sort()
    .join(",");
  if (!(await acquireShortPrLock(`post:${prKey}:${loginsKey}`, 90))) return false;

  const formatted = formatPrReviewRequestMessage({
    repoName: repoShortName(repoFull),
    title: pr.title,
    htmlUrl: pr.html_url,
    reviewers,
    mode: "whatsapp-socket",
  });
  const sent = await dispatchWhatsAppMessage({
    chatId: techChatId,
    text: appendAssistantSignature(formatted.text),
    mentions: formatted.mentionedJids,
  });
  if (!sent) return false;

  const techMeta = await getChatMeta(techChatId);
  await appendChatHistory(
    techChatId,
    {
      senderName: `${getOwnerName()} (${getAssistantName()})`,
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
    chatName: techMeta?.name || "Tech Team",
    input: `${wasReviewerChange ? "Reviewer updated" : "Reviewer assigned"} on ${prKey}`,
    output: humanizeTextMentions(
      appendAssistantSignature(formatted.displayText),
      formatted.mentionNames
    ),
  });
  logger.info("GitHubPRWatcher", "Auto-posted PR review request", {
    pr: prKey,
    reviewers: reviewers.map((r) => r.displayName).join(", "),
  });
  return true;
}

export async function sendOwnerAlert(
  ownerJid: string,
  body: string,
  log: string,
  push: { title: string; body: string; tag: string }
) {
  const signed = appendAssistantSignature(body);
  const sent = await dispatchWhatsAppMessage({ chatId: ownerJid, text: signed, isScheduled: true });
  if (!sent) return false;
  await appendActivityLog({
    type: "github",
    chatId: ownerJid,
    chatName: "Self-Chat (PR Alert)",
    input: log,
    output: signed,
  });
  void sendOwnerPushNotification({ ...push, url: "/" });
  return true;
}
