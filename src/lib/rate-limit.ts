import { NextRequest } from "next/server";
import { isRedisConfigured, redisCommand } from "./store";

interface BucketEntry {
  count: number;
  resetAt: number;
}

const memoryBuckets = new Map<string, BucketEntry>();
const MAX_BUCKETS = 2000;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

export async function checkRateLimit(params: {
  bucket: string;
  identifier: string;
  limit: number;
  windowSeconds: number;
}): Promise<RateLimitResult> {
  const { bucket, identifier, limit, windowSeconds } = params;
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const cleanId = identifier.replace(/[^a-zA-Z0-9.:_-]/g, "_").slice(0, 120);
  const key = `ira:rl:${bucket}:${cleanId}`;

  if (isRedisConfigured()) {
    const count = await redisCommand<number>(["INCR", key]);
    if (typeof count === "number") {
      if (count === 1) {
        await redisCommand(["EXPIRE", key, windowSeconds]);
      }
      if (count > limit) {
        return {
          allowed: false,
          remaining: 0,
          retryAfterSeconds: windowSeconds,
        };
      }
      return {
        allowed: true,
        remaining: Math.max(0, limit - count),
        retryAfterSeconds: 0,
      };
    }
  }

  // In-memory sliding fallback for local dev & tests
  if (memoryBuckets.size > MAX_BUCKETS) {
    for (const [k, entry] of memoryBuckets.entries()) {
      if (entry.resetAt <= now) memoryBuckets.delete(k);
    }
  }

  const current = memoryBuckets.get(key);
  if (!current || current.resetAt <= now) {
    memoryBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: Math.max(0, limit - 1), retryAfterSeconds: 0 };
  }

  current.count += 1;
  if (current.count > limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }

  return {
    allowed: true,
    remaining: Math.max(0, limit - current.count),
    retryAfterSeconds: 0,
  };
}

export function resetMemoryRateLimitsForTest() {
  memoryBuckets.clear();
}
