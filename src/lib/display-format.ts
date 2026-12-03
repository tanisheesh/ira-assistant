/** Small, pure display helpers for dashboard telemetry (client-safe). */

/** Placeholder for a value the server did not report (never a made-up number). */
export const UNKNOWN = "—";

/** `n` or the placeholder when the value is missing or not finite. */
export function countOrUnknown(n: number | null | undefined): string {
  return typeof n === "number" && Number.isFinite(n) ? String(n) : UNKNOWN;
}

/** Short zone name for an IANA time zone (`Asia/Kolkata` → `IST`); falls back to the id. */
export function timeZoneLabel(timeZone: string, at: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat("en-IN", { timeZone, timeZoneName: "short" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName");
    return part?.value || timeZone;
  } catch (err) {
    if (err instanceof RangeError) return timeZone;
    throw err;
  }
}

/** `HH:MM` (24h) in the given zone, or null for a missing/invalid ISO timestamp. */
export function clockTime(iso: string | null | undefined, timeZone: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}
