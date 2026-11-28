import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getDailyPaidCallLimit,
  getPaidAiUsageToday,
  reservePaidCallSlot,
  resetPaidCallCounterForTest,
} from "@/lib/ai-client";

describe("hard daily paid AI call cap", () => {
  const prevLimit = process.env.AI_DAILY_PAID_LIMIT;
  const prevRedisUrl = process.env.UPSTASH_REDIS_REST_URL;

  beforeEach(() => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    resetPaidCallCounterForTest();
  });

  afterEach(() => {
    if (prevLimit === undefined) delete process.env.AI_DAILY_PAID_LIMIT;
    else process.env.AI_DAILY_PAID_LIMIT = prevLimit;
    if (prevRedisUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevRedisUrl;
  });

  it("enforces daily paid cap and falls back cleanly once exhausted", async () => {
    process.env.AI_DAILY_PAID_LIMIT = "2";
    expect(getDailyPaidCallLimit()).toBe(2);

    expect(await reservePaidCallSlot()).toBe(true);
    expect(await reservePaidCallSlot()).toBe(true);
    expect(await reservePaidCallSlot()).toBe(false);

    const usage = await getPaidAiUsageToday();
    expect(usage.used).toBe(3);
    expect(usage.limit).toBe(2);
  });

  it("disables paid calls cleanly when AI_DAILY_PAID_LIMIT=0", async () => {
    process.env.AI_DAILY_PAID_LIMIT = "0";
    expect(await reservePaidCallSlot()).toBe(false);
  });
});
