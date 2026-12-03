import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatHistoryEntry } from "@/lib/types";
import { installFakeUpstash } from "../helpers/fake-upstash";

vi.mock("@/lib/anti-ban-timing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/anti-ban-timing")>()),
  sleep: async () => undefined,
}));

const CHAT = "friend@s.whatsapp.net";

function reply(id: string): ChatHistoryEntry {
  return {
    messageId: id,
    senderName: "Ira",
    senderJid: "owner@s.whatsapp.net",
    text: "On it",
    timestamp: new Date().toISOString(),
    fromMe: true,
    isAssistantReply: true,
  };
}

function fakeSocket(sendMessage: (...args: unknown[]) => Promise<unknown>) {
  return {
    sendPresenceUpdate: vi.fn<(presence: string, chatId: string) => Promise<void>>(
      async () => undefined
    ),
    sendMessage: vi.fn(sendMessage),
  };
}

async function load() {
  vi.resetModules();
  const store = await import("@/lib/store");
  store.setStoreProcessRole("worker");
  const { createSafeSender } = await import("@/worker/send-dispatcher");
  const { wasMessageSentByIra } = await import("@/lib/anti-ban");
  return { store, createSafeSender, wasMessageSentByIra };
}

describe("createSafeSender", () => {
  let fake: ReturnType<typeof installFakeUpstash>;
  beforeEach(() => {
    fake = installFakeUpstash();
  });
  afterEach(() => fake.restore());

  it("sends with typing presence and re-keys the stored reply to the WhatsApp id", async () => {
    const { store, createSafeSender, wasMessageSentByIra } = await load();
    await store.appendChatHistory(CHAT, reply("local-1"), true);
    const sock = fakeSocket(async () => ({
      key: { id: "WA-ID-1" },
      message: { conversation: "On it" },
    }));
    const send = createSafeSender(() => sock as never);

    expect(await send({ chatId: CHAT, text: "On it", mentions: [], historyId: "local-1" })).toBe(
      true
    );

    expect(sock.sendMessage).toHaveBeenCalledWith(
      CHAT,
      { text: "On it", mentions: undefined },
      undefined
    );
    expect(sock.sendPresenceUpdate.mock.calls.map((c) => c[0])).toEqual(["composing", "paused"]);
    expect(wasMessageSentByIra("WA-ID-1")).toBe(true);
    const ids = (await store.getChatHistory(CHAT, 10)).map((e) => e.messageId);
    expect(ids).toContain("WA-ID-1");
    expect(ids).not.toContain("local-1");
  });

  it("drops the stored reply when there is no socket", async () => {
    const { store, createSafeSender } = await load();
    await store.appendChatHistory(CHAT, reply("local-2"), true);
    const send = createSafeSender(() => null);

    expect(await send({ chatId: CHAT, text: "hi", historyId: "local-2" })).toBe(false);
    expect((await store.getChatHistory(CHAT, 10)).map((e) => e.messageId)).not.toContain("local-2");
  });

  it("drops the stored reply and returns false when WhatsApp rejects the send", async () => {
    const { store, createSafeSender } = await load();
    await store.appendChatHistory(CHAT, reply("local-3"), true);
    const sock = fakeSocket(async () => {
      throw new Error("socket closed");
    });
    const send = createSafeSender(() => sock as never);

    expect(await send({ chatId: CHAT, text: "hi", historyId: "local-3" })).toBe(false);
    expect((await store.getChatHistory(CHAT, 10)).map((e) => e.messageId)).not.toContain("local-3");
  });

  it("blocks sends while Ira is paused unless the caller bypasses the pause", async () => {
    const { store, createSafeSender } = await load();
    await store.setAssistantPaused(true);
    const sock = fakeSocket(async () => ({ key: { id: "WA-ID-4" } }));
    const send = createSafeSender(() => sock as never);

    expect(await send({ chatId: CHAT, text: "hi" })).toBe(false);
    expect(sock.sendMessage).not.toHaveBeenCalled();

    expect(await send({ chatId: CHAT, text: "alert", bypassPauseCheck: true })).toBe(true);
    expect(sock.sendMessage).toHaveBeenCalledOnce();
  });
});
