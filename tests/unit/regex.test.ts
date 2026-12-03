import { describe, expect, it } from "vitest";
import { escapeRegExp } from "@/lib/regex";

describe("escapeRegExp", () => {
  it("makes every metacharacter match literally", () => {
    const tricky = "a.b*c+d?e^f$g{h}i(j)k|l[m]n\o";
    expect(new RegExp(`^${escapeRegExp(tricky)}$`).test(tricky)).toBe(true);
    expect(new RegExp(escapeRegExp("a.b")).test("axb")).toBe(false);
  });

  it("leaves plain text and empty strings unchanged", () => {
    expect(escapeRegExp("Ira")).toBe("Ira");
    expect(escapeRegExp("")).toBe("");
  });
});
