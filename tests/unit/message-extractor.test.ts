import { describe, expect, it } from "vitest";
import {
  isHistoricalCatchupMessage,
  isIgnoredChatJid,
  parseBaileysTimestampMs,
} from "@/worker/message-extractor";

describe("worker message extractor & catch-up guards", () => {
  it("parses numeric, bigint, and protobuf Long Baileys timestamps accurately", () => {
    const nowMs = 1_764_357_050_000;
    expect(parseBaileysTimestampMs(1_764_357_048, nowMs)).toBe(1_764_357_048_000);
    expect(parseBaileysTimestampMs(BigInt(1_764_357_048), nowMs)).toBe(1_764_357_048_000);
    expect(
      parseBaileysTimestampMs({ low: 1_764_357_048, toNumber: () => 1_764_357_048 }, nowMs)
    ).toBe(1_764_357_048_000);
    expect(parseBaileysTimestampMs(undefined, nowMs)).toBe(nowMs);
  });

  it("allows fresh post-connect fromMe append messages while blocking offline catch-up replays", () => {
    const connectedAtMs = 1_764_357_032_000;
    const nowMs = 1_764_357_050_000;

    // Live `fromMe` phone/desktop message arriving as `append` 16s after connect -> LIVE (not catch-up!)
    expect(
      isHistoricalCatchupMessage({
        upsertType: "append",
        fromMe: true,
        msgTimestampMs: 1_764_357_048_000,
        connectedAtMs,
        nowMs,
      })
    ).toBe(false);

    // Offline `fromMe` message sent 20s BEFORE connect replayed on reconnect -> CATCH-UP (blocked!)
    expect(
      isHistoricalCatchupMessage({
        upsertType: "append",
        fromMe: true,
        msgTimestampMs: connectedAtMs - 20_000,
        connectedAtMs,
        nowMs,
      })
    ).toBe(true);

    // Stale message >90s old even with `notify` -> CATCH-UP (blocked!)
    expect(
      isHistoricalCatchupMessage({
        upsertType: "notify",
        fromMe: true,
        msgTimestampMs: nowMs - 120_000,
        connectedAtMs,
        nowMs,
      })
    ).toBe(true);

    // Non-owner `append` message -> CATCH-UP (blocked!)
    expect(
      isHistoricalCatchupMessage({
        upsertType: "append",
        fromMe: false,
        msgTimestampMs: 1_764_357_048_000,
        connectedAtMs,
        nowMs,
      })
    ).toBe(true);
  });

  it("ignores status broadcasts and newsletters", () => {
    expect(isIgnoredChatJid("status@broadcast")).toBe(true);
    expect(isIgnoredChatJid("12345@newsletter")).toBe(true);
    expect(isIgnoredChatJid("100000000000002@lid")).toBe(false);
  });
});
