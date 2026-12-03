import crypto from "crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postLogout } from "@/app/api/auth/logout/route";
import { POST as postRequestOtp } from "@/app/api/auth/request-otp/route";
import { GET as getDashboard } from "@/app/api/dashboard/route";
import { POST as postPush } from "@/app/api/push/route";
import { POST as postRemind } from "@/app/api/remind/route";
import { POST as postWebhook } from "@/app/api/webhook/route";
import { readBodyText } from "@/lib/api/route-guards";
import {
  createSessionToken,
  resetSessionRevocationsForTest,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { resetMemoryRateLimitsForTest } from "@/lib/rate-limit";

const ENV = [
  "AUTH_SECRET",
  "BRIDGE_SECRET",
  "DASHBOARD_ALLOWED_EMAILS",
  "QSTASH_CURRENT_SIGNING_KEY",
  "QSTASH_NEXT_SIGNING_KEY",
  "NEXT_PUBLIC_APP_URL",
] as const;
const SIGNING_KEY = "sig_integration_current";
const OWNER = "owner@example.com";

function qstashSignature(rawBody: string, key = SIGNING_KEY): string {
  const enc = (v: string) => Buffer.from(v).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const header = enc(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = enc(
    JSON.stringify({
      iss: "Upstash",
      sub: "https://ira.example.com/api/remind",
      exp: now + 300,
      nbf: now - 5,
      body: crypto.createHash("sha256").update(rawBody).digest("base64url"),
    })
  );
  const sig = crypto.createHmac("sha256", key).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${sig}`;
}

const jsonRequest = (url: string, body: string, headers: Record<string, string> = {}) =>
  new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });

describe("security hardening of API routes", () => {
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const name of ENV) saved.set(name, process.env[name]);
    process.env.AUTH_SECRET = "integration-auth-secret";
    process.env.BRIDGE_SECRET = "integration-bridge-secret";
    process.env.DASHBOARD_ALLOWED_EMAILS = OWNER;
    process.env.QSTASH_CURRENT_SIGNING_KEY = SIGNING_KEY;
    delete process.env.QSTASH_NEXT_SIGNING_KEY;
    process.env.NEXT_PUBLIC_APP_URL = "https://ira.example.com/";
    resetMemoryRateLimitsForTest();
    resetSessionRevocationsForTest();
  });

  afterEach(() => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("accepts a QStash callback only with a valid Upstash-Signature", async () => {
    const body = JSON.stringify({ reminderId: "rem_missing" });
    const signed = await postRemind(
      jsonRequest("http://localhost/api/remind", body, {
        "upstash-signature": qstashSignature(body),
      })
    );
    expect(signed.status).toBe(200);

    const forged = await postRemind(
      jsonRequest("http://localhost/api/remind", body, {
        "upstash-signature": qstashSignature(body, "attacker-key"),
      })
    );
    expect(forged.status).toBe(401);

    const unsigned = await postRemind(jsonRequest("http://localhost/api/remind", body));
    expect(unsigned.status).toBe(401);
  });

  it("rejects QStash callbacks when the signing keys are not configured", async () => {
    const body = JSON.stringify({ reminderId: "rem_missing" });
    const signature = qstashSignature(body);
    delete process.env.QSTASH_CURRENT_SIGNING_KEY;
    const res = await postRemind(
      jsonRequest("http://localhost/api/remind", body, { "upstash-signature": signature })
    );
    expect(res.status).toBe(401);
  });

  it("no longer accepts the bridge secret inside the JSON body", async () => {
    const remind = await postRemind(
      jsonRequest(
        "http://localhost/api/remind",
        JSON.stringify({ secret: "integration-bridge-secret" })
      )
    );
    expect(remind.status).toBe(401);

    const webhook = await postWebhook(
      jsonRequest(
        "http://localhost/api/webhook",
        JSON.stringify({
          chatId: "1@s.whatsapp.net",
          text: "hi",
          secret: "integration-bridge-secret",
        })
      )
    );
    expect(webhook.status).toBe(401);
  });

  it("authenticates before parsing the body", async () => {
    const res = await postWebhook(jsonRequest("http://localhost/api/webhook", "{not json"));
    expect(res.status).toBe(401);
  });

  it("revokes the session cookie on logout", async () => {
    const token = createSessionToken(OWNER);
    const cookie = `${SESSION_COOKIE_NAME}=${token}`;
    const status = () =>
      getDashboard(
        new NextRequest("http://localhost/api/dashboard?view=status", { headers: { cookie } })
      );

    expect((await status()).status).toBe(200);
    const logout = await postLogout(
      new NextRequest("http://localhost/api/auth/logout", { method: "POST", headers: { cookie } })
    );
    expect(logout.status).toBe(200);
    expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await status()).status).toBe(401);
  });

  it("keeps the cookie and answers 503 when the revocation can't be stored", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.example.test");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test-token");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("redis down")));
    try {
      const cookie = `${SESSION_COOKIE_NAME}=${createSessionToken(OWNER)}`;
      const logout = await postLogout(
        new NextRequest("http://localhost/api/auth/logout", { method: "POST", headers: { cookie } })
      );
      expect(logout.status).toBe(503);
      expect(logout.headers.get("set-cookie")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("stops reading a body as soon as it passes 64 KB, even without Content-Length", async () => {
    const encoder = new TextEncoder();
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(encoder.encode("x".repeat(16 * 1024)));
        if (pulled > 50) controller.close();
      },
    });
    // `duplex: "half"` is required by undici for streamed request bodies.
    const init = { method: "POST", body: stream, duplex: "half" as const };
    const req = new NextRequest("http://localhost/api/remind", init);
    expect(await readBodyText(req)).toBeNull();
    expect(pulled).toBeLessThan(10);
  });

  it("validates dashboard GET query parameters", async () => {
    const cookie = `${SESSION_COOKIE_NAME}=${createSessionToken(OWNER)}`;
    const bad = await getDashboard(
      new NextRequest("http://localhost/api/dashboard?chatHistory=__proto__", {
        headers: { cookie },
      })
    );
    expect(bad.status).toBe(400);
  });

  it("refuses push subscriptions to hosts outside the browser push services", async () => {
    const cookie = `${SESSION_COOKIE_NAME}=${createSessionToken(OWNER)}`;
    const res = await postPush(
      jsonRequest(
        "http://localhost/api/push",
        JSON.stringify({
          action: "subscribe",
          subscription: {
            endpoint: "https://169.254.169.254/latest/meta-data",
            keys: { p256dh: "p256dh-key-value", auth: "auth-key" },
          },
        }),
        { cookie }
      )
    );
    expect(res.status).toBe(400);
  });

  it("gives the same answer for unknown emails so the allowlist cannot be probed", async () => {
    const res = await postRequestOtp(
      jsonRequest(
        "http://localhost/api/auth/request-otp",
        JSON.stringify({ email: "stranger@example.com" }),
        { "x-forwarded-for": "203.0.113.50" }
      )
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; message: string; devMode?: boolean };
    expect(json.ok).toBe(true);
    expect(json.message).toMatch(/If this email is authorized/);
    expect(json.devMode).toBe(false);
  });
});
