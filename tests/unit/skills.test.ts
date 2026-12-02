import { afterEach, describe, expect, it, vi } from "vitest";
import { tryHandleFastCommand } from "@/lib/brain/fast-commands";
import {
  buildAdminStatusMessage,
  buildHelpMessage,
  buildMorningBriefMessage,
  fetchGitHubPRStatus,
} from "@/lib/skills";

describe("Ira skills formatters", () => {
  const originalToken = process.env.GITHUB_TOKEN;
  const originalMap = process.env.GITHUB_REVIEWER_MAP_JSON;
  const originalFetch = global.fetch;

  afterEach(() => {
    if (originalMap === undefined) delete process.env.GITHUB_REVIEWER_MAP_JSON;
    else process.env.GITHUB_REVIEWER_MAP_JSON = originalMap;
    if (originalToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = originalToken;
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("renders admin help, status, and morning brief cleanly", async () => {
    const help = buildHelpMessage();
    expect(help).toContain("Quick Commands");

    const status = await buildAdminStatusMessage();
    expect(status).toContain("System Status");

    const brief = await buildMorningBriefMessage();
    expect(brief).toContain("Good morning");
  });

  it("gracefully handles missing GITHUB_TOKEN and formats mocked introbotai PR list", async () => {
    delete process.env.GITHUB_TOKEN;
    const missingMsg = await fetchGitHubPRStatus({});
    expect(missingMsg).toContain("GITHUB_TOKEN");

    process.env.GITHUB_TOKEN = "mock-token-for-unit-test";
    process.env.GITHUB_REVIEWER_MAP_JSON = JSON.stringify({
      reviewer1: { jid: "100000000000004@lid", displayName: "Arjun Bhaiya" },
    });
    global.fetch = vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify([
            {
              number: 267,
              title: "Fixed both mode partial imports",
              user: { login: "tanisheesh" },
              draft: false,
              requested_reviewers: [{ login: "reviewer1", type: "User" }],
            },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
    );

    const formatted = await fetchGitHubPRStatus({ repoQuery: "blitz" });
    expect(formatted).toContain("introbotai/blitz");
    expect(formatted).toContain("#267");
    expect(formatted).toContain("Arjun Bhaiya");
  });

  it("routes natural open PR and GitHub queries directly through deterministic fast-path", async () => {
    process.env.GITHUB_TOKEN = "mock-token-for-fast-path";
    global.fetch = vi.fn().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            items: [
              {
                number: 438,
                title: "Fix dashboard live sync",
                repository_url: "https://api.github.com/repos/introbotai/cluster-admin",
                user: { login: "tanisheesh" },
                draft: false,
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
    );

    const prevRedis = process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_URL;
    try {
      for (const query of ["Tell me about my open PRs", "Check from my GitHub"]) {
        const res = await tryHandleFastCommand({
          msg: {
            messageId: "m_gh_1",
            chatId: "web_console@local",
            chatName: "Private Command",
            isGroup: false,
            senderJid: "owner@s.whatsapp.net",
            senderName: "Tanish",
            fromMe: true,
            text: `Ira ${query}`,
            timestamp: Date.now(),
            mentionedJids: [],
          },
          startTime: Date.now(),
          assistantName: "Ira",
          ownerName: "Tanish",
          mode: "display",
          isGroup: false,
          isSelfChat: true,
          resolvedChatName: "Private Command",
          cleanHumanCommand: query,
          mentions: [],
          persona: {
            voiceDna: "Crisp",
            defaultTone: "casual",
            styleSamples: [],
            samplesSinceAnalysis: 0,
            lastAnalyzedAt: null,
            customRules: [],
          },
          chatMeta: null,
          groupVibe: "personal_dm",
        });
        expect(res?.triggered).toBe(true);
        expect(res?.actionTaken).toBe("github_prs");
        expect(res?.replyText).toContain("#438");
        expect(res?.replyText).toContain("Fix dashboard live sync");
      }
    } finally {
      if (prevRedis !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevRedis;
    }
  });
});
