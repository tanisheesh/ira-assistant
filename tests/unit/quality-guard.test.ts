import { describe, expect, it } from "vitest";
import {
  classifyConversationMode,
  extractRecentAssistantRepetition,
  extractSpeakerTargetBurst,
  inspectDraftQuality,
  isBareWakeText,
  isIraHistoryEntry,
} from "@/lib/brain/quality-guard";
import { ChatHistoryEntry } from "@/lib/types";

describe("conversational quality guard and anti-repetition engine", () => {
  it("recognizes Ira history entries even without footer signature and detects bare wake lines", () => {
    expect(
      isIraHistoryEntry({
        senderName: "Tanish (Ira)",
        senderJid: "me",
        text: "Done!",
        timestamp: new Date().toISOString(),
        fromMe: true,
      })
    ).toBe(true);

    expect(
      isIraHistoryEntry({
        senderName: "Tanish",
        senderJid: "me",
        text: "Normal message",
        timestamp: new Date().toISOString(),
        fromMe: true,
        isAssistantReply: true,
      })
    ).toBe(true);

    expect(isBareWakeText("ira")).toBe(true);
    expect(isBareWakeText("Hey Ira!")).toBe(true);
    expect(isBareWakeText("Ira remind me at 2pm")).toBe(false);
  });

  it("extracts repeated openers, emojis, and stems from recent Ira replies", () => {
    const history: ChatHistoryEntry[] = [
      {
        senderName: "Tanish (Ira)",
        senderJid: "me",
        text: "Bhai, tumhara battery offline lag raha hai 😏",
        timestamp: "2026-11-28T13:45:00.000Z",
        fromMe: true,
        isAssistantReply: true,
      },
      {
        senderName: "Tanish (Ira)",
        senderJid: "me",
        text: "Bhai, battery charge kar lo yaar 😏",
        timestamp: "2026-11-28T13:48:00.000Z",
        fromMe: true,
        isAssistantReply: true,
      },
    ];

    const rep = extractRecentAssistantRepetition(history, "Ira");
    expect(rep.usedOpeners).toContain("bhai");
    expect(rep.usedEmojis).toContain("😏");
    expect(rep.overusedStems).toContain("battery");
  });

  it("classifies banter vs practical mode cleanly", () => {
    expect(classifyConversationMode({ command: "", targetText: "ira buddhu" })).toBe("banter");
    expect(classifyConversationMode({ command: "", targetText: "aap unko bheje hai ye" })).toBe(
      "practical"
    );
    expect(classifyConversationMode({ command: "summarize this", targetText: "random" })).toBe(
      "practical"
    );
  });

  it("groups rapid multi-message bursts from the same speaker", () => {
    const history: ChatHistoryEntry[] = [
      {
        senderName: "Kabir",
        senderJid: "n@s.whatsapp.net",
        text: "ira kya naam hai tera?",
        timestamp: "2026-11-28T13:43:10.000Z",
        fromMe: false,
      },
      {
        senderName: "Kabir",
        senderJid: "n@s.whatsapp.net",
        text: "ira buddhu",
        timestamp: "2026-11-28T13:43:25.000Z",
        fromMe: false,
      },
      {
        senderName: "Tanish",
        senderJid: "me",
        text: "ira",
        timestamp: "2026-11-28T13:43:40.000Z",
        fromMe: true,
      },
    ];

    const burst = extractSpeakerTargetBurst(history, "Ira");
    expect(burst).toHaveLength(2);
    expect(burst[0].text).toBe("ira kya naam hai tera?");
    expect(burst[1].text).toBe("ira buddhu");

    // Once Ira has already replied, extractSpeakerTargetBurst never jumps behind Ira's reply to stale msgs!
    const afterReply: ChatHistoryEntry[] = [
      ...history,
      {
        senderName: "Tanish (Ira)",
        senderJid: "owner",
        text: "Buddhu toh nahi hu.",
        timestamp: "2026-11-28T13:43:45.000Z",
        fromMe: true,
        isAssistantReply: true,
      },
      {
        senderName: "Tanish",
        senderJid: "owner",
        text: "ira",
        timestamp: "2026-11-28T13:55:00.000Z",
        fromMe: true,
      },
    ];
    expect(extractSpeakerTargetBurst(afterReply, "Ira")).toHaveLength(0);
  });

  it("flags robot clichés, pronoun clashes, sibling bhaiya slips, and body-count misfires", () => {
    const emptyRep = { recentReplies: [], usedOpeners: [], usedEmojis: [], overusedStems: [] };

    const cliche = inspectDraftQuality({
      draft: "Bhai, main toh AI sidekick hu, aapko upgrade ki zarurat hai 😏",
      mode: "banter",
      repetition: emptyRep,
      targetText: "chalo bye ira",
      chatName: "Kabir",
      isGroup: false,
    });
    expect(cliche.ok).toBe(false);
    expect(cliche.issues.length).toBeGreaterThanOrEqual(2);

    const bodyCountMisfire = inspectDraftQuality({
      draft: "Arre, bhaiya ka record abhi bhi low hai, ek aur add karna mera kaam hai!",
      mode: "banter",
      repetition: emptyRep,
      targetText: "Ira you increased his body count +1 haha",
      chatName: "Younger Brother",
      isGroup: false,
    });
    expect(bodyCountMisfire.ok).toBe(false);

    const crisp = inspectDraftQuality({
      draft: "Relax chhote, main software hu setting nahi, zyada dimaag mat chala 😂",
      mode: "banter",
      repetition: emptyRep,
      targetText: "Ira you increased his body count +1 haha",
      chatName: "Younger Brother",
      isGroup: false,
    });
    expect(crisp.ok).toBe(true);
  });
});
