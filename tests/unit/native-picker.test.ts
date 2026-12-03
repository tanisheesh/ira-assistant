import { describe, expect, it, vi } from "vitest";
import { openNativePicker } from "@/lib/native-picker";

describe("openNativePicker", () => {
  it("opens the native picker when the browser supports it", () => {
    const input = { showPicker: vi.fn(), focus: vi.fn() };
    expect(openNativePicker(input)).toBe(true);
    expect(input.showPicker).toHaveBeenCalledOnce();
    expect(input.focus).not.toHaveBeenCalled();
  });

  it("focuses the input when showPicker is unavailable", () => {
    const input = { focus: vi.fn() };
    expect(openNativePicker(input)).toBe(false);
    expect(input.focus).toHaveBeenCalledOnce();
  });

  it("focuses the input when showPicker throws (no user gesture, cross-origin frame)", () => {
    const input = {
      showPicker: vi.fn(() => {
        throw new DOMException("not allowed", "NotAllowedError");
      }),
      focus: vi.fn(),
    };
    expect(openNativePicker(input)).toBe(false);
    expect(input.focus).toHaveBeenCalledOnce();
  });
});
