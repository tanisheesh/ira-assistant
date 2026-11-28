import { beforeEach, describe, expect, it } from "vitest";
import { checkRateLimit, resetMemoryRateLimitsForTest } from "@/lib/rate-limit";

describe("rate limiter", () => {
  beforeEach(() => {
    resetMemoryRateLimitsForTest();
  });

  it("allows requests within window and blocks once limit is exceeded", async () => {
    const r1 = await checkRateLimit({
      bucket: "test_bucket",
      identifier: "10.0.0.1",
      limit: 2,
      windowSeconds: 60,
    });
    const r2 = await checkRateLimit({
      bucket: "test_bucket",
      identifier: "10.0.0.1",
      limit: 2,
      windowSeconds: 60,
    });
    const r3 = await checkRateLimit({
      bucket: "test_bucket",
      identifier: "10.0.0.1",
      limit: 2,
      windowSeconds: 60,
    });

    expect(r1.allowed).toBe(true);
    expect(r1.remaining).toBe(1);
    expect(r2.allowed).toBe(true);
    expect(r2.remaining).toBe(0);
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("isolates buckets across different identifiers", async () => {
    await checkRateLimit({
      bucket: "iso",
      identifier: "user-a",
      limit: 1,
      windowSeconds: 60,
    });
    const blockedA = await checkRateLimit({
      bucket: "iso",
      identifier: "user-a",
      limit: 1,
      windowSeconds: 60,
    });
    const allowedB = await checkRateLimit({
      bucket: "iso",
      identifier: "user-b",
      limit: 1,
      windowSeconds: 60,
    });

    expect(blockedA.allowed).toBe(false);
    expect(allowedB.allowed).toBe(true);
  });
});
