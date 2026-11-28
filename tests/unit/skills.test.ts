import { afterEach, describe, expect, it, vi } from "vitest";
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
    global.fetch = vi.fn().mockResolvedValue(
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
});
