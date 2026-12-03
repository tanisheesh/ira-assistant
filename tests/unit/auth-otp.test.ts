import crypto from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestEmailOtp, verifyEmailOtp } from "@/lib/auth-otp";

const OWNER = "owner@example.com";
const CODE = 123456;

describe("email OTP login", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", "unit-test-otp-secret");
    vi.stubEnv("DASHBOARD_ALLOWED_EMAILS", `${OWNER},second@example.com,race@example.com`);
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("SMTP_USER", "");
    vi.stubEnv("SMTP_PASS", "");
    vi.spyOn(crypto, "randomInt").mockImplementation((() => CODE) as typeof crypto.randomInt);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("answers unknown emails exactly like an allowlisted one in its resend cooldown", async () => {
    await requestEmailOtp(OWNER);
    const cooldown = await requestEmailOtp(OWNER);
    const unknown = await requestEmailOtp("stranger@example.com");

    expect(cooldown).toEqual(unknown);
    expect(cooldown.status).toBe(200);
  });

  it("gives one identical failure for unknown emails, missing codes and wrong codes", async () => {
    const unknown = await verifyEmailOtp("stranger@example.com", "123456");
    const missing = await verifyEmailOtp("second@example.com", "123456");
    await requestEmailOtp(OWNER);
    const wrong = await verifyEmailOtp(OWNER, "654321");

    expect(unknown.status).toBe(401);
    expect(missing).toEqual(unknown);
    expect(wrong).toEqual(unknown);
  });

  it("locks the code after five wrong attempts with the same answer", async () => {
    await requestEmailOtp("second@example.com");
    for (let i = 0; i < 5; i++) await verifyEmailOtp("second@example.com", "000000");
    const afterLock = await verifyEmailOtp("second@example.com", String(CODE));
    expect(afterLock.ok).toBe(false);
    expect(afterLock.status).toBe(401);
  });

  it("issues exactly one session when the same code is verified twice in parallel", async () => {
    await requestEmailOtp("race@example.com");
    const results = await Promise.all([
      verifyEmailOtp("race@example.com", String(CODE)),
      verifyEmailOtp("race@example.com", String(CODE)),
    ]);
    expect(results.filter((r) => r.sessionToken)).toHaveLength(1);
    expect(await verifyEmailOtp("race@example.com", String(CODE))).toMatchObject({ ok: false });
  });
});
