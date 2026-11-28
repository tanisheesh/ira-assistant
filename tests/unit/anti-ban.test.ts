import { describe, expect, it } from "vitest";
import {
  computeReconnectDelayMs,
  getAuthenticBrowserTuple,
  markMessageProcessed,
  markMessageSentByIra,
  runWithChatSendLock,
  wasMessageSentByIra,
} from "@/lib/anti-ban";

describe("anti-ban shield primitives", () => {
  it("preserves Ubuntu Chrome tuple required for full history sync", () => {
    expect(getAuthenticBrowserTuple()).toEqual(["Ubuntu", "Chrome", "22.04.4"]);
  });

  it("tracks Ira outgoing message IDs and deduplicates incoming IDs", () => {
    const outId = `out_${Date.now()}`;
    expect(wasMessageSentByIra(outId)).toBe(false);
    markMessageSentByIra(outId);
    expect(wasMessageSentByIra(outId)).toBe(true);

    const inId = `in_${Date.now()}`;
    expect(markMessageProcessed(inId)).toBe(true);
    expect(markMessageProcessed(inId)).toBe(false);
  });

  it("serializes concurrent sends to the same chat via per-chat mutex", async () => {
    const events: string[] = [];
    const p1 = runWithChatSendLock("chat_lock_test", async () => {
      events.push("start_1");
      await new Promise((r) => setTimeout(r, 25));
      events.push("end_1");
      return 1;
    });
    const p2 = runWithChatSendLock("chat_lock_test", async () => {
      events.push("start_2");
      events.push("end_2");
      return 2;
    });

    const results = await Promise.all([p1, p2]);
    expect(results).toEqual([1, 2]);
    expect(events).toEqual(["start_1", "end_1", "start_2", "end_2"]);
  });

  it("computes bounded exponential reconnect delays", () => {
    const first = computeReconnectDelayMs(0);
    const high = computeReconnectDelayMs(10);
    expect(first).toBeGreaterThanOrEqual(4000);
    expect(first).toBeLessThanOrEqual(6000);
    expect(high).toBeGreaterThanOrEqual(300_000);
    expect(high).toBeLessThanOrEqual(302_000);
  });
});
