import { describe, expect, it, vi } from "vitest";
import { checkAndAutoPostNewIntrobotPRs } from "@/lib/github";
import { registerLocalWhatsAppSender } from "@/lib/scheduler";

import { OWNER_JID, TECH_TEAM_JID, useGitHubPrTestEnv } from "../helpers/github-pr-env";

describe("Introbot GitHub PR watcher lifecycle", () => {
  useGitHubPrTestEnv();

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
