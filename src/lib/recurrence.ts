import { RecurrenceRule } from "./types";

/** Next occurrence of a recurring reminder, computed in the configured IANA timezone. */

/**
 * Helper to inspect weekday (0=Sun..6=Sat) in configured IANA timezone (default Asia/Kolkata)
 */
function getLocalWeekday(date: Date, tz = process.env.TIMEZONE || "Asia/Kolkata"): number {
  const wd = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
  }).format(date);
  const map: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return map[wd] ?? date.getUTCDay();
}

/**
 * Computes the next trigger ISO timestamp for recurring reminders (`daily`, `weekdays`, `weekly`, `monthly`).
 * Fixes month-end rollover (Jan 31 -> Feb 28 instead of Mar 3) and honors configured TIMEZONE!
 */
export function computeNextRecurrenceISO(
  currentTriggerISO: string,
  recurrence: RecurrenceRule
): string | null {
  if (!recurrence || recurrence === "none") return null;

  const base = new Date(currentTriggerISO);
  if (Number.isNaN(base.getTime())) return null;

  const originalDay = base.getUTCDate();
  const next = new Date(base.getTime());
  const now = Date.now();
  const tz = process.env.TIMEZONE || "Asia/Kolkata";

  const advanceOnce = () => {
    switch (recurrence) {
      case "daily":
        next.setUTCDate(next.getUTCDate() + 1);
        break;
      case "weekdays":
        do {
          next.setUTCDate(next.getUTCDate() + 1);
          const day = getLocalWeekday(next, tz);
          if (day !== 0 && day !== 6) break;
        } while (true);
        break;
      case "weekly":
        next.setUTCDate(next.getUTCDate() + 7);
        break;
      case "monthly": {
        const targetYear = next.getUTCFullYear();
        const targetMonth = next.getUTCMonth() + 1;
        const maxDayInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
        next.setUTCDate(1);
        next.setUTCMonth(targetMonth);
        next.setUTCDate(Math.min(originalDay, maxDayInTargetMonth));
        break;
      }
      default:
        break;
    }
  };

  let guard = 0;
  do {
    advanceOnce();
    guard++;
  } while (next.getTime() <= now && guard < 366);

  return next.toISOString();
}
