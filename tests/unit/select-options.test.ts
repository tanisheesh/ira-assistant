import { describe, expect, it } from "vitest";
import { findOptionValue, SelectOption } from "@/lib/select-options";

const OPTIONS: SelectOption<"daily" | "weekly">[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
];

describe("findOptionValue", () => {
  it("returns the matching union member", () => {
    expect(findOptionValue(OPTIONS, "weekly")).toBe("weekly");
  });

  it("rejects values that are not offered, including near misses", () => {
    expect(findOptionValue(OPTIONS, "monthly")).toBeUndefined();
    expect(findOptionValue(OPTIONS, "Daily")).toBeUndefined();
    expect(findOptionValue(OPTIONS, "")).toBeUndefined();
  });
});
