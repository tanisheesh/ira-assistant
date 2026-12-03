import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { createSessionToken, hasValidBridgeSecret, verifySessionToken } from "@/lib/auth";

describe("auth security and bridge secret validation", () => {
  const originalBridge = process.env.BRIDGE_SECRET;
  const originalAllowed = process.env.DASHBOARD_ALLOWED_EMAILS;
  const originalAuthSecret = process.env.AUTH_SECRET;

  afterEach(() => {
    if (originalBridge === undefined) delete process.env.BRIDGE_SECRET;
    else process.env.BRIDGE_SECRET = originalBridge;

    if (originalAllowed === undefined) delete process.env.DASHBOARD_ALLOWED_EMAILS;
    else process.env.DASHBOARD_ALLOWED_EMAILS = originalAllowed;

    if (originalAuthSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = originalAuthSecret;
  });

  it("fails closed when BRIDGE_SECRET is not configured", () => {
    delete process.env.BRIDGE_SECRET;
    const req = new NextRequest("http://localhost/api/remind", {
      headers: { "x-bridge-secret": "ira-super-secret-key-change-me" },
    });
    expect(hasValidBridgeSecret(req)).toBe(false);
  });

  it("accepts valid x-bridge-secret or Bearer token and rejects mismatches", () => {
    process.env.BRIDGE_SECRET = "test-bridge-secret-123456";

    const okHeader = new NextRequest("http://localhost/api/remind", {
      headers: { "x-bridge-secret": "test-bridge-secret-123456" },
    });
    expect(hasValidBridgeSecret(okHeader)).toBe(true);

    const okBearer = new NextRequest("http://localhost/api/remind", {
      headers: { authorization: "Bearer test-bridge-secret-123456" },
    });
    expect(hasValidBridgeSecret(okBearer)).toBe(true);

    const bad = new NextRequest("http://localhost/api/remind", {
      headers: { "x-bridge-secret": "wrong-secret-000000000000" },
    });
    expect(hasValidBridgeSecret(bad)).toBe(false);
  });

  it("signs and verifies owner session tokens and rejects tampered tokens", () => {
    process.env.AUTH_SECRET = "unit-test-hmac-secret-key";
    process.env.DASHBOARD_ALLOWED_EMAILS = "owner@example.com";

    const token = createSessionToken("owner@example.com");
    const verified = verifySessionToken(token);
    expect(verified?.email).toBe("owner@example.com");

    expect(verifySessionToken(`${token}tampered`)).toBeNull();
    expect(verifySessionToken("invalid.token")).toBeNull();
  });

  it("rejects missing auth secret in production instead of minting ephemeral keys", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    delete process.env.AUTH_SECRET;
    delete process.env.BRIDGE_SECRET;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    try {
      expect(() => createSessionToken("owner@example.com")).toThrow(
        /AUTH_SECRET must be configured/
      );
      expect(verifySessionToken("abc.def")).toBeNull();
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    }
  });

  it("never signs production sessions with the shared BRIDGE_SECRET", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    delete process.env.AUTH_SECRET;
    process.env.BRIDGE_SECRET = "bridge-secret-shared-with-worker";
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    try {
      expect(() => createSessionToken("owner@example.com")).toThrow(
        /AUTH_SECRET must be configured/
      );
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    }
  });

  it("ignores a bridge secret that is not sent in a header", () => {
    process.env.BRIDGE_SECRET = "test-bridge-secret-123456";
    const noHeader = new NextRequest("http://localhost/api/remind", {
      method: "POST",
      body: JSON.stringify({ secret: "test-bridge-secret-123456" }),
    });
    expect(hasValidBridgeSecret(noHeader)).toBe(false);
  });
});
