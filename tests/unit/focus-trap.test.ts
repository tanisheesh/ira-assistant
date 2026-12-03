import { describe, expect, it } from "vitest";
import { wrapFocusIndex } from "@/lib/focus-trap";

describe("wrapFocusIndex", () => {
  it("wraps Tab from the last element to the first", () => {
    expect(wrapFocusIndex(2, 3, false)).toBe(0);
  });

  it("wraps Shift+Tab from the first element to the last", () => {
    expect(wrapFocusIndex(0, 3, true)).toBe(2);
  });

  it("lets the browser handle moves that stay inside", () => {
    expect(wrapFocusIndex(0, 3, false)).toBeNull();
    expect(wrapFocusIndex(2, 3, true)).toBeNull();
  });

  it("pulls focus back in when it escaped the dialog", () => {
    expect(wrapFocusIndex(-1, 3, false)).toBe(0);
    expect(wrapFocusIndex(-1, 3, true)).toBe(2);
  });

  it("does nothing when the dialog has no focusable elements", () => {
    expect(wrapFocusIndex(-1, 0, false)).toBeNull();
  });
});
