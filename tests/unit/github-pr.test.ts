import { describe, expect, it } from "vitest";
import {
  formatPrReviewRequestMessage,
  isGitHubAllowedInChat,
  resolveGitHubReviewersToWhatsApp,
} from "@/lib/github";
import { appendAssistantSignature } from "@/lib/mentions";

import { OWNER_JID, TECH_TEAM_JID, useGitHubPrTestEnv } from "../helpers/github-pr-env";

describe("Introbot Tech Team GitHub PR workflow", () => {
  useGitHubPrTestEnv();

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
});
