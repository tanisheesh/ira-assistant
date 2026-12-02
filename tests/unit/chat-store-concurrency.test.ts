import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatHistoryEntry } from "@/lib/types";
import { installFakeUpstash } from "../helpers/fake-upstash";

type StoreModule = typeof import("@/lib/store");

/** Imports an isolated copy of the store (own outbox/role/caches) = one OS process. */
async function bootProcess(role: "worker" | "serverless"): Promise<StoreModule> {
  vi.resetModules();
  const store = await import("@/lib/store");
  store.setStoreProcessRole(role);
  return store;
}

function msg(id: string, text: string, offsetMs = 0): ChatHistoryEntry {
  return {
    messageId: id,
    senderName: "Friend",
    senderJid: "friend@s.whatsapp.net",
    text,
    timestamp: new Date(Date.now() + offsetMs).toISOString(),
    fromMe: false,
  };
}

describe("cross-process chat store (Vercel + Render worker share Redis)", () => {
  let fake: ReturnType<typeof installFakeUpstash>;
  beforeEach(() => {
    fake = installFakeUpstash();
  });
  afterEach(() => fake.restore());

  it("a serverless reader always sees writes made by other processes (no stale RAM)", async () => {
    const webA = await bootProcess("serverless");
    const webB = await bootProcess("serverless");
    const chatId = "web_console@local";

    expect(await webA.getChatHistory(chatId, 60)).toHaveLength(0);
    await webB.appendChatHistory(chatId, msg("u1", "hello ira"));
    await webB.appendChatHistory(chatId, msg("u1:reply", "hi!", 10));

    const seenByA = await webA.getChatHistory(chatId, 60);
    expect(seenByA.map((m) => m.messageId)).toEqual(["u1", "u1:reply"]);

    // A writes next; B's entries must survive (no lost update from a stale copy).
    await webA.appendChatHistory(chatId, msg("u2", "next", 20));
    expect((await webB.getChatHistory(chatId, 60)).map((m) => m.messageId)).toEqual([
      "u1",
      "u1:reply",
      "u2",
    ]);
  });

  it("worker outbox flush merges with concurrent dashboard edits instead of overwriting", async () => {
    const worker = await bootProcess("worker");
    const web = await bootProcess("serverless");
    const chatId = "120363000000001@g.us";

    await worker.recordContinuousChatRead({
      messageId: "w1",
      chatId,
      chatName: "Goa Trip",
      isGroup: true,
      senderName: "Rahul",
      fromMe: false,
      text: "hotel book kiya?",
      timestampISO: new Date().toISOString(),
    });
    await worker.appendChatHistory(chatId, msg("w1", "hotel book kiya?"));

    // Pending worker writes are visible to the worker itself before flush.
    expect((await worker.getChatHistory(chatId, 10)).map((m) => m.messageId)).toEqual(["w1"]);

    // Dashboard edits the dossier + renames while the worker still holds pending ops.
    await web.upsertChatMeta(chatId, { historySummary: "Goa trip planning", tone: "casual" });
    await web.appendChatHistory(chatId, msg("web1", "from web", 5));

    await worker.flushChatOutbox();

    const meta = await web.getChatMeta(chatId);
    expect(meta?.historySummary).toBe("Goa trip planning");
    expect(meta?.tone).toBe("casual");
    expect(meta?.messageCount).toBe(1);
    expect(meta?.lastMessagePreview).toBe("hotel book kiya?");
    expect((await web.getChatHistory(chatId, 10)).map((m) => m.messageId)).toEqual(["w1", "web1"]);
    expect((await web.listLiveFeed()).map((f) => f.id)).toEqual(["w1"]);
  });

  it("a dashboard Wipe-trace is never resurrected by the worker's pending outbox", async () => {
    const worker = await bootProcess("worker");
    const web = await bootProcess("serverless");
    const lid = "100000000000077@lid";
    const pn = "919800000077@s.whatsapp.net";

    // Worker queued messages for both aliases but has not flushed yet.
    for (const cid of [lid, pn]) {
      await worker.recordContinuousChatRead({
        messageId: `secret_${cid}`,
        chatId: cid,
        chatName: "Private Friend",
        isGroup: false,
        senderName: "Private Friend",
        fromMe: false,
        text: "secret",
        timestampISO: new Date().toISOString(),
      });
      await worker.appendChatHistory(cid, msg(`secret_${cid}`, "secret"));
    }

    // Owner wipes the chat from the Vercel dashboard (different process).
    await web.purgeFullChatTrace([lid, pn], "delete");

    // Worker's 12s tick flushes its stale outbox afterwards.
    await worker.flushChatOutbox();

    for (const cid of [lid, pn]) {
      expect(await web.getChatHistory(cid, 10)).toHaveLength(0);
      expect(await web.getChatMeta(cid)).toBeNull();
    }
    expect(await web.listLiveFeed()).toHaveLength(0);

    // A genuinely new message after the purge is recorded normally.
    await worker.appendChatHistory(lid, msg("fresh", "new message after wipe"));
    await worker.flushChatOutbox();
    expect((await web.getChatHistory(lid, 10)).map((m) => m.messageId)).toEqual(["fresh"]);
  });

  it("keeps worker ops queued when Redis is down and delivers them on the next flush", async () => {
    const worker = await bootProcess("worker");
    const web = await bootProcess("serverless");
    const chatId = "friend@s.whatsapp.net";
    await worker.appendChatHistory(chatId, msg("k1", "keep me"));

    fake.failNextCommands(1);
    expect(await worker.flushChatOutbox()).toBe(0);
    expect(await web.getChatHistory(chatId, 10)).toHaveLength(0);
    expect(await worker.flushChatOutbox()).toBe(1);
    expect((await web.getChatHistory(chatId, 10)).map((m) => m.messageId)).toEqual(["k1"]);
  });
});
