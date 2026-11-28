import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildAdminStatusMessage,
  buildHelpMessage,
  buildMorningBriefMessage,
  fetchGitHubPRStatus,
} from "@/lib/skills";

describe("Ira skills formatters", () => {
  const originalToken = process.env.GITHUB_TOKEN;
  const originalFetch = global.fetch;

  afterEach(() => {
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

  it("gracefully handles missing GITHUB_TOKEN and formats mocked PR list", async () => {
    delete process.env.GITHUB_TOKEN;
    const missingMsg = await fetchGitHubPRStatus({});
    expect(missingMsg).toContain("GITHUB_TOKEN");

    process.env.GITHUB_TOKEN = "mock-token-for-unit-test";
    global.fetch = vi.fn().mockImplementation(async (url: string | URL) => {
      const target = String(url);
      if (target.includes("/user/repos")) {
        return new Response(JSON.stringify([{ full_name: "introbot/blitz", name: "blitz" }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify([
          {
            number: 266,
            title: "Batch thermal badge PDFs",
            user: { login: "tanisheesh" },
            draft: false,
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const formatted = await fetchGitHubPRStatus({ repoQuery: "blitz" });
    expect(formatted).toContain("#266");
    expect(formatted).toContain("Batch thermal badge PDFs");
  });
});
