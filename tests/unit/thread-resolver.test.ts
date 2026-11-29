import { describe, expect, it } from "vitest";
import {
  classifyConversationMode,
  extractSpeakerTargetBurst,
  inspectDraftQuality,
} from "@/lib/brain/quality-guard";
import { buildIraSelfKnowledgeBlock, isAskingAboutIraSelf } from "@/lib/brain/self-knowledge";
import {
  buildNativeConversationTurns,
  resolveFocusedTopicThread,
} from "@/lib/brain/thread-resolver";
import { ChatHistoryEntry } from "@/lib/types";

describe("multi-topic thread resolver & Alex mid-conversation regressions", () => {
  const nowMs = Date.parse("2026-11-29T10:42:15.000Z");

  it("isolates Topic #2 quote chain cleanly when 4 parallel topics run simultaneously", () => {
    const fourTopicsChat: ChatHistoryEntry[] = [
      // Topic 1: Dinner
      {
        messageId: "m1",
        senderName: "Alex",
        senderJid: "alex@lid",
        text: "Are we still on for dinner at 8pm?",
        timestamp: "2026-11-29T10:35:00.000Z",
        fromMe: false,
      },
      // Topic 2: Tech stack (parent)
      {
        messageId: "m2",
        senderName: "Alex",
        senderJid: "alex@lid",
        text: "isme llm konsa use kiya hai aur guardrails kaise lagaye?",
        timestamp: "2026-11-29T10:36:00.000Z",
        fromMe: false,
      },
      // Topic 3: lecture videos exam
      {
        messageId: "m3",
        senderName: "Alex",
        senderJid: "alex@lid",
        text: "Finish the two lecture videos before Friday",
        timestamp: "2026-11-29T10:36:30.000Z",
        fromMe: false,
      },
      // Topic 2 follow-up quoting m2
      {
        messageId: "m4",
        senderName: "Alex",
        senderJid: "alex@lid",
        text: "yeh wala detail bhej de na",
        timestamp: "2026-11-29T10:37:00.000Z",
        fromMe: false,
        quotedMessageId: "m2",
        quotedSenderName: "Alex",
        quotedPreview: "isme llm konsa use kiya hai aur guardrails kaise lagaye?",
      },
      // Topic 4: ₹60 split
      {
        messageId: "m5",
        senderName: "Alex",
        senderJid: "alex@lid",
        text: "aur 60 rs wala split bhulna mat",
        timestamp: "2026-11-29T10:37:30.000Z",
        fromMe: false,
      },
    ];

    const resolved = resolveFocusedTopicThread({
      recentChat: fourTopicsChat,
      cleanHumanCommand: "",
      bareInvocation: true,
      quotedText: "yeh wala detail bhej de na",
      quotedSenderName: "Alex",
      quotedStanzaId: "m4",
      mentionNames: {},
      tz: "Asia/Kolkata",
      nowMs,
      assistantName: "Ira",
      ownerName: "Tanish",
      isGroup: false,
      isSelfChat: false,
      resolvedChatName: "Alex",
    });

    expect(resolved.kind).toBe("quoted_thread");
    expect(resolved.shouldAnchorToQuotedMessage).toBe(true);
    expect(resolved.targetBlock).toContain("FOCUSED QUOTED TOPIC THREAD");
    expect(resolved.targetBlock).toContain("llm konsa use kiya hai");
    expect(resolved.targetBlock).toContain("yeh wala detail bhej de na");
    // Unrelated parallel topics (#1 dinner at 8pm, #3 lecture videos, #4 60 rs) must NOT leak into the focused thread!
    expect(resolved.targetBlock).not.toContain("dinner at 8pm");
    expect(resolved.targetBlock).not.toContain("lecture videos");
    expect(resolved.targetBlock).not.toContain("60 rs");
  });

  it("handles Alex's `Ira ?? Send` by capturing open questions AND marking what Tanish already answered", () => {
    const alexChat: ChatHistoryEntry[] = [
      {
        messageId: "s1",
        senderName: "Alex",
        senderJid: "alex@lid",
        text: "isme llm konsa use kiya hai?",
        timestamp: "2026-11-29T10:34:40.000Z",
        fromMe: false,
      },
      {
        messageId: "s2",
        senderName: "Alex",
        senderJid: "alex@lid",
        text: "ira ko bol apne tech stack bheje mujhe",
        timestamp: "2026-11-29T10:35:22.000Z",
        fromMe: false,
      },
      {
        messageId: "s3",
        senderName: "Alex",
        senderJid: "alex@lid",
        text: "guardrails design kiye hai tune?",
        timestamp: "2026-11-29T10:35:41.000Z",
        fromMe: false,
      },
      {
        messageId: "s4",
        senderName: "Alex",
        senderJid: "alex@lid",
        text: "kab tak memory mein saved rahega?",
        timestamp: "2026-11-29T10:36:40.000Z",
        fromMe: false,
      },
      {
        messageId: "t1",
        senderName: "Tanish",
        senderJid: "owner",
        text: "Upstash use Kiya h aur redis cache, to forever h",
        timestamp: "2026-11-29T10:37:05.000Z",
        fromMe: true,
      },
      {
        messageId: "t2",
        senderName: "Tanish",
        senderJid: "owner",
        text: "Ira ?? Send",
        timestamp: "2026-11-29T10:37:21.000Z",
        fromMe: true,
      },
    ];

    const resolved = resolveFocusedTopicThread({
      recentChat: alexChat,
      cleanHumanCommand: "?? Send",
      bareInvocation: false,
      mentionNames: {},
      tz: "Asia/Kolkata",
      nowMs: Date.parse("2026-11-29T10:37:22.000Z"),
      assistantName: "Ira",
      ownerName: "Tanish",
      isGroup: false,
      isSelfChat: false,
      resolvedChatName: "Alex",
    });

    expect(resolved.kind).toBe("open_questions");
    expect(resolved.hasOpenQuestions).toBe(true);
    expect(resolved.targetBlock).toContain("isme llm konsa use kiya hai?");
    expect(resolved.targetBlock).toContain("guardrails design kiye hai tune?");
    expect(resolved.targetBlock).toContain("ALREADY ANSWERED BY TANISH");
    expect(resolved.targetBlock).toContain("Upstash use Kiya h");
    expect(isAskingAboutIraSelf(resolved.rawTargetText)).toBe(true);
    expect(buildIraSelfKnowledgeBlock("Ira", "Tanish")).toContain("Claude Haiku 4.5");
  });

  it("routes `tell how were you made exactly` to practical mode with self-knowledge", () => {
    const cmd = "tell how were you made exactly";
    expect(isAskingAboutIraSelf(cmd)).toBe(true);
    expect(
      classifyConversationMode({
        command: cmd,
        targetText: cmd,
        hasOpenQuestions: true,
      })
    ).toBe("practical");
  });

  it("prevents the 1-second race condition from dropping Alex's reply AND handles reaction-only bare `Ira` gracefully", () => {
    const raceHistory: ChatHistoryEntry[] = [
      {
        messageId: "t1",
        senderName: "Tanish",
        senderJid: "owner",
        text: "Ira is alex messing with me?",
        timestamp: "2026-11-29T10:41:48.000Z",
        fromMe: true,
      },
      {
        messageId: "s1",
        senderName: "Alex",
        senderJid: "alex@lid",
        text: "Badhiya hai bhai, ab tech stack bhi bata de",
        timestamp: "2026-11-29T10:41:49.000Z",
        fromMe: false,
      },
      {
        messageId: "i1",
        senderName: "Tanish (Ira)",
        senderJid: "owner",
        text: "Haha nahi, bas faltu sikha raha hai tujhe 😂",
        timestamp: "2026-11-29T10:41:51.000Z",
        triggerTimestamp: "2026-11-29T10:41:48.000Z",
        fromMe: true,
        isAssistantReply: true,
      },
      {
        messageId: "t2",
        senderName: "Tanish",
        senderJid: "owner",
        text: "Ira",
        timestamp: "2026-11-29T10:42:05.000Z",
        fromMe: true,
      },
    ];

    const burst = extractSpeakerTargetBurst(raceHistory, "Ira");
    expect(burst).toHaveLength(1);
    expect(burst[0].text).toContain("Badhiya hai bhai");

    // Reaction-only bare `Ira` (e.g. only 🤣🤣🤣 after Ira replied) -> no_new_target (never forces a scold!)
    const reactionOnly: ChatHistoryEntry[] = [
      {
        messageId: "i1",
        senderName: "Tanish (Ira)",
        senderJid: "owner",
        text: "Haha nahi, bas faltu sikha raha hai tujhe 😂",
        timestamp: "2026-11-29T10:41:51.000Z",
        triggerTimestamp: "2026-11-29T10:41:48.000Z",
        fromMe: true,
        isAssistantReply: true,
      },
      {
        messageId: "t2",
        senderName: "Tanish",
        senderJid: "owner",
        text: "🤣🤣🤣",
        timestamp: "2026-11-29T10:42:01.000Z",
        fromMe: true,
      },
      {
        messageId: "t3",
        senderName: "Tanish",
        senderJid: "owner",
        text: "Ira",
        timestamp: "2026-11-29T10:42:13.000Z",
        fromMe: true,
      },
    ];
    const resolved = resolveFocusedTopicThread({
      recentChat: reactionOnly,
      cleanHumanCommand: "",
      bareInvocation: true,
      mentionNames: {},
      tz: "Asia/Kolkata",
      nowMs,
      assistantName: "Ira",
      ownerName: "Tanish",
      isGroup: false,
      isSelfChat: false,
      resolvedChatName: "Alex",
    });
    expect(resolved.kind).toBe("no_new_target");
    expect(resolved.hasSubstantiveTarget).toBe(false);
  });

  it("preserves inline quoted-reply previews inside native conversation turns and flags shared-room permission slips", () => {
    const turns = buildNativeConversationTurns({
      recentChat: [
        {
          messageId: "m1",
          senderName: "Alex",
          senderJid: "alex@lid",
          text: "yeh hatt nhi sakta?",
          timestamp: "2026-11-29T10:33:02.000Z",
          fromMe: false,
          quotedMessageId: "i0",
          quotedSenderName: "Tanish",
          quotedPreview: "Reminder set for 4th Dec 2026 7:00 PM IST",
        },
      ],
      tz: "Asia/Kolkata",
      mentionNames: {},
      assistantName: "Ira",
      ownerName: "Tanish",
      maxMessages: 10,
      nowMs,
    });

    expect(turns[0].content).toContain(
      '[replying to Tanish: "Reminder set for 4th Dec 2026 7:00 PM IST"]'
    );

    const emptyRep = { recentReplies: [], usedOpeners: [], usedEmojis: [], overusedStems: [] };
    const dmPermissionSlip = inspectDraftQuality({
      draft: "Tech stack bhej du Alex ko? Tanish se pooch lu pehle?",
      mode: "practical",
      repetition: emptyRep,
      targetText: "ira ko bol apne tech stack bheje mujhe",
      chatName: "Alex",
      isGroup: false,
    });
    expect(dmPermissionSlip.ok).toBe(false);

    const paymentHallucination = inspectDraftQuality({
      draft: "Bhej du abhi? Ya wait kar, Alex ko pehle confirm karwa?",
      mode: "practical",
      repetition: emptyRep,
      targetText: "60 rs I need to send bruh",
      chatName: "Alex",
      isGroup: false,
    });
    expect(paymentHallucination.ok).toBe(false);
  });
});
