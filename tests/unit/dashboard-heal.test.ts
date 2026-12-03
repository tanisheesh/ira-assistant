import { describe, expect, it } from "vitest";
import { registerContactRecord } from "@/lib/contacts";
import { healChatsMeta, healLiveFeed, isNumericLabel } from "@/lib/dashboard-heal";
import type { ChatMeta, LiveFeedItem } from "@/lib/types";

const meta = (over: Partial<ChatMeta> & Pick<ChatMeta, "chatId" | "name">): ChatMeta => ({
  isGroup: false,
  tone: "auto",
  updatedAt: "2026-12-03T10:00:00.000Z",
  ...over,
});

describe("isNumericLabel", () => {
  it("flags missing labels and bare phone or LID numbers", () => {
    expect(isNumericLabel(undefined)).toBe(true);
    expect(isNumericLabel("")).toBe(true);
    expect(isNumericLabel("+91 98765-43210")).toBe(true);
    expect(isNumericLabel("100000000000011")).toBe(true);
  });

  it("keeps real names and short numbers", () => {
    expect(isNumericLabel("Arjun Bhaiya")).toBe(false);
    expect(isNumericLabel("Room 42")).toBe(false);
    expect(isNumericLabel("123456")).toBe(false);
  });
});

describe("healChatsMeta", () => {
  it("replaces numeric DM names with the saved contact name", () => {
    const pn = "919700000001@s.whatsapp.net";
    registerContactRecord({ id: pn, name: "Meera" });
    const healed = healChatsMeta({
      [pn]: meta({ chatId: pn, name: "919700000001", messageCount: 3 }),
    });
    expect(healed[pn].name).toBe("Meera");
  });

  it("drops empty ghost LID DMs but keeps groups and DMs with content", () => {
    const ghost = "100000000000099@lid";
    const quietGroup = "120363000000000099@g.us";
    const withDossier = "100000000000098@lid";
    const healed = healChatsMeta({
      [ghost]: meta({ chatId: ghost, name: "100000000000099" }),
      [quietGroup]: meta({ chatId: quietGroup, name: "Book Club", isGroup: true }),
      [withDossier]: meta({ chatId: withDossier, name: "100000000000098", historySummary: "x" }),
    });
    expect(Object.keys(healed).sort()).toEqual([quietGroup, withDossier].sort());
  });
});

describe("healLiveFeed", () => {
  it("prefers the healed chat name and resolves numeric sender labels", () => {
    const group = "120363000000000077@g.us";
    const sender = "919700000002@s.whatsapp.net";
    registerContactRecord({ id: sender, name: "Kabir" });
    const item: LiveFeedItem = {
      id: "m1",
      chatId: group,
      chatName: "120363000000000077",
      isGroup: true,
      senderName: "919700000002",
      fromMe: false,
      text: "hello",
      timestamp: "2026-12-03T10:00:00.000Z",
    };
    const [healed] = healLiveFeed([item], {
      [group]: meta({ chatId: group, name: "Weekend Trek", isGroup: true }),
    });
    expect(healed.chatName).toBe("Weekend Trek");
    expect(healed.senderName).toBe("Kabir");
    expect(healed.text).toBe("hello");
  });
});
