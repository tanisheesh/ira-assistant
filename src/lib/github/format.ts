import { formatCiLine, formatReviewLine } from "./checks";
import { getGitHubOrg, repoShortName } from "./config";
import type {
  IssueListItem,
  queryCiRuns,
  queryIssueDetail,
  queryPrDetail,
  queryRecentCommits,
  queryRepoPrs,
} from "./queries";

/** Deterministic WhatsApp-markdown formatters (fallback + plain listings, zero LLM). */

export function formatIssueList(
  title: string,
  list: { total: number; items: IssueListItem[] },
  emptyText: string
): string {
  if (list.items.length === 0) return emptyText;
  const lines = list.items
    .slice(0, 12)
    .map(
      (i) => `• *${repoShortName(i.repo)}#${i.number}* — ${i.title}${i.draft ? " _(draft)_" : ""}`
    );
  const more = list.total > lines.length ? `\n_+${list.total - lines.length} more_` : "";
  return `🐙 *${title} (${list.total}):*\n${lines.join("\n")}${more}`;
}

export function formatRepoPrs(
  repoFull: string,
  prs: Awaited<ReturnType<typeof queryRepoPrs>>
): string {
  if (prs.length === 0) return `🐙 *${repoFull}* has zero open PRs right now! ✅`;
  const lines = prs.map((p) => {
    const revNote = p.waitingOn.length > 0 ? ` · 👀 ${p.waitingOn.join(", ")}` : "";
    return `• *#${p.number}* ${p.title} _(${p.author || "?"}${p.draft ? ", draft" : ""}${revNote})_`;
  });
  return `🐙 *Open PRs in ${repoFull} (${prs.length}):*\n${lines.join("\n")}`;
}

export function formatPrDetail(d: Awaited<ReturnType<typeof queryPrDetail>>): string {
  const badge =
    d.state === "merged"
      ? "✅ Merged"
      : d.state === "closed"
        ? "❌ Closed"
        : d.draft
          ? "📝 Draft"
          : "🟢 Open";
  const lines = [
    `🐙 *${d.repo}#${d.number}* (${badge})`,
    `*${d.title}*`,
    `By @${d.author || "?"} • ${d.size.files} files (+${d.size.additions} / -${d.size.deletions})${
      d.baseBranch ? ` • ${d.headBranch} → ${d.baseBranch}` : ""
    }`,
  ];
  const review = formatReviewLine(d.reviews);
  if (review) lines.push(review);
  const ci = formatCiLine(d.ci);
  if (ci) lines.push(ci);
  if (d.state === "open" && d.mergeableState === "dirty") lines.push("⚠️ Merge conflicts hain");
  lines.push(d.url);
  return lines.join("\n");
}

export function formatIssueDetail(d: Awaited<ReturnType<typeof queryIssueDetail>>): string {
  return [
    `🐙 *${d.repo}#${d.number}* (${d.state})`,
    `*${d.title}*`,
    d.assignees.length > 0 ? `Assigned: ${d.assignees.join(", ")}` : "",
    d.url || "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function formatCommits(
  repoFull: string,
  commits: Awaited<ReturnType<typeof queryRecentCommits>>
): string {
  if (commits.length === 0) return `🐙 *${repoFull}* mein koi recent commit nahi mila.`;
  return `🐙 *Recent commits in ${repoFull}:*\n${commits
    .map((c) => `• \`${c.sha}\` ${c.message} _(${c.author || "?"})_`)
    .join("\n")}`;
}

export function formatCiRuns(
  repoFull: string,
  runs: Awaited<ReturnType<typeof queryCiRuns>>
): string {
  if (runs.length === 0) return `🐙 *${repoFull}* mein koi recent workflow run nahi mila.`;
  const icon = (r: (typeof runs)[number]) =>
    r.status !== "completed"
      ? "⏳"
      : r.conclusion === "success"
        ? "✅"
        : r.conclusion === "failure"
          ? "❌"
          : "⚪";
  return `🐙 *Recent CI runs in ${repoFull}:*\n${runs
    .map((r) => `${icon(r)} ${r.workflow || "workflow"} on \`${r.branch || "?"}\``)
    .join("\n")}`;
}

export function noOpenPrsText(): string {
  return `No open PRs by you in *${getGitHubOrg()}* right now — all clear! ✅`;
}
