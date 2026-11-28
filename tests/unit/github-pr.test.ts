import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkAndAutoPostNewIntrobotPRs,
  formatPrReviewRequestMessage,
  isGitHubAllowedInChat,
  resetPrWatcherMemoryForTest,
  resolveGitHubReviewersToWhatsApp,
} from "@/lib/github-pr";
import { appendAssistantSignature } from "@/lib/mentions";
import { registerLocalWhatsAppSender } from "@/lib/scheduler";

const OWNER_JID = "919000000001@s.whatsapp.net";
const TECH_TEAM_JID = "120363000000000001@g.us";

describe("Introbot Tech Team GitHub PR workflow", () => {
  const prevToken = process.env.GITHUB_TOKEN;
  const prevTechChat = process.env.TECH_TEAM_CHAT_ID;
  const prevReviewerMap = process.env.GITHUB_REVIEWER_MAP_JSON;
  const prevRedis = process.env.UPSTASH_REDIS_REST_URL;
  const prevFetch = global.fetch;

  beforeEach(() => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    process.env.TECH_TEAM_CHAT_ID = TECH_TEAM_JID;
    process.env.GITHUB_REVIEWER_MAP_JSON = JSON.stringify({
      reviewer1: { jid: "100000000000004@lid", displayName: "Arjun Bhaiya" },
      reviewer2: { jid: "100000000000005@lid", displayName: "Sam" },
    });
    resetPrWatcherMemoryForTest();
  });

  afterEach(() => {
    if (prevTechChat === undefined) delete process.env.TECH_TEAM_CHAT_ID;
    else process.env.TECH_TEAM_CHAT_ID = prevTechChat;
    if (prevReviewerMap === undefined) delete process.env.GITHUB_REVIEWER_MAP_JSON;
    else process.env.GITHUB_REVIEWER_MAP_JSON = prevReviewerMap;
    if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevToken;
    if (prevRedis === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevRedis;
    global.fetch = prevFetch;
    vi.restoreAllMocks();
  });

  it("strictly scopes GitHub PR commands to INT: Introbot Tech Team and Self-Chat", () => {
    expect(isGitHubAllowedInChat(TECH_TEAM_JID, false)).toBe(true);
    expect(isGitHubAllowedInChat(OWNER_JID, true)).toBe(true);
    expect(isGitHubAllowedInChat("120363999999999999@g.us", false)).toBe(false);
    expect(isGitHubAllowedInChat("919999988888@s.whatsapp.net", false)).toBe(false);
  });

  it("maps GitHub org logins to exact Tech Team LID JIDs and filters bot reviewers", async () => {
    const reviewers = await resolveGitHubReviewersToWhatsApp([
      { login: "reviewer1", type: "User" },
      { login: "reviewer2", type: "User" },
      { login: "coderabbitai[bot]", type: "Bot" },
    ]);

    expect(reviewers).toHaveLength(2);
    expect(reviewers[0]).toMatchObject({
      jid: "100000000000004@lid",
      bareId: "100000000000004",
      displayName: "Arjun Bhaiya",
    });
    expect(reviewers[1]).toMatchObject({
      jid: "100000000000005@lid",
      bareId: "100000000000005",
      displayName: "Sam",
    });
  });

  it("formats exact Introbot REQUEST FOR PR REVIEW template with clickable mentions and signature", () => {
    const formatted = formatPrReviewRequestMessage({
      repoName: "cluster-admin",
      title: "Fixed document titles on survey aggregates, results, and create pages",
      htmlUrl: "https://github.com/introbotai/cluster-admin/pull/438",
      reviewers: [
        {
          jid: "100000000000004@lid",
          bareId: "100000000000004",
          displayName: "Arjun Bhaiya",
        },
      ],
      mode: "whatsapp-socket",
    });

    const signed = appendAssistantSignature(formatted.text, "Ira", "Tanish");
    expect(formatted.mentionedJids).toEqual(["100000000000004@lid"]);
    expect(signed).toBe(
      [
        "*REQUEST FOR PR REVIEW*",
        "*cluster-admin*",
        "Fixed document titles on survey aggregates, results, and create pages",
        "https://github.com/introbotai/cluster-admin/pull/438",
        "@100000000000004",
        "> Message from Ira, Tanish's Assistant",
      ].join("\n\n")
    );
    expect(formatted.displayText).toContain("@Arjun Bhaiya");
  });

  it("handles seeding, old Draft->Ready, reviewer assign, reviewer swap, re-request, and Self-Chat review/CI alerts", async () => {
    process.env.GITHUB_TOKEN = "mock-github-token";
    const sentMessages: Array<{ chatId: string; text: string; mentions?: string[] }> = [];
    registerLocalWhatsAppSender(async (payload) => {
      sentMessages.push(payload);
      return true;
    });

    let fakeNow = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

    // Dynamic mock GitHub state
    const searchItems: Array<{ number: number; repository_url: string }> = [
      { number: 267, repository_url: "https://api.github.com/repos/introbotai/blitz" },
    ];
    const prByKey: Record<
      string,
      {
        number: number;
        title: string;
        state: string;
        draft: boolean;
        html_url: string;
        created_at: string;
        head: { sha: string };
        requested_reviewers: Array<{ login: string; type: string }>;
        reviews: Array<{
          id: number;
          state: string;
          body?: string;
          submitted_at: string;
          user: { login: string; type: string };
        }>;
        check_runs: Array<{ name: string; status: string; conclusion: string | null }>;
      }
    > = {
      "introbotai/blitz#267": {
        number: 267,
        title: "Existing open PR",
        state: "open",
        draft: false,
        html_url: "https://github.com/introbotai/blitz/pull/267",
        created_at: new Date(fakeNow - 48 * 3600_000).toISOString(),
        head: { sha: "sha-existing-1" },
        requested_reviewers: [{ login: "reviewer1", type: "User" }],
        reviews: [
          {
            id: 100,
            state: "CHANGES_REQUESTED",
            body: "Old review before seed",
            submitted_at: new Date(fakeNow - 10 * 3600_000).toISOString(),
            user: { login: "reviewer1", type: "User" },
          },
        ],
        check_runs: [{ name: "lint", status: "completed", conclusion: "failure" }],
      },
    };

    global.fetch = vi.fn().mockImplementation(async (url: string | URL) => {
      const target = String(url);
      if (target.includes("/search/issues")) {
        return new Response(JSON.stringify({ items: searchItems }), { status: 200 });
      }
      const reviewsMatch = target.match(/\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/reviews/);
      if (reviewsMatch) {
        const pr = prByKey[`${reviewsMatch[1]}#${reviewsMatch[2]}`];
        return new Response(JSON.stringify(pr?.reviews || []), { status: 200 });
      }
      const checksMatch = target.match(/\/repos\/([^/]+\/[^/]+)\/commits\/([^/]+)\/check-runs/);
      if (checksMatch) {
        const pr = Object.values(prByKey).find((p) => p.head.sha === checksMatch[2]);
        return new Response(JSON.stringify({ check_runs: pr?.check_runs || [] }), { status: 200 });
      }
      const prMatch = target.match(/\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/);
      if (prMatch) {
        const pr = prByKey[`${prMatch[1]}#${prMatch[2]}`];
        return new Response(JSON.stringify(pr || null), { status: pr ? 200 : 404 });
      }
      return new Response("{}", { status: 404 });
    });

    // 1. First boot seeds existing blitz#267 (with existing reviewer, review & CI failure) -> ZERO messages!
    expect(await checkAndAutoPostNewIntrobotPRs(OWNER_JID)).toEqual({
      postedReviews: 0,
      alertsSent: 0,
    });
    expect(sentMessages).toHaveLength(0);

    // 2. Old Draft PR (created 5 days ago!) flipped to Ready with Arjun assigned -> posts immediately!
    searchItems.push({
      number: 2,
      repository_url: "https://api.github.com/repos/introbotai/puchka",
    });
    prByKey["introbotai/puchka#2"] = {
      number: 2,
      title: "Added direct Cloudflare R2 badge delivery",
      state: "open",
      draft: false,
      html_url: "https://github.com/introbotai/puchka/pull/2",
      created_at: new Date(fakeNow - 5 * 24 * 3600_000).toISOString(),
      head: { sha: "sha-puchka-1" },
      requested_reviewers: [{ login: "reviewer1", type: "User" }],
      reviews: [],
      check_runs: [{ name: "ci", status: "completed", conclusion: "success" }],
    };

    fakeNow += 120_000;
    expect(await checkAndAutoPostNewIntrobotPRs(OWNER_JID)).toEqual({
      postedReviews: 1,
      alertsSent: 0,
    });
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toMatchObject({
      chatId: TECH_TEAM_JID,
      mentions: ["100000000000004@lid"],
    });
    expect(sentMessages[0].text).toContain("*puchka*");
    expect(sentMessages[0].text).toContain("@100000000000004");

    // 3. Same state on next tick -> 0 duplicates!
    fakeNow += 120_000;
    expect(await checkAndAutoPostNewIntrobotPRs(OWNER_JID)).toEqual({
      postedReviews: 0,
      alertsSent: 0,
    });

    // 4. Reviewer CHANGED on puchka#2 from Arjun -> Sam -> immediately posts tagging Sam!
    prByKey["introbotai/puchka#2"].requested_reviewers = [{ login: "reviewer2", type: "User" }];
    fakeNow += 120_000;
    expect(await checkAndAutoPostNewIntrobotPRs(OWNER_JID)).toEqual({
      postedReviews: 1,
      alertsSent: 0,
    });
    expect(sentMessages).toHaveLength(2);
    expect(sentMessages[1]).toMatchObject({
      chatId: TECH_TEAM_JID,
      mentions: ["100000000000005@lid"],
    });
    expect(sentMessages[1].text).toContain("@100000000000005");

    // 5. Sam submits CHANGES_REQUESTED (GitHub removes him from requested_reviewers) + CI fails!
    //    -> Private Self-Chat alerts ONLY (never Tech Team group!)
    prByKey["introbotai/puchka#2"].requested_reviewers = [];
    prByKey["introbotai/puchka#2"].reviews.push({
      id: 201,
      state: "CHANGES_REQUESTED",
      body: "Please handle R2 timeout fallback",
      submitted_at: new Date(fakeNow).toISOString(),
      user: { login: "reviewer2", type: "User" },
    });
    prByKey["introbotai/puchka#2"].check_runs = [
      { name: "vitest", status: "completed", conclusion: "failure" },
    ];
    fakeNow += 120_000;
    expect(await checkAndAutoPostNewIntrobotPRs(OWNER_JID)).toEqual({
      postedReviews: 0,
      alertsSent: 2,
    });
    expect(sentMessages[2].chatId).toBe(OWNER_JID);
    expect(sentMessages[2].text).toContain("Sam");
    expect(sentMessages[2].text).toContain("requested changes");
    expect(sentMessages[2].text).toContain("Please handle R2 timeout fallback");
    expect(sentMessages[3].chatId).toBe(OWNER_JID);
    expect(sentMessages[3].text).toContain("CI failed");
    expect(sentMessages[3].text).toContain("vitest");

    // 6. Tanish fixes code, pushes new commit, and RE-REQUESTS review from Sam -> re-posts to Tech Team!
    prByKey["introbotai/puchka#2"].head.sha = "sha-puchka-2";
    prByKey["introbotai/puchka#2"].check_runs = [
      { name: "vitest", status: "completed", conclusion: "success" },
    ];
    prByKey["introbotai/puchka#2"].requested_reviewers = [{ login: "reviewer2", type: "User" }];
    fakeNow += 120_000;
    expect(await checkAndAutoPostNewIntrobotPRs(OWNER_JID)).toEqual({
      postedReviews: 1,
      alertsSent: 0,
    });
    expect(sentMessages[4]).toMatchObject({
      chatId: TECH_TEAM_JID,
      mentions: ["100000000000005@lid"],
    });

    // 7. Sam APPROVES -> private Self-Chat approval ping, zero duplicates on repeat tick!
    prByKey["introbotai/puchka#2"].requested_reviewers = [];
    prByKey["introbotai/puchka#2"].reviews.push({
      id: 202,
      state: "APPROVED",
      submitted_at: new Date(fakeNow).toISOString(),
      user: { login: "reviewer2", type: "User" },
    });
    fakeNow += 120_000;
    expect(await checkAndAutoPostNewIntrobotPRs(OWNER_JID)).toEqual({
      postedReviews: 0,
      alertsSent: 1,
    });
    expect(sentMessages[5].chatId).toBe(OWNER_JID);
    expect(sentMessages[5].text).toContain("approved");
    expect(sentMessages[5].text).toContain("puchka#2");

    fakeNow += 120_000;
    expect(await checkAndAutoPostNewIntrobotPRs(OWNER_JID)).toEqual({
      postedReviews: 0,
      alertsSent: 0,
    });
  });
});
