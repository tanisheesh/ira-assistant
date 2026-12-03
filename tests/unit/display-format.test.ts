import { describe, expect, it } from "vitest";
import { clockTime, countOrUnknown, timeZoneLabel, UNKNOWN } from "@/lib/display-format";

describe("display-format", () => {
  it("prints counts and never invents a value for missing ones", () => {
    expect(countOrUnknown(0)).toBe("0");
    expect(countOrUnknown(150)).toBe("150");
    expect(countOrUnknown(undefined)).toBe(UNKNOWN);
    expect(countOrUnknown(null)).toBe(UNKNOWN);
    expect(countOrUnknown(Number.NaN)).toBe(UNKNOWN);
  });

  it("labels IANA zones and falls back to the id for unknown zones", () => {
    expect(timeZoneLabel("Asia/Kolkata", new Date("2026-12-04T00:00:00Z"))).toBe("IST");
    expect(timeZoneLabel("UTC")).toBe("UTC");
    expect(timeZoneLabel("Not/AZone")).toBe("Not/AZone");
  });

  it("formats a clock time in the zone and rejects bad timestamps", () => {
    expect(clockTime("2026-12-04T10:00:00.000Z", "Asia/Kolkata")).toBe("15:30");
    expect(clockTime(null, "Asia/Kolkata")).toBeNull();
    expect(clockTime("not-a-date", "Asia/Kolkata")).toBeNull();
  });
});
