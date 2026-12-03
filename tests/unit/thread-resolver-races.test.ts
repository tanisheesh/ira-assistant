import { describe, expect, it } from "vitest";
import { extractSpeakerTargetBurst, inspectDraftQuality } from "@/lib/brain/quality-guard";
import {
  buildNativeConversationTurns,
  resolveFocusedTopicThread,
} from "@/lib/brain/thread-resolver";
import { ChatHistoryEntry } from "@/lib/types";

describe("thread resolver: reply races, reactions and quoted previews", () => {
  const nowMs = Date.parse("2026-11-29T10:42:15.000Z");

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
