import { describe, expect, it } from "vitest";
import { isFollowUpCommand, isReplyNudge } from "@/lib/brain/thread/nudge";
import { collectFocusChain, findQuotedAnchor } from "@/lib/brain/thread/quote-chain";
import { scoreTopicMatch } from "@/lib/brain/thread/topic-match";
import { resolveFocusedTopicThread } from "@/lib/brain/thread-resolver";
import { buildWriterMessages } from "@/lib/brain/writer-prompt";
import { ResolveThreadParams } from "@/lib/brain/thread/thread-types";
import { ChatHistoryEntry } from "@/lib/types";

const base = Date.parse("2026-11-29T10:00:00.000Z");
const at = (min: number) => new Date(base + min * 60_000).toISOString();

function friend(id: string, min: number, text: string, extra: Partial<ChatHistoryEntry> = {}) {
  return {
    messageId: id,
    senderName: "Rahul",
    senderJid: "rahul@s.whatsapp.net",
    text,
    timestamp: at(min),
    fromMe: false,
    ...extra,
  } as ChatHistoryEntry;
}
function owner(id: string, min: number, text: string, extra: Partial<ChatHistoryEntry> = {}) {
  return {
    ...friend(id, min, text, extra),
    senderName: "Tanish",
    senderJid: "owner",
    fromMe: true,
  };
}
function ira(id: string, min: number, text: string, extra: Partial<ChatHistoryEntry> = {}) {
  return {
    ...owner(id, min, text, extra),
    senderName: "Tanish (Ira)",
    isAssistantReply: true,
  };
}

/** Four interleaved topics: Goa trip, exam, ₹ split, PR deploy. */
const fourTopics: ChatHistoryEntry[] = [
  friend("g1", 0, "Goa trip ke liye hotel book kiya kya?"),
  friend("e1", 1, "kal ka exam syllabus bhej de"),
  friend("s1", 2, "aur 300 rs wala split clear kar"),
  friend("d1", 3, "deploy pipeline fail ho gaya bhai"),
  friend("g2", 4, "Goa mein Baga beach ke paas lena", { quotedMessageId: "g1" }),
  friend("e2", 5, "chapter 4 bhi aayega kya exam mein?"),
  friend("d2", 6, "staging logs dekh ek baar"),
];

function params(overrides: Partial<ResolveThreadParams>): ResolveThreadParams {
  return {
    recentChat: fourTopics,
    cleanHumanCommand: "",
    bareInvocation: false,
    mentionNames: {},
    tz: "Asia/Kolkata",
    nowMs: base + 7 * 60_000,
    assistantName: "Ira",
    ownerName: "Tanish",
    isGroup: false,
    isSelfChat: false,
    resolvedChatName: "Rahul",
    ...overrides,
  };
}

describe("reply nudges and follow-ups (Hinglish)", () => {
  it.each(["isko bata", "reply to this", "jawab de", "bata de na", "?? send", "usko reply kar de"])(
    "treats %s as a pure reply nudge",
    (cmd) => expect(isReplyNudge(cmd)).toBe(true)
  );
  it.each(["goa wala bata", "remind me at 6", "hotel ka kya hua"])(
    "does not treat %s as a nudge",
    (cmd) => expect(isReplyNudge(cmd)).toBe(false)
  );
  it("detects follow-ups to Ira's own answer", () => {
    expect(isFollowUpCommand("aur detail me samjha")).toBe(true);
    expect(isFollowUpCommand("explain kar")).toBe(true);
    expect(isFollowUpCommand("goa hotel book kar")).toBe(false);
  });
});

describe("quote anchoring and focus chains", () => {
  it("never latches onto a different topic for short common quoted texts", () => {
    const chat = [friend("a", 0, "haan bhai"), owner("b", 1, "haan bhai")];
    const res = findQuotedAnchor(chat, {
      quotedText: "haan bhai",
      quotedSenderName: "Rahul",
      ownerName: "Tanish",
      mentionNames: {},
    });
    expect(res.anchor?.messageId).toBe("a");
  });

  it("strips Ira's signature footer when matching a quoted Ira reply", () => {
    const chat = [ira("r1", 0, "Hotel Baga mein book hai")];
    const res = findQuotedAnchor(chat, {
      quotedText: "Hotel Baga mein book hai\n\n> Message from Ira, Tanish's Assistant",
      ownerName: "Tanish",
      mentionNames: {},
    });
    expect(res.anchor?.messageId).toBe("r1");
  });

  it("links Ira answers into the thread via triggerMessageId and keeps the root", () => {
    const chat = [
      friend("q", 0, "Goa kab chalna hai?"),
      owner("t", 1, "ira isko bata", { quotedMessageId: "q" }),
      ira("t:reply", 2, "Friday night chalte hain", {
        triggerMessageId: "t",
        quotedMessageId: "q",
      }),
      friend("x", 3, "unrelated exam talk"),
    ];
    const chain = collectFocusChain(chat, chat[2], { assistantName: "Ira" });
    expect(chain.map((m) => m.messageId)).toEqual(["q", "t", "t:reply"]);
  });
});

describe("resolveFocusedTopicThread in a 4-topic chat", () => {
  it("swipe-quote of an OLD topic isolates only that topic", () => {
    const res = resolveFocusedTopicThread(
      params({
        quotedStanzaId: "g2",
        quotedText: "Goa mein Baga beach ke paas lena",
        bareInvocation: true,
      })
    );
    expect(res.kind).toBe("quoted_thread");
    expect(res.anchorMessageId).toBe("g2");
    expect(res.focusEntries.map((m) => m.messageId)).toEqual(["g1", "g2"]);
    expect(res.targetBlock).not.toMatch(/exam|split|deploy/);
    expect(res.directive).toContain("ONLY");
  });

  it("caption-less quoted media (sticker) still resolves its anchor by stanza id", () => {
    const chat = [...fourTopics, friend("st", 7, "[sent a sticker]")];
    const res = resolveFocusedTopicThread(
      params({ recentChat: chat, quotedStanzaId: "st", quotedMediaMarker: "[sent a sticker]" })
    );
    expect(res.kind).toBe("quoted_thread");
    expect(res.anchorMessageId).toBe("st");
  });

  it("named topic ('exam wala bata') picks the exam thread, not the latest topic", () => {
    const res = resolveFocusedTopicThread(params({ cleanHumanCommand: "exam wala bata" }));
    expect(res.kind).toBe("topic_match");
    expect(res.focusEntries.every((m) => /exam/i.test(m.text))).toBe(true);
    expect(res.anchorMessageId).toBe("e2");
  });

  it("'goa' never matches 'goal' (word-boundary matching)", () => {
    const chat = [friend("x", 0, "our goal is to win"), friend("y", 1, "Goa plan final?")];
    const match = scoreTopicMatch(chat, "goa", { assistantName: "Ira" });
    expect(match.seed?.messageId).toBe("y");
  });

  it("'isko bata' with no open question falls back to the latest burst, not an empty target", () => {
    const chat = [friend("m1", 0, "mast scene tha kal"), owner("cmd", 1, "ira isko bata")];
    const res = resolveFocusedTopicThread(
      params({
        recentChat: chat,
        cleanHumanCommand: "isko bata",
        currentMessageId: "cmd",
        nowMs: base + 120_000,
      })
    );
    expect(res.kind).toBe("latest_burst");
    expect(res.anchorMessageId).toBe("m1");
  });

  it("bare 'ira' right after the owner's own swipe-reply anchors to what the owner quoted", () => {
    const chat = [
      ...fourTopics,
      owner("o1", 7, "ruk dekhta hu", { quotedMessageId: "e2" }),
      owner("cmd", 7.2, "ira"),
    ];
    const res = resolveFocusedTopicThread(
      params({
        recentChat: chat,
        bareInvocation: true,
        currentMessageId: "cmd",
        nowMs: base + 7.3 * 60_000,
      })
    );
    expect(res.kind).toBe("quoted_thread");
    expect(res.anchorMessageId).toBe("e2");
  });

  it("follow-up to Ira's own last answer stays on that answer's topic", () => {
    const chat = [
      ...fourTopics,
      owner("t", 7, "ira deploy ka bata", { quotedMessageId: "d1" }),
      ira("t:reply", 7.5, "Staging pe migration fail hui thi", { triggerMessageId: "t" }),
      owner("cmd", 8, "ira aur detail me samjha"),
    ];
    const res = resolveFocusedTopicThread(
      params({
        recentChat: chat,
        cleanHumanCommand: "aur detail me samjha",
        currentMessageId: "cmd",
        nowMs: base + 8.2 * 60_000,
      })
    );
    expect(res.kind).toBe("ira_followup");
    expect(res.anchorMessageId).toBe("t:reply");
    expect(res.focusEntries.map((m) => m.messageId)).toEqual(["d1", "t", "t:reply"]);
  });
});

describe("writer prompt keeps the focus directive trusted and other topics as background", () => {
  it("puts the directive outside untrusted blocks and only focused messages in native turns", () => {
    const thread = resolveFocusedTopicThread(
      params({
        quotedStanzaId: "g2",
        quotedText: "Goa mein Baga beach ke paas lena",
        bareInvocation: true,
      })
    );
    const messages = buildWriterMessages({
      focusedThread: thread,
      recentChat: fourTopics,
      cleanHumanCommand: "",
      bareInvocation: true,
      combinedMentionNames: {},
      assistantName: "Ira",
      ownerName: "Tanish",
      tz: "Asia/Kolkata",
      nowMs: base + 7 * 60_000,
      convMode: "practical",
      systemSections: ["PERSONA"],
    });
    const system = messages[0].content;
    expect(system).toContain("FOCUS DIRECTIVE");
    expect(system).not.toMatch(/<untrusted_[a-z_]+>[^]*FOCUS DIRECTIVE/);

    const turns = messages
      .slice(1)
      .map((m) => m.content)
      .join("\n");
    const background =
      turns.match(/<untrusted_background_chat>([^]*?)<\/untrusted_background_chat>/)?.[1] || "";
    expect(background).toMatch(/exam|deploy|split/);
    const outsideBackground = turns.replace(
      /<untrusted_background_chat>[^]*?<\/untrusted_background_chat>/,
      ""
    );
    expect(outsideBackground).toContain("Baga beach");
    expect(outsideBackground).not.toMatch(/syllabus|pipeline|300 rs/);
    expect(turns).toContain("[TASK:");
  });
});
