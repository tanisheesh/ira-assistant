import { NextResponse } from "next/server";
import { isRedisConfigured, redisCommand } from "@/lib/store";

export const dynamic = "force-dynamic";

const startedAt = Date.now();

type CheckResult = "ok" | "error";

async function runHealthChecks(): Promise<Record<string, CheckResult>> {
  const checks: Record<string, CheckResult> = {
    app: "ok",
  };

  if (isRedisConfigured()) {
    try {
      const pong = await Promise.race([
        redisCommand<string>(["PING"]),
        new Promise<null>((_, reject) =>
          setTimeout(() => reject(new Error("timeout")), 2000)
        ),
      ]);
      checks.redis = pong === "PONG" ? "ok" : "error";
    } catch {
      checks.redis = "error";
    }
  }

  return checks;
}

export async function GET() {
  const checks = await runHealthChecks();
  const isHealthy = Object.values(checks).every((state) => state === "ok");

  return NextResponse.json(
    {
      status: isHealthy ? "ok" : "degraded",
      service: "ira-assistant",
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      timestamp: new Date().toISOString(),
      checks,
    },
    {
      status: isHealthy ? 200 : 503,
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    }
  );
}
