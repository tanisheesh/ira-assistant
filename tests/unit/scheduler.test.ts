import { describe, expect, it } from "vitest";
import { computeNextRecurrenceISO } from "@/lib/scheduler";

describe("scheduler recurrence computation", () => {
  it("returns null for non-recurring reminders", () => {
    expect(computeNextRecurrenceISO("2027-01-15T09:00:00.000Z", "none")).toBeNull();
  });

  it("advances daily and weekly reminders accurately", () => {
    expect(computeNextRecurrenceISO("2027-01-15T09:00:00.000Z", "daily")).toBe(
      "2027-01-16T09:00:00.000Z"
    );
    expect(computeNextRecurrenceISO("2027-01-15T09:00:00.000Z", "weekly")).toBe(
      "2027-01-22T09:00:00.000Z"
    );
  });

  it("clamps monthly rollovers cleanly (Jan 31 -> Feb 28 / Feb 29)", () => {
    const nonLeap = computeNextRecurrenceISO("2027-01-31T09:00:00.000Z", "monthly");
    expect(nonLeap).toBe("2027-02-28T09:00:00.000Z");

    const leap = computeNextRecurrenceISO("2028-01-31T09:00:00.000Z", "monthly");
    expect(leap).toBe("2028-02-29T09:00:00.000Z");
  });

  it("skips Saturday and Sunday for weekday recurrence", () => {
    // 2027-01-15 is a Friday (IST +05:30 -> 14:30 IST) -> next weekday is Monday Jan 18
    const nextWeekday = computeNextRecurrenceISO(
      "2027-01-15T09:00:00.000Z",
      "weekdays"
    );
    expect(nextWeekday).toBe("2027-01-18T09:00:00.000Z");
  });
});
