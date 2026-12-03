import crypto from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSessionToken,
  resetSessionRevocationsForTest,
  resolveSessionToken,
  revokeSessionToken,
  verifySessionToken,
} from "@/lib/auth";

describe("owner session revocation", () => {
  const prevAuthSecret = process.env.AUTH_SECRET;
  const prevAllowed = process.env.DASHBOARD_ALLOWED_EMAILS;
  const prevRedisUrl = process.env.UPSTASH_REDIS_REST_URL;

  beforeEach(() => {
    process.env.AUTH_SECRET = "unit-test-session-secret";
    process.env.DASHBOARD_ALLOWED_EMAILS = "owner@example.com";
    delete process.env.UPSTASH_REDIS_REST_URL;
    resetSessionRevocationsForTest();
  });

  afterEach(() => {
    const restore = (name: string, value: string | undefined) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    };
    restore("AUTH_SECRET", prevAuthSecret);
    restore("DASHBOARD_ALLOWED_EMAILS", prevAllowed);
    restore("UPSTASH_REDIS_REST_URL", prevRedisUrl);
  });

  it("gives every token a unique id", () => {
    const a = verifySessionToken(createSessionToken("owner@example.com"));
    const b = verifySessionToken(createSessionToken("owner@example.com"));
    expect(a?.jti).toBeTruthy();
    expect(a?.jti).not.toBe(b?.jti);
  });

  it("rejects a token after logout revokes it, without affecting other sessions", async () => {
    const loggedOut = createSessionToken("owner@example.com");
    const otherDevice = createSessionToken("owner@example.com");
    expect(await resolveSessionToken(loggedOut)).not.toBeNull();

    expect(await revokeSessionToken(loggedOut)).toBe(true);
    expect(await resolveSessionToken(loggedOut)).toBeNull();
    expect((await resolveSessionToken(otherDevice))?.email).toBe("owner@example.com");
  });

  it("keeps sessions issued before revocation shipped valid, and revocable", async () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(
      JSON.stringify({ email: "owner@example.com", iat: now, exp: now + 3600 })
    ).toString("base64url");
    const legacy = `${payload}.${crypto
      .createHmac("sha256", "unit-test-session-secret")
      .update(payload)
      .digest("base64url")}`;

    expect((await resolveSessionToken(legacy))?.email).toBe("owner@example.com");
    expect(await revokeSessionToken(legacy)).toBe(true);
    expect(await resolveSessionToken(legacy)).toBeNull();
  });

  it("does nothing for invalid tokens and drops emails removed from the allowlist", async () => {
    // Nothing to revoke counts as done (logout stays idempotent).
    expect(await revokeSessionToken("garbage.token")).toBe(true);
    expect(await revokeSessionToken(undefined)).toBe(true);

    const token = createSessionToken("owner@example.com");
    process.env.DASHBOARD_ALLOWED_EMAILS = "someone-else@example.com";
    expect(await resolveSessionToken(token)).toBeNull();
  });

  it("rejects tokens with extra segments, so a logged-out cookie can't be re-signed", async () => {
    const token = createSessionToken("owner@example.com");
    expect(await revokeSessionToken(token)).toBe(true);
    expect(verifySessionToken(`${token}.anything`)).toBeNull();
    expect(await resolveSessionToken(`${token}.anything`)).toBeNull();
    expect(await resolveSessionToken(`x.${token}`)).toBeNull();
  });

  it("fails closed when the revocation list can't be read, and reports a failed revoke", async () => {
    const token = createSessionToken("owner@example.com");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.example.test");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test-token");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("redis down")));
    try {
      expect(await resolveSessionToken(token)).toBeNull();
      expect(await revokeSessionToken(token)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
