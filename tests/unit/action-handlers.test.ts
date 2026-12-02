import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrainToolContext, executeBrainToolAction } from "@/lib/brain/action-handlers";
import { IraRouterDecision } from "@/lib/brain/schemas";
import {
  clearMissedPings,
  getAssistantSettings,
  getFocusMode,
  setAssistantPaused,
  setFocusMode,
} from "@/lib/store";

function makeCtx(
  decision: IraRouterDecision,
  overrides: Partial<BrainToolContext> = {}
): BrainToolContext {
  return {
    decision,
    msg: {
      messageId: "msg_test_1",
      chatId: "120363999999999999@g.us",
      chatName: "College Friends",
      isGroup: true,
      senderJid: "919000000001@s.whatsapp.net",
      senderName: "Tanish",
      fromMe: true,
      text: "ira test",
      mentionedJids: [],
      timestamp: Date.now(),
    },
    resolvedChatName: "College Friends",
    isGroup: true,
    isSelfChat: false,
    ownerName: "Tanish",
    cleanHumanCommand: "test",
    mentions: [],
    mode: "display",
    groupParticipantJids: [],
    combinedMentionNames: {},
    timezone: "Asia/Kolkata",
    initialReply: "",
    ...overrides,
  };
}

describe("Ira Brain tool action handlers", () => {
  const prevRedis = process.env.UPSTASH_REDIS_REST_URL;
  const prevGh = process.env.GITHUB_TOKEN;
  const prevTechChat = process.env.TECH_TEAM_CHAT_ID;
  const prevFetch = global.fetch;

  beforeEach(async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    process.env.TECH_TEAM_CHAT_ID = "120363000000000001@g.us";
    await setAssistantPaused(false);
    await clearMissedPings();
    await setFocusMode({ active: false, reason: "", untilISO: null, autoReplyInDms: false });
  });

  afterEach(() => {
    if (prevRedis === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevRedis;
    if (prevTechChat === undefined) delete process.env.TECH_TEAM_CHAT_ID;
    else process.env.TECH_TEAM_CHAT_ID = prevTechChat;
    if (prevGh === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevGh;
    global.fetch = prevFetch;
    vi.restoreAllMocks();
  });

  it("blocks github_prs outside the team chat and Self-Chat without naming the private group", async () => {
    const blocked = await executeBrainToolAction(makeCtx({ action: "github_prs" }));
    expect(blocked?.replyBody).toContain("Self-Chat");
    expect(blocked?.replyBody).not.toContain("INT: Introbot Tech Team");

    process.env.GITHUB_TOKEN = "mock-token";
    global.fetch = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
    );

    const allowed = await executeBrainToolAction(
      makeCtx(
        { action: "github_prs", github: { intent: "repo_prs", repo: "puchka" } },
        {
          msg: {
            messageId: "msg_tech_1",
            chatId: "120363000000000001@g.us",
            chatName: "INT: Introbot Tech Team",
            isGroup: true,
            senderJid: "919000000001@s.whatsapp.net",
            senderName: "Tanish",
            fromMe: true,
            text: "ira check prs in puchka",
            mentionedJids: [],
            timestamp: Date.now(),
          },
          resolvedChatName: "INT: Introbot Tech Team",
        }
      )
    );
    expect(allowed?.replyBody).toContain("introbotai/puchka");
  });

  it("handles add_expense, list_expenses, and settle_expense end-to-end", async () => {
    const added = await executeBrainToolAction(
      makeCtx({
        action: "add_expense",
        expense: {
          amount: 450,
          description: "Dinner split",
          personName: "Aryan",
          direction: "they_owe_me",
        },
      })
    );
    expect(added?.replyBody).toContain("₹450");
    expect(added?.replyBody).toContain("Aryan");

    const listed = await executeBrainToolAction(makeCtx({ action: "list_expenses" }));
    expect(listed?.replyBody).toContain("Dinner split");

    const settled = await executeBrainToolAction(
      makeCtx({ action: "settle_expense", expenseQuery: "Aryan" })
    );
    expect(settled?.replyBody).toContain("Settled");
  });

  it("handles add_task and complete_task", async () => {
    const added = await executeBrainToolAction(
      makeCtx({
        action: "add_task",
        task: { title: "Ship Cloudflare badge fix", assigneeName: "Tanish" },
      })
    );
    expect(added?.replyBody).toContain("Ship Cloudflare badge fix");

    const completed = await executeBrainToolAction(
      makeCtx({ action: "complete_task", taskQuery: "Cloudflare badge" })
    );
    expect(completed?.replyBody).toContain("Marked done:");
  });

  it("handles focus_mode on/off and kill switch pause/resume", async () => {
    const on = await executeBrainToolAction(
      makeCtx({
        action: "focus_mode",
        focus: { active: true, durationMinutes: 45, reason: "standup", autoReplyInDms: false },
      })
    );
    expect(on?.replyBody).toContain("Focus Mode ON");
    expect((await getFocusMode(true)).active).toBe(true);

    const off = await executeBrainToolAction(
      makeCtx({ action: "focus_mode", focus: { active: false } })
    );
    expect(off?.replyBody).toContain("Focus Mode OFF");
    expect((await getFocusMode(true)).active).toBe(false);

    const paused = await executeBrainToolAction(makeCtx({ action: "pause_assistant" }));
    expect(paused?.replyBody).toContain("silent mode");
    expect((await getAssistantSettings(true)).paused).toBe(true);

    const resumed = await executeBrainToolAction(makeCtx({ action: "resume_assistant" }));
    expect(resumed?.replyBody).toContain("Back online");
    expect((await getAssistantSettings(true)).paused).toBe(false);
  });
});
