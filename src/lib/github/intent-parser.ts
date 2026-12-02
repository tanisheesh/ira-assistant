export const GITHUB_INTENTS = [
  "my_prs",
  "review_requests",
  "pr_detail",
  "repo_prs",
  "recent_commits",
  "ci_runs",
  "assigned_issues",
  "issue_detail",
] as const;

export type GitHubIntent = (typeof GITHUB_INTENTS)[number];

export interface GitHubRequest {
  intent: GitHubIntent;
  repo?: string | null;
  number?: number | null;
  /** Free-form question to answer from fetched data (writer path); absent for plain listings. */
  question?: string | null;
}

/** "#266", "266", "PR 266" → 266 (null for anything else). */
export function parseIssueNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isInteger(value) && value > 0 ? value : null;
  if (typeof value !== "string") return null;
  const m = value.match(/(\d{1,6})/);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
}

const URL_RX = /github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(pull|issues)\/(\d{1,6})/i;

export function parseGitHubUrl(text: string): GitHubRequest | null {
  const m = text.match(URL_RX);
  if (!m) return null;
  return {
    intent: m[2].toLowerCase() === "pull" ? "pr_detail" : "issue_detail",
    repo: m[1],
    number: Number(m[3]),
  };
}

const REPO = "([a-z0-9_.-]+(?:\\/[a-z0-9_.-]+)?)";
const NUM = "#?(\\d{1,6})";

/**
 * Deterministic GitHub commands — ANCHORED to the whole message so sentences that merely
 * mention PRs ("remind me at 6 to check my PRs", "add task: fix PR comments") never match
 * and go to the router instead.
 */
export function parseExactGitHubCommand(command: string): GitHubRequest | null {
  const cmd = command
    .trim()
    .toLowerCase()
    .replace(/^\//, "")
    .replace(/[?!.]+$/, "")
    .replace(/\s+/g, " ");
  if (!cmd) return null;

  const url = parseGitHubUrl(cmd);
  if (
    url &&
    cmd
      .replace(URL_RX, "")
      .replace(/https?:\/\/\S*/g, "")
      .trim()
      .split(" ").length <= 2
  ) {
    return url;
  }

  const rules: Array<[RegExp, (m: RegExpMatchArray) => GitHubRequest]> = [
    [
      /^(?:(?:tell me about|show me|show|list|check)\s+)?(?:my\s+)?(?:open\s+)?(?:prs?|pull ?requests?)(?:\s+(?:status|list))?$/,
      () => ({ intent: "my_prs" }),
    ],
    [/^check\s+(?:from\s+)?(?:my\s+)?github$/, () => ({ intent: "my_prs" })],
    [
      /^(?:prs?\s+(?:to|for|pending)\s+review|review\s+requests?|my\s+reviews?)$/,
      () => ({ intent: "review_requests" }),
    ],
    [
      /^(?:my\s+)?(?:assigned\s+)?issues(?:\s+assigned(?:\s+to\s+me)?)?$/,
      () => ({ intent: "assigned_issues" }),
    ],
    [
      new RegExp(`^(?:pr\\s+status|status\\s+of\\s+pr)\\s+${NUM}$`),
      (m) => ({ intent: "pr_detail", number: Number(m[1]) }),
    ],
    [
      new RegExp(
        `^(?:pr\\s+status|status\\s+of\\s+pr)\\s+${NUM}\\s+(?:in|of|mein|for)\\s+${REPO}$`
      ),
      (m) => ({ intent: "pr_detail", repo: m[2], number: Number(m[1]) }),
    ],
    [
      new RegExp(`^pr\\s+(?:status\\s+)?${REPO}\\s+${NUM}$`),
      (m) => ({ intent: "pr_detail", repo: m[1], number: Number(m[2]) }),
    ],
    [
      new RegExp(`^(?:open\\s+)?prs?\\s+(?:in|of|for)\\s+${REPO}$`),
      (m) => ({ intent: "repo_prs", repo: m[1] }),
    ],
    [
      new RegExp(`^(?:recent\\s+)?commits\\s+(?:in|of|for)\\s+${REPO}$`),
      (m) => ({ intent: "recent_commits", repo: m[1] }),
    ],
  ];
  for (const [rx, build] of rules) {
    const m = cmd.match(rx);
    if (m) return build(m);
  }
  return null;
}
