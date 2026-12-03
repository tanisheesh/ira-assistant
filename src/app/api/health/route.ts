import { NextResponse } from "next/server";
import { isRedisConfigured, redisCommand } from "@/lib/store";

export const dynamic = "force-dynamic";

const startedAt = Date.now();

type CheckResult = "ok" | "error";
const REDIS_PING_TIMEOUT_MS = 2000;

/** Pings Redis with a deadline; the timer is always cleared so it never outlives the request. */
async function pingRedis(): Promise<CheckResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), REDIS_PING_TIMEOUT_MS);
  });
  try {
    const pong = await Promise.race([redisCommand<string>(["PING"]), timeout]);
    return pong === "PONG" ? "ok" : "error";
  } finally {
    clearTimeout(timer);
  }
}

async function runHealthChecks(): Promise<Record<string, CheckResult>> {
  const checks: Record<string, CheckResult> = {
    app: "ok",
  };

  if (isRedisConfigured()) {
    // redisCommand logs and returns null on failure, so a thrown error can't hide here.
    checks.redis = await pingRedis();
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
