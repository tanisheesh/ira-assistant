import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { GET as getApiDocs } from "@/app/api-docs/route";
import { POST as postRequestOtp } from "@/app/api/auth/request-otp/route";
import { GET as getDashboard, PATCH as patchDashboard } from "@/app/api/dashboard/route";
import { GET as getHealth } from "@/app/api/health/route";
import { GET as getOpenApi } from "@/app/api/openapi.json/route";
import { GET as getRemind, POST as postRemind } from "@/app/api/remind/route";
import { POST as postWebhook } from "@/app/api/webhook/route";

describe("API routes integration contracts", () => {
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

  it("returns 400 on invalid request-otp payload", async () => {
    const res = await postRequestOtp(
      new NextRequest("http://localhost/api/auth/request-otp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "invalid-email" }),
      })
    );
    expect(res.status).toBe(400);
  });
});
