import { afterEach, describe, expect, it, vi } from "vitest";
import {
  calculateReadingDelayMs,
  calculateReminderStaggerMs,
  calculateTypingDelayMs,
  randomBetween,
} from "@/lib/anti-ban-timing";
import { dedupeMemories } from "@/lib/memory-compaction";
import {
  markMessageProcessed,
  markMessageSentByIra,
  wasMessageSentByIra,
} from "@/lib/message-dedupe";
import type { MemoryNote } from "@/lib/types";

describe("anti-ban timing", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps random delays inside their inclusive bounds", () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    expect(randomBetween(550, 1150)).toBe(550);
    vi.spyOn(Math, "random").mockReturnValue(0.999999);
    expect(randomBetween(550, 1150)).toBe(1150);
  });

  it("reads for 550-1150ms and types for at least 600ms, capped for long replies", () => {
    for (let i = 0; i < 50; i++) {
      const reading = calculateReadingDelayMs();
      expect(reading).toBeGreaterThanOrEqual(550);
      expect(reading).toBeLessThanOrEqual(1150);
      expect(calculateTypingDelayMs("")).toBeGreaterThanOrEqual(600);
      expect(calculateTypingDelayMs("x".repeat(5000))).toBeLessThanOrEqual(2100 + 220);
    }
  });

  it("does not delay the first reminder and staggers the rest by 4-7.5s", () => {
    expect(calculateReminderStaggerMs(0)).toBe(0);
    expect(calculateReminderStaggerMs(-1)).toBe(0);
    const later = calculateReminderStaggerMs(3);
    expect(later).toBeGreaterThanOrEqual(4000);
    expect(later).toBeLessThanOrEqual(7500);
  });
});

describe("message dedupe", () => {
  it("processes an id once and treats missing ids as new", () => {
    const id = `proc-${Math.random()}`;
    expect(markMessageProcessed(id)).toBe(true);
    expect(markMessageProcessed(id)).toBe(false);
    expect(markMessageProcessed(null)).toBe(true);
    expect(markMessageProcessed(undefined)).toBe(true);
  });

  it("remembers Ira's own sends and forgets the oldest past 1000", () => {
    const first = `sent-first-${Math.random()}`;
    markMessageSentByIra(first);
    expect(wasMessageSentByIra(first)).toBe(true);
    expect(wasMessageSentByIra(null)).toBe(false);
    for (let i = 0; i < 1000; i++) markMessageSentByIra(`sent-fill-${i}-${Math.random()}`);
    expect(wasMessageSentByIra(first)).toBe(false);
  });
});

describe("dedupeMemories", () => {
  const note = (over: Partial<MemoryNote>): MemoryNote =>
    ({
      id: over.id ?? `m-${Math.random()}`,
      category: "people",
      key: "Rahul birthday",
      content: "Rahul's birthday is on 12 March every year",
      source: "auto",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      ...over,
    }) as MemoryNote;

  it("drops near-identical auto memories and very short noise", () => {
    const kept = dedupeMemories([
      note({ id: "a" }),
      note({ id: "b", content: "rahuls BIRTHDAY is on 12 march every year!!", key: "other" }),
      note({ id: "c", key: "noise", content: "ok" }),
    ]);
    expect(kept.map((m) => m.id)).toEqual(["a"]);
  });

  it("keeps the longer note when two auto memories share a key", () => {
    const kept = dedupeMemories([
      note({ id: "short", content: "Rahul likes chai a lot" }),
      note({ id: "long", content: "Rahul likes masala chai, never coffee, especially at night" }),
    ]);
    expect(kept.map((m) => m.id)).toEqual(["long"]);
  });

  it("always keeps explicit memories, even duplicates", () => {
    const kept = dedupeMemories([
      note({ id: "e1", source: "explicit" }),
      note({ id: "e2", source: "explicit" }),
    ]);
    expect(kept.map((m) => m.id)).toEqual(["e1", "e2"]);
  });
});
