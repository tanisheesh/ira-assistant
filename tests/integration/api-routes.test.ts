import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getApiDocs } from "@/app/api-docs/route";
import { POST as postRequestOtp } from "@/app/api/auth/request-otp/route";
import { GET as getDashboard, PATCH as patchDashboard } from "@/app/api/dashboard/route";
import { GET as getHealth } from "@/app/api/health/route";
import { GET as getOpenApi } from "@/app/api/openapi.json/route";
import { GET as getRemind, POST as postRemind } from "@/app/api/remind/route";
import { POST as postWebhook } from "@/app/api/webhook/route";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import { resetMemoryRateLimitsForTest } from "@/lib/rate-limit";

describe("API routes integration contracts", () => {
  const prevAuthSecret = process.env.AUTH_SECRET;
  const prevBridgeSecret = process.env.BRIDGE_SECRET;
  const prevAllowed = process.env.DASHBOARD_ALLOWED_EMAILS;

  beforeEach(() => {
    resetMemoryRateLimitsForTest();
  });

  afterEach(() => {
    if (prevAuthSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = prevAuthSecret;
    if (prevBridgeSecret === undefined) delete process.env.BRIDGE_SECRET;
    else process.env.BRIDGE_SECRET = prevBridgeSecret;
    if (prevAllowed === undefined) delete process.env.DASHBOARD_ALLOWED_EMAILS;
    else process.env.DASHBOARD_ALLOWED_EMAILS = prevAllowed;
  });

  it("GET /api/health returns 200 ok with no-store cache headers", async () => {
    const res = await getHealth();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const json = (await res.json()) as {
      status: string;
      service: string;
      checks: Record<string, string>;
    };
    expect(json.status).toBe("ok");
    expect(json.service).toBe("ira-assistant");
    expect(json.checks.app).toBe("ok");
  });

  it("GET /api/openapi.json and /api-docs serve valid OpenAPI 3.1 + Scalar docs", async () => {
    const specRes = getOpenApi();
    expect(specRes.status).toBe(200);
    const spec = (await specRes.json()) as {
      openapi: string;
      paths: Record<string, unknown>;
    };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/api/health"]).toBeDefined();

    const docsRes = getApiDocs();
    expect(docsRes.status).toBe(200);
    const html = await docsRes.text();
    expect(html).toContain("/api/openapi.json");
    expect(html).toContain("@scalar/api-reference");
  });

  it("protects private routes with 401 when unauthenticated", async () => {
    const dashGet = await getDashboard(new NextRequest("http://localhost/api/dashboard"));
    expect(dashGet.status).toBe(401);

    const dashPatch = await patchDashboard(
      new NextRequest("http://localhost/api/dashboard", {
        method: "PATCH",
        body: JSON.stringify({ type: "toggle_pause" }),
      })
    );
    expect(dashPatch.status).toBe(401);

    const remGet = await getRemind(new NextRequest("http://localhost/api/remind"));
    expect(remGet.status).toBe(401);

    const remPost = await postRemind(
      new NextRequest("http://localhost/api/remind", {
        method: "POST",
        body: JSON.stringify({}),
      })
    );
    expect(remPost.status).toBe(401);

    const webhookPost = await postWebhook(
      new NextRequest("http://localhost/api/webhook", {
        method: "POST",
        body: JSON.stringify({ chatId: "test@g.us", text: "Ira status" }),
      })
    );
    expect(webhookPost.status).toBe(401);
  });

  it("allows authenticated dashboard GET/PATCH and rejects unknown PATCH actions with 400", async () => {
    process.env.AUTH_SECRET = "integration-test-secret-001";
    process.env.DASHBOARD_ALLOWED_EMAILS = "owner@example.com";
    const token = createSessionToken("owner@example.com");

    const okGet = await getDashboard(
      new NextRequest("http://localhost/api/dashboard", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      })
    );
    expect(okGet.status).toBe(200);

    const backupRes = await getDashboard(
      new NextRequest("http://localhost/api/dashboard?export=backup", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
      })
    );
    expect(backupRes.status).toBe(200);
    expect(backupRes.headers.get("content-disposition")).toContain("ira-backup-");
    const backupJson = (await backupRes.json()) as { service: string; memories: unknown[] };
    expect(backupJson.service).toBe("ira-assistant");
    expect(Array.isArray(backupJson.memories)).toBe(true);

    const okPatch = await patchDashboard(
      new NextRequest("http://localhost/api/dashboard", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${token}`,
        },
        body: JSON.stringify({ type: "toggle_pause", payload: { paused: false } }),
      })
    );
    expect(okPatch.status).toBe(200);

    const badPatch = await patchDashboard(
      new NextRequest("http://localhost/api/dashboard", {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          cookie: `${SESSION_COOKIE_NAME}=${token}`,
        },
        body: JSON.stringify({ type: "invalid_action" }),
      })
    );
    expect(badPatch.status).toBe(400);
  });

  it("validates authorized webhook and remind requests cleanly", async () => {
    process.env.BRIDGE_SECRET = "integration-bridge-secret";

    const badWebhook = await postWebhook(
      new NextRequest("http://localhost/api/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-bridge-secret": "integration-bridge-secret",
        },
        body: JSON.stringify({ chatId: "", text: "" }),
      })
    );
    expect(badWebhook.status).toBe(400);

    const okRemind = await postRemind(
      new NextRequest("http://localhost/api/remind", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-bridge-secret": "integration-bridge-secret",
        },
        body: JSON.stringify({}),
      })
    );
    expect(okRemind.status).toBe(200);
  });

  it("returns 400 on invalid request-otp payload and 429 when rate limited", async () => {
    const res = await postRequestOtp(
      new NextRequest("http://localhost/api/auth/request-otp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "203.0.113.10",
        },
        body: JSON.stringify({ email: "invalid-email" }),
      })
    );
    expect(res.status).toBe(400);

    let lastStatus = 400;
    for (let i = 0; i < 11; i++) {
      const r = await postRequestOtp(
        new NextRequest("http://localhost/api/auth/request-otp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "203.0.113.99",
          },
          body: JSON.stringify({ email: "invalid" }),
        })
      );
      lastStatus = r.status;
    }
    expect(lastStatus).toBe(429);
  });

  it("persists Ask Ira messages under stable ids that the history endpoint returns", async () => {
    process.env.AUTH_SECRET = "integration-auth-secret";
    process.env.DASHBOARD_ALLOWED_EMAILS = "owner@example.com";
    const cookie = `${SESSION_COOKIE_NAME}=${createSessionToken("owner@example.com")}`;
    const clientId = "client-uuid-1234";

    const res = await postWebhook(
      new NextRequest("http://localhost/api/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          messageId: clientId,
          chatId: "web_console@local",
          chatName: "Private Command",
          isGroup: false,
          fromMe: true,
          text: "help",
          simulateOnly: true,
        }),
      })
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      triggerHistoryId?: string;
      replyHistoryId?: string;
      replyDisplayText?: string;
    };
    expect(json.triggerHistoryId).toBe(clientId);
    expect(json.replyHistoryId).toBe(`${clientId}:reply`);
    expect(json.replyDisplayText).toBeTruthy();
    expect(json.replyDisplayText).not.toContain("> Message from");

    const history = await getDashboard(
      new NextRequest("http://localhost/api/dashboard?chatHistory=web_console%40local", {
        headers: { cookie },
      })
    );
    const hist = (await history.json()) as {
      messages: Array<{ messageId?: string; text: string }>;
    };
    const ids = hist.messages.map((m) => m.messageId);
    expect(ids).toContain(clientId);
    expect(ids).toContain(`${clientId}:reply`);
    const reply = hist.messages.find((m) => m.messageId === `${clientId}:reply`);
    expect(reply?.text).toBe(json.replyDisplayText);
  });

  it("serves a lightweight connection status view for fast QR polling", async () => {
    process.env.AUTH_SECRET = "integration-auth-secret";
    process.env.DASHBOARD_ALLOWED_EMAILS = "owner@example.com";
    const cookie = `${SESSION_COOKIE_NAME}=${createSessionToken("owner@example.com")}`;

    const res = await getDashboard(
      new NextRequest("http://localhost/api/dashboard?view=status", { headers: { cookie } })
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.ok).toBe(true);
    expect(json.workerStatus).toBeDefined();
    expect(json.historySync).toBeDefined();
    expect(json.reminders).toBeUndefined();
  });
});
