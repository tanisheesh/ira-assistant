import crypto from "crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getMe } from "@/app/api/auth/me/route";
import { POST as postRequestOtp } from "@/app/api/auth/request-otp/route";
import { POST as postVerifyOtp } from "@/app/api/auth/verify-otp/route";
import { PATCH as patchDashboard } from "@/app/api/dashboard/route";
import { GET as getPush, POST as postPush } from "@/app/api/push/route";
import { POST as postWebhook } from "@/app/api/webhook/route";
import {
  createSessionToken,
  resetSessionRevocationsForTest,
  SESSION_COOKIE_NAME,
} from "@/lib/auth";
import { resetMemoryRateLimitsForTest } from "@/lib/rate-limit";

const OWNER = "owner@example.com";
const BRIDGE = "integration-bridge-secret";
const CODE = 482913;
const FCM_ENDPOINT = "https://fcm.googleapis.com/fcm/send/integration-device";

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const ownerCookie = () => ({ cookie: `${SESSION_COOKIE_NAME}=${createSessionToken(OWNER)}` });

describe("auth, push and rate-limited routes", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", "integration-auth-secret");
    vi.stubEnv("BRIDGE_SECRET", BRIDGE);
    vi.stubEnv("DASHBOARD_ALLOWED_EMAILS", OWNER);
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    vi.stubEnv("SMTP_USER", "");
    vi.stubEnv("SMTP_PASS", "");
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
    vi.stubEnv("VAPID_PUBLIC_KEY", "");
    vi.spyOn(crypto, "randomInt").mockImplementation((() => CODE) as typeof crypto.randomInt);
    resetMemoryRateLimitsForTest();
    resetSessionRevocationsForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("logs in with an emailed code and the session cookie authenticates /api/auth/me", async () => {
    const anonymous = await getMe(new NextRequest("http://localhost/api/auth/me"));
    expect(await anonymous.json()).toMatchObject({ authenticated: false });

    const requested = await postRequestOtp(
      post("http://localhost/api/auth/request-otp", { email: OWNER })
    );
    expect(requested.status).toBe(200);

    const verified = await postVerifyOtp(
      post("http://localhost/api/auth/verify-otp", { email: OWNER, code: String(CODE) })
    );
    expect(verified.status).toBe(200);
    expect(await verified.json()).toMatchObject({ ok: true, email: OWNER });
    const cookie = verified.cookies.get(SESSION_COOKIE_NAME);
    expect(cookie?.value).toBeTruthy();
    expect(cookie?.httpOnly).toBe(true);

    const me = await getMe(
      new NextRequest("http://localhost/api/auth/me", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${cookie?.value}` },
      })
    );
    expect(await me.json()).toMatchObject({ authenticated: true, email: OWNER });

    // Single use: the same code cannot mint a second session.
    const replay = await postVerifyOtp(
      post("http://localhost/api/auth/verify-otp", { email: OWNER, code: String(CODE) })
    );
    expect(replay.status).toBe(401);
  });

  it("rejects malformed verify bodies with 400 and rate limits guessing with 429", async () => {
    const bad = await postVerifyOtp(post("http://localhost/api/auth/verify-otp", { email: OWNER }));
    expect(bad.status).toBe(400);

    const statuses: number[] = [];
    for (let i = 0; i < 16; i++) {
      const res = await postVerifyOtp(
        post(
          "http://localhost/api/auth/verify-otp",
          { email: OWNER, code: "000000" },
          { "x-real-ip": "203.0.113.9" }
        )
      );
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 15).every((s) => s === 401)).toBe(true);
    expect(statuses[15]).toBe(429);
  });

  it("reports push status and stores, counts and removes a subscription for the owner", async () => {
    expect((await getPush(new NextRequest("http://localhost/api/push"))).status).toBe(401);

    const status = await getPush(
      new NextRequest("http://localhost/api/push", { headers: ownerCookie() })
    );
    expect(await status.json()).toMatchObject({ ok: true, configured: false, publicKey: null });

    const subscription = {
      endpoint: FCM_ENDPOINT,
      expirationTime: null,
      // Shape-valid throwaway keys generated per run (nothing is ever sent to the endpoint).
      keys: {
        p256dh: crypto.randomBytes(65).toString("base64url"),
        auth: crypto.randomBytes(16).toString("base64url"),
      },
    };
    const saved = await postPush(
      post("http://localhost/api/push", { action: "subscribe", subscription }, ownerCookie())
    );
    expect(saved.status).toBe(200);
    expect((await saved.json()).subscriptionCount).toBeGreaterThanOrEqual(1);

    const test = await postPush(
      post("http://localhost/api/push", { action: "test" }, ownerCookie())
    );
    expect(await test.json()).toMatchObject({ ok: true, sent: 0 });

    const removed = await postPush(
      post(
        "http://localhost/api/push",
        { action: "unsubscribe", endpoint: FCM_ENDPOINT },
        ownerCookie()
      )
    );
    expect(await removed.json()).toMatchObject({ ok: true, removed: 1 });
  });

  it("rejects an unknown push action with 400", async () => {
    const res = await postPush(
      post("http://localhost/api/push", { action: "explode" }, ownerCookie())
    );
    expect(res.status).toBe(400);
  });

  it("answers 429 with Retry-After once the webhook limit is spent", async () => {
    let last: Response | null = null;
    for (let i = 0; i < 31; i++) {
      last = await postWebhook(
        post(
          "http://localhost/api/webhook",
          {},
          { "x-bridge-secret": BRIDGE, "x-real-ip": "203.0.113.20" }
        )
      );
    }
    expect(last?.status).toBe(429);
    expect(Number(last?.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("answers 429 once the dashboard PATCH limit is spent", async () => {
    const headers = { ...ownerCookie(), "x-real-ip": "203.0.113.30" };
    let last: Response | null = null;
    for (let i = 0; i < 61; i++) {
      last = await patchDashboard(
        new NextRequest("http://localhost/api/dashboard", {
          method: "PATCH",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify({ type: "not_a_real_action" }),
        })
      );
    }
    expect(last?.status).toBe(429);
  });
});
