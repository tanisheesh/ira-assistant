import { describe, expect, it } from "vitest";
import { loadMemoryAndDossierContext } from "@/lib/brain/context-loader";
import { buildNativeConversationTurns, formatRelativeTimeTag } from "@/lib/ira-brain";
import { buildPersonaPromptSection, resolveOrInferRelationshipHint } from "@/lib/persona";
import { ChatHistoryEntry, PersonaProfile } from "@/lib/types";

const BASE_PERSONA: PersonaProfile = {
  voiceDna: "Crisp urban Indian English with light Hinglish.",
  defaultTone: "casual",
  styleSamples: [],
  samplesSinceAnalysis: 0,
  lastAnalyzedAt: null,
  customRules: [],
};

describe("Ira brain time-context & anti-hallucination grounding", () => {
  it("formats same-day vs cross-day timestamps with accurate elapsed gap tags", () => {
    // 29 Nov 2026 01:03 AM IST = 28 Nov 2026 19:33:00 UTC
    const nowMs = Date.parse("2026-11-28T19:33:00.000Z");

    // 28 Nov 2026 07:20 PM IST = 28 Nov 2026 13:50:00 UTC (5h 43m earlier, previous calendar day in IST)
    const tagOld = formatRelativeTimeTag("2026-11-28T13:50:00.000Z", nowMs, "Asia/Kolkata");
    expect(tagOld).toContain("28 Nov");
    expect(tagOld).toContain("7:20 pm");
    expect(tagOld).toContain("5h 43m ago");

    // 29 Nov 2026 01:02 AM IST = 1 min ago (same calendar day -> no date or stale ago suffix)
    const tagFresh = formatRelativeTimeTag("2026-11-28T19:32:00.000Z", nowMs, "Asia/Kolkata");
    expect(tagFresh).toBe("1:02 am");
  });

  it("injects timestamps on user history turns while keeping assistant turns clean", () => {
    const nowMs = Date.parse("2026-11-28T19:33:00.000Z");
    const history: ChatHistoryEntry[] = [
      {
        senderName: "Younger Brother",
        senderJid: "100000000000002@lid",
        text: "Don't worry, I'll make iced coffee tonight",
        timestamp: "2026-11-28T13:50:00.000Z",
        fromMe: false,
      },
      {
        senderName: "Tanish (Ira)",
        senderJid: "owner",
        text: "Noted chhote, yaad rakhungi.",
        timestamp: "2026-11-28T13:51:00.000Z",
        fromMe: true,
        isAssistantReply: true,
      },
      {
        senderName: "Tanish",
        senderJid: "owner",
        text: "Ok",
        timestamp: "2026-11-28T14:49:00.000Z",
        fromMe: true,
      },
    ];

    const turns = buildNativeConversationTurns({
      recentChat: history,
      tz: "Asia/Kolkata",
      mentionNames: {},
      assistantName: "Ira",
      ownerName: "Tanish",
      maxMessages: 10,
      nowMs,
    });

    expect(turns).toHaveLength(3);
    expect(turns[0].role).toBe("user");
    expect(turns[0].content).toContain("[28 Nov, 7:20 pm · 5h 43m ago] Younger Brother:");
    expect(turns[1].role).toBe("assistant");
    expect(turns[1].content).toBe("Noted chhote, yaad rakhungi.");
    expect(turns[2].role).toBe("user");
    expect(turns[2].content).toContain("4h 44m ago");
  });

  it("includes strict factual grounding & hard loyalty rules in banter persona", () => {
    const prompt = buildPersonaPromptSection(BASE_PERSONA, null, "personal_dm", "banter");
    expect(prompt).toContain("STRICT FACTUAL GROUNDING");
    expect(prompt).toContain("HARD LOYALTY & SPEAKER CLARITY");
  });

  it("does not mislabel female friends as male junior on a single casual word", async () => {
    const prevRedis = process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_URL;
    try {
      const hint = await resolveOrInferRelationshipHint({
        chatId: "100000000000003@lid",
        chatName: "Riya",
        isGroup: false,
        recentChat: [
          {
            senderName: "Riya",
            senderJid: "100000000000003@lid",
            text: "aapki marzi haha",
            timestamp: new Date().toISOString(),
            fromMe: false,
          },
        ],
      });
      expect(hint).not.toContain("Address him");
      expect(hint).not.toContain("junior register");
    } finally {
      if (prevRedis !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevRedis;
    }
  });

  it("injects LIVE WHATSAPP PULSE block for private self-chat / web console queries", async () => {
    const prevRedis = process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_URL;
    try {
      const ctx = await loadMemoryAndDossierContext({
        chatId: "web_console@local",
        query: "how is everything going?",
        mentionedNames: [],
        recentChat: [],
        isSelfChat: true,
        tz: "Asia/Kolkata",
        nowMs: Date.parse("2026-11-29T15:00:00.000Z"),
        liveCounts: { pendingReminders: 2, openTasks: 1, openExpenses: 0 },
      });
      expect(ctx.livePulseBlock).toContain("LIVE WHATSAPP PULSE RIGHT NOW");
      expect(ctx.livePulseBlock).toContain(
        "2 pending reminder(s) · 1 open task(s) · 0 open split(s)"
      );
    } finally {
      if (prevRedis !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevRedis;
    }
  });
});
