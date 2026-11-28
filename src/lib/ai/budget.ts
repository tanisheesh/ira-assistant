import { logger } from "../logger";
import { isRedisConfigured, redisCommand } from "../store";

const memoryPaidCounts = new Map<string, number>();

function getTodayDateKey(): string {
  const tz = process.env.TIMEZONE || "Asia/Kolkata";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function getDailyPaidCallLimit(): number {
  const raw = process.env.AI_DAILY_PAID_LIMIT;
  if (raw === undefined || raw === "") return 45;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 45;
}

export async function getPaidAiUsageToday(): Promise<{ used: number; limit: number }> {
  const limit = getDailyPaidCallLimit();
  const dateKey = getTodayDateKey();
  const redisKey = `ira:ai:paid:count:${dateKey}`;

  if (isRedisConfigured()) {
    const raw = await redisCommand<string | number>(["GET", redisKey]);
    const used = raw !== null ? Number(raw) || 0 : 0;
    return { used, limit };
  }

  return { used: memoryPaidCounts.get(dateKey) || 0, limit };
}

/**
 * Atomically checks and reserves 1 daily paid LLM call slot.
 * Once `AI_DAILY_PAID_LIMIT` is reached, returns `false` so Ira seamlessly
 * falls back to free Groq with zero surprise bills.
 */
export async function reservePaidCallSlot(): Promise<boolean> {
  const limit = getDailyPaidCallLimit();
  if (limit <= 0) return false;

  const dateKey = getTodayDateKey();
  const redisKey = `ira:ai:paid:count:${dateKey}`;

  if (isRedisConfigured()) {
    const count = await redisCommand<number>(["INCR", redisKey]);
    if (typeof count === "number") {
      if (count === 1) {
        await redisCommand(["EXPIRE", redisKey, 36 * 3600]);
      }
      if (count > limit) {
        logger.warn("IraAI", "Daily paid AI call cap reached; falling back to free Groq", {
          count,
          limit,
        });
        return false;
      }
      return true;
    }
  }

  const next = (memoryPaidCounts.get(dateKey) || 0) + 1;
  memoryPaidCounts.set(dateKey, next);
  return next <= limit;
}

export function resetPaidCallCounterForTest() {
  memoryPaidCounts.clear();
}
