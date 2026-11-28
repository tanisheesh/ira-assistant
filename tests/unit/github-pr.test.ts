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
    expect(isGitHubAllowedInChat("120363000000000001@g.us", false)).toBe(true);
    expect(isGitHubAllowedInChat("919000000001@s.whatsapp.net", true)).toBe(true);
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

  it("seeds existing PRs on first boot without spamming, then auto-posts new PR once reviewer is assigned", async () => {
    process.env.GITHUB_TOKEN = "mock-github-token";
    const sentMessages: Array<{ chatId: string; text: string; mentions?: string[] }> = [];
    registerLocalWhatsAppSender(async (payload) => {
      sentMessages.push(payload);
      return true;
    });

    let phase: "seed" | "no_reviewer" | "reviewer_assigned" = "seed";

    global.fetch = vi.fn().mockImplementation(async (url: string | URL) => {
      const target = String(url);
      if (target.includes("/search/issues")) {
        const items =
          phase === "seed"
            ? [
                {
                  number: 267,
                  repository_url: "https://api.github.com/repos/introbotai/blitz",
                  created_at: new Date().toISOString(),
                },
              ]
            : [
                {
                  number: 267,
                  repository_url: "https://api.github.com/repos/introbotai/blitz",
                  created_at: new Date().toISOString(),
                },
                {
                  number: 2,
                  repository_url: "https://api.github.com/repos/introbotai/puchka",
                  created_at: new Date().toISOString(),
                },
              ];
        return new Response(JSON.stringify({ items }), { status: 200 });
      }

      return new Response(
        JSON.stringify({
          number: 2,
          title: "Added direct Cloudflare R2 badge delivery",
          state: "open",
          draft: false,
          html_url: "https://github.com/introbotai/puchka/pull/2",
          requested_reviewers:
            phase === "reviewer_assigned" ? [{ login: "reviewer2", type: "User" }] : [],
        }),
        { status: 200 }
      );
    });

    // 1. First boot seeds existing blitz#267 -> 0 messages sent!
    expect(await checkAndAutoPostNewIntrobotPRs()).toBe(0);
    expect(sentMessages).toHaveLength(0);

    // 2. New puchka#2 opened without reviewer yet -> waits cleanly (0 sent!)
    phase = "no_reviewer";
    expect(await checkAndAutoPostNewIntrobotPRs()).toBe(0);
    expect(sentMessages).toHaveLength(0);

    // 3. Tanish assigns Sam as reviewer -> auto-posts to INT: Introbot Tech Team with clickable mention!
    phase = "reviewer_assigned";
    expect(await checkAndAutoPostNewIntrobotPRs()).toBe(1);
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].chatId).toBe("120363000000000001@g.us");
    expect(sentMessages[0].mentions).toEqual(["100000000000005@lid"]);
    expect(sentMessages[0].text).toContain("*REQUEST FOR PR REVIEW*");
    expect(sentMessages[0].text).toContain("*puchka*");
    expect(sentMessages[0].text).toContain("https://github.com/introbotai/puchka/pull/2");
    expect(sentMessages[0].text).toContain("@100000000000005");
    expect(sentMessages[0].text).toContain("> Message from Ira, Tanish's Assistant");

    // 4. Subsequent poll never double-posts puchka#2!
    expect(await checkAndAutoPostNewIntrobotPRs()).toBe(0);
    expect(sentMessages).toHaveLength(1);
  });
});
