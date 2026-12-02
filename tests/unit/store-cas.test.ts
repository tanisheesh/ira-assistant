import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { casUpdate, KEEP, updateJsonKey } from "@/lib/store/cas";
import {
  applyFeedOps,
  applyHistoryOps,
  applyMetaPatches,
  MAX_MESSAGES_PER_CHAT,
} from "@/lib/store/history-merge";
import { acquireWorkerLock, releaseWorkerLock, renewWorkerLock } from "@/lib/store/locks";
import { readKey, RedisCommandError, redisExec, writeKey } from "@/lib/store/redis-core";
import { ChatHistoryEntry } from "@/lib/types";
import { installFakeUpstash } from "../helpers/fake-upstash";

function entry(id: string | undefined, ts: number, text = `msg ${id}`): ChatHistoryEntry {
  return {
    messageId: id,
    senderName: "Friend",
    senderJid: "friend@s.whatsapp.net",
    text,
    timestamp: new Date(ts).toISOString(),
    fromMe: false,
  };
}

describe("applyHistoryOps (pure merge)", () => {
  const t0 = Date.parse("2026-11-01T10:00:00.000Z");

  it("dedups by messageId and merges updated fields instead of duplicating", () => {
    const base = [entry("a", t0)];
    const next = applyHistoryOps(base, [
      { type: "upsert", entry: { ...entry("a", t0), quotedMessageId: "q1" }, at: 1 },
    ]);
    expect(next).toHaveLength(1);
    expect(next[0].quotedMessageId).toBe("q1");
  });

  it("inserts out-of-order entries chronologically and caps at 60", () => {
    const base = Array.from({ length: MAX_MESSAGES_PER_CHAT }, (_, i) =>
      entry(`m${i}`, t0 + i * 1000)
    );
    const late = entry("late", t0 + 999_999);
    const early = entry("early", t0 + 1500);
    const next = applyHistoryOps(base, [
      { type: "upsert", entry: late, at: 1 },
      { type: "upsert", entry: early, at: 2 },
    ]);
    expect(next).toHaveLength(MAX_MESSAGES_PER_CHAT);
    expect(next[next.length - 1].messageId).toBe("late");
    const ts = next.map((e) => e.timestamp);
    expect([...ts].sort()).toEqual(ts);
  });

  it("drops ops queued before a Zero-Trace tombstone but keeps later ones", () => {
    const next = applyHistoryOps(
      [],
      [
        { type: "upsert", entry: entry("before", t0), at: 100 },
        { type: "upsert", entry: entry("after", t0 + 1), at: 300 },
      ],
      { tombstoneMs: 200 }
    );
    expect(next.map((e) => e.messageId)).toEqual(["after"]);
  });

  it("dedups legacy id-less entries by text signature and rekeys ids + quote links", () => {
    const legacy = entry(undefined, t0, "same text");
    const withQuote = { ...entry("b", t0 + 5), quotedMessageId: "local:reply" };
    const next = applyHistoryOps(
      [legacy, { ...entry("local:reply", t0 + 2) }, withQuote],
      [
        { type: "upsert", entry: { ...legacy }, at: 1 },
        { type: "rekey", from: "local:reply", to: "wa_123", at: 2 },
        { type: "remove", ids: ["b"], at: 3 },
      ]
    );
    expect(next.filter((e) => e.text === "same text")).toHaveLength(1);
    expect(next.map((e) => e.messageId)).toEqual([undefined, "wa_123"]);
  });
});

describe("applyMetaPatches / applyFeedOps", () => {
  it("keeps real names over numeric placeholders and increments counts", () => {
    const base = applyMetaPatches(null, "c1@lid", [{ set: { name: "Rahul" }, at: 1 }]);
    const next = applyMetaPatches(base, "c1@lid", [
      { set: { name: "919999999999" }, incMessageCount: 1, at: 2 },
      { set: { historySummary: "dossier" }, incMessageCount: 1, at: 3 },
    ]);
    expect(next?.name).toBe("Rahul");
    expect(next?.messageCount).toBe(2);
    expect(next?.historySummary).toBe("dossier");
  });

  it("drops feed items of tombstoned chats queued before the purge", () => {
    const item = (id: string, chatId: string) => ({
      id,
      chatId,
      chatName: chatId,
      isGroup: false,
      senderName: "X",
      fromMe: false,
      text: id,
      timestamp: new Date().toISOString(),
    });
    const next = applyFeedOps(
      [],
      [
        { type: "add", item: item("old", "purged@lid"), at: 1 },
        { type: "add", item: item("keep", "other@lid"), at: 1 },
      ],
      { "purged@lid": 5 }
    );
    expect(next.map((i) => i.id)).toEqual(["keep"]);
  });
});

describe("Redis CAS + error handling", () => {
  let fake: ReturnType<typeof installFakeUpstash>;
  beforeEach(() => {
    fake = installFakeUpstash();
  });
  afterEach(() => fake.restore());

  it("retries when another writer changes the key between read and swap (no lost update)", async () => {
    await writeKey("ira:test:list", ["a"]);
    let interfered = false;
    const final = await updateJsonKey<string[]>("ira:test:list", [], (cur) => {
      if (!interfered) {
        interfered = true;
        // Simulate another process writing concurrently.
        void writeKey("ira:test:list", [...cur, "other-process"]);
      }
      return [...cur, "mine"];
    });
    expect(final).toContain("other-process");
    expect(final).toContain("mine");
    expect(await readKey<string[]>("ira:test:list", [], true)).toEqual(final);
  });

  it("skips the write entirely when the mutator returns KEEP", async () => {
    const before = fake.commandCount;
    await casUpdate({ keys: ["ira:test:noop"] }, () => ({ plan: { keys: [KEEP] }, result: 1 }));
    expect(fake.commandCount - before).toBe(1);
  });

  it("never caches an empty fallback after a Redis failure", async () => {
    await redisExec(["SET", "ira:test:history", JSON.stringify(["real"])]);
    fake.failNextCommands(1);
    expect(await readKey<string[]>("ira:test:history", [], false, 60_000)).toEqual([]);
    // The failed read must not have cached `[]` — the next read sees the real data.
    expect(await readKey<string[]>("ira:test:history", [], false, 60_000)).toEqual(["real"]);
  });

  it("surfaces write failures as RedisCommandError instead of silently succeeding", async () => {
    fake.failNextCommands(1);
    await expect(writeKey("ira:test:x", [1])).rejects.toBeInstanceOf(RedisCommandError);
  });

  it("only the lock owner can renew or release the single-instance worker lock", async () => {
    expect((await acquireWorkerLock("render-a", 25)).acquired).toBe(true);
    const other = await acquireWorkerLock("render-b", 25);
    expect(other.acquired).toBe(false);
    expect(other.currentOwner).toBe("render-a");
    expect(await renewWorkerLock("render-b", 25)).toBe(false);
    await releaseWorkerLock("render-b");
    expect(await renewWorkerLock("render-a", 25)).toBe(true);
    await releaseWorkerLock("render-a");
    expect((await acquireWorkerLock("render-b", 25)).acquired).toBe(true);
  });
});
