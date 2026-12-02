import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { iraRouterSchema } from "@/lib/brain/schemas";
import {
  checkAndAutoPostNewIntrobotPRs,
  parseExactGitHubCommand,
  parsePrReviewCommand,
  resetPrWatcherMemoryForTest,
  resolveRepo,
  runGitHubTool,
} from "@/lib/github";
import { summarizeCi, summarizeReviews } from "@/lib/github/checks";
import {
  describeGitHubError,
  GitHubError,
  resetGitHubClientCacheForTest,
} from "@/lib/github/client";
import { registerLocalWhatsAppSender } from "@/lib/scheduler";

type Route = [RegExp, unknown, number?];

function mockGitHub(routes: Route[]) {
  global.fetch = vi.fn().mockImplementation(async (url: string | URL) => {
    const target = String(url);
    for (const [rx, body, status] of routes) {
      if (rx.test(target)) {
        return new Response(JSON.stringify(body), {
          status: status ?? 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
}

const REPOS = [
  { name: "blitz", full_name: "introbotai/blitz" },
  { name: "cluster-admin", full_name: "introbotai/cluster-admin" },
  { name: "puchka", full_name: "introbotai/puchka" },
];

describe("GitHub intent parsing (anchored fast commands)", () => {
  it.each([
    ["my prs", { intent: "my_prs" }],
    ["Tell me about my open PRs", { intent: "my_prs" }],
    ["pr status blitz 266", { intent: "pr_detail", repo: "blitz", number: 266 }],
    ["pr status #266", { intent: "pr_detail", number: 266 }],
    ["status of pr 266 in blitz", { intent: "pr_detail", repo: "blitz", number: 266 }],
    ["prs in cluster-admin", { intent: "repo_prs", repo: "cluster-admin" }],
    ["prs to review", { intent: "review_requests" }],
  ])("parses %s", (cmd, expected) => {
    expect(parseExactGitHubCommand(cmd)).toEqual(expected);
  });

  it.each([
    "remind me at 6 to check my PRs",
    "add task: fix my PR comments",
    "kya CI pass hua #266 mein?",
    "kisne review kiya blitz ka PR",
  ])("leaves conversational / other-tool messages to the router: %s", (cmd) => {
    expect(parseExactGitHubCommand(cmd)).toBeNull();
  });

  it("parses PR URLs", () => {
    expect(parseExactGitHubCommand("https://github.com/introbotai/blitz/pull/266")).toEqual({
      intent: "pr_detail",
      repo: "introbotai/blitz",
      number: 266,
    });
  });
});

describe("router github schema never fails the whole decision", () => {
  it("accepts null repo and '#266' numbers, and degrades bad fields instead of rejecting", () => {
    const ok = iraRouterSchema.safeParse({
      action: "github_prs",
      github: { intent: "pr_detail", repo: null, number: "#266", question: "kya CI pass hua?" },
    });
    expect(ok.success).toBe(true);
    expect(ok.success && ok.data.github?.number).toBe(266);

    const degraded = iraRouterSchema.safeParse({
      action: "github_prs",
      github: { intent: "weird_intent", repo: 42, number: "abc" },
    });
    expect(degraded.success).toBe(true);
    expect(degraded.success && degraded.data.github?.intent).toBe("my_prs");
  });
});

describe("PR review command parsing", () => {
  it("removes tagged reviewer names fully so they never become the repo", () => {
    const parsed = parsePrReviewCommand("pr review cluster-admin 438 @Arjun Bhaiya", [
      { jid: "1@lid", bareId: "1", displayName: "Arjun Bhaiya" },
    ]);
    expect(parsed).toEqual({ prNumber: 438, repoQuery: "cluster-admin" });
  });

  it("does not take digits inside a repo name as the PR number", () => {
    expect(parsePrReviewCommand("pr review web3-app 12", [])).toEqual({
      prNumber: 12,
      repoQuery: "web3-app",
    });
  });
});

describe("CI and review summaries", () => {
  it("does not count cancelled runs as passed and merges commit statuses", () => {
    const ci = summarizeCi(
      [
        { name: "build", status: "completed", conclusion: "success" },
        { name: "e2e", status: "completed", conclusion: "cancelled" },
      ],
      { statuses: [{ context: "vercel", state: "failure" }] }
    );
    expect(ci.overall).toBe("failed");
    expect(ci.checks.find((c) => c.name === "e2e")?.state).toBe("neutral");
    expect(ci.checks.find((c) => c.name === "vercel")?.state).toBe("failed");
  });

  it("keeps an approval even when the reviewer later only comments", () => {
    const r = summarizeReviews(
      { number: 1, title: "t", state: "open", draft: false, html_url: "" },
      [
        { id: 1, state: "APPROVED", user: { login: "sam" } },
        { id: 2, state: "COMMENTED", user: { login: "sam" } },
        { id: 3, state: "COMMENTED", user: { login: "coderabbitai[bot]", type: "Bot" } },
      ]
    );
    expect(r.approvedBy).toEqual(["sam"]);
    expect(r.botReviews).toContain("coderabbitai[bot]");
  });
});

describe("GitHub tool", () => {
  const prev = { token: process.env.GITHUB_TOKEN, fetch: global.fetch };
  beforeEach(() => {
    process.env.GITHUB_TOKEN = "test-token";
    resetGitHubClientCacheForTest();
    resetPrWatcherMemoryForTest();
  });
  afterEach(() => {
    if (prev.token === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prev.token;
    global.fetch = prev.fetch;
    vi.restoreAllMocks();
  });

  it("fuzzy-resolves loose repo names and refuses repos outside the org", async () => {
    mockGitHub([[/\/orgs\/introbotai\/repos/, REPOS]]);
    expect((await resolveRepo("cluster admin")).repoFull).toBe("introbotai/cluster-admin");
    expect((await resolveRepo("clster-admin")).repoFull).toBe("introbotai/cluster-admin");
    expect((await resolveRepo("blitz repo")).repoFull).toBe("introbotai/blitz");
    expect((await resolveRepo("someone/else")).outOfScope).toBe("someone/else");
  });

  it("finds the repo for a bare PR number and returns grounded data for questions", async () => {
    mockGitHub([
      [/\/user$/, { login: "tanisheesh" }],
      [
        /\/search\/issues/,
        {
          total_count: 1,
          items: [
            {
              number: 266,
              title: "Live sync",
              repository_url: "https://api.github.com/repos/introbotai/blitz",
            },
          ],
        },
      ],
      [/\/pulls\/266\/reviews/, [{ id: 9, state: "APPROVED", user: { login: "sam" } }]],
      [/\/pulls\/266\/files/, [{ filename: "src/a.ts", additions: 3, deletions: 1 }]],
      [
        /\/check-runs/,
        { check_runs: [{ name: "build", status: "completed", conclusion: "success" }] },
      ],
      [/\/issues\/266\/comments/, []],
      [
        /\/pulls\/266$/,
        {
          number: 266,
          title: "Live sync",
          state: "open",
          draft: false,
          html_url: "https://github.com/introbotai/blitz/pull/266",
          head: { sha: "abc" },
        },
      ],
    ]);
    const res = await runGitHubTool({
      intent: "pr_detail",
      number: 266,
      question: "kya CI pass hua?",
    });
    expect(res.replyBody).toContain("introbotai/blitz#266");
    expect(res.replyBody).toContain("CI passed");
    expect(res.toolContextBlock).toContain("<untrusted_github_data>");
    expect(res.toolContextBlock).toContain("APPROVED");
  });

  it("explains auth / SSO / rate-limit failures instead of 'couldn't find'", async () => {
    mockGitHub([[/\/user$/, { message: "Bad credentials" }, 401]]);
    const res = await runGitHubTool({ intent: "my_prs" });
    expect(res.replyBody).toContain("token invalid");
    expect(describeGitHubError(new GitHubError("sso_required", "x", 403))).toContain("SSO");
    expect(describeGitHubError(new GitHubError("unauthorized", "x", 401))).toContain("token");
  });

  it("watcher never posts to an empty TECH_TEAM_CHAT_ID", async () => {
    const prevTech = process.env.TECH_TEAM_CHAT_ID;
    delete process.env.TECH_TEAM_CHAT_ID;
    const sent: string[] = [];
    registerLocalWhatsAppSender(async ({ chatId }) => {
      sent.push(chatId);
      return true;
    });
    const pr = {
      number: 5,
      title: "x",
      state: "open",
      draft: false,
      html_url: "u",
      head: { sha: "s" },
      requested_reviewers: [{ login: "sam", type: "User" }],
    };
    mockGitHub([
      [
        /\/search\/issues/,
        { items: [{ number: 5, repository_url: "https://api.github.com/repos/introbotai/blitz" }] },
      ],
      [/\/pulls\/5\/reviews/, []],
      [/\/check-runs/, { check_runs: [] }],
      [/\/pulls\/5$/, { ...pr, requested_reviewers: [] }],
    ]);
    await checkAndAutoPostNewIntrobotPRs("owner@s.whatsapp.net"); // seed
    mockGitHub([
      [
        /\/search\/issues/,
        { items: [{ number: 5, repository_url: "https://api.github.com/repos/introbotai/blitz" }] },
      ],
      [/\/pulls\/5\/reviews/, []],
      [/\/check-runs/, { check_runs: [] }],
      [/\/pulls\/5$/, pr],
    ]);
    const tick = await checkAndAutoPostNewIntrobotPRs("owner@s.whatsapp.net");
    expect(tick.postedReviews).toBe(0);
    expect(sent.filter((c) => c === "")).toHaveLength(0);
    if (prevTech !== undefined) process.env.TECH_TEAM_CHAT_ID = prevTech;
  });
});
