import { describe, expect, it } from "vitest";
import { applyOtpInput, digitsFromPaste, emptyOtpDigits, OTP_LENGTH } from "@/lib/otp-input";

describe("OTP input transitions", () => {
  it("starts with six empty boxes", () => {
    expect(emptyOtpDigits()).toEqual(["", "", "", "", "", ""]);
    expect(OTP_LENGTH).toBe(6);
  });

  it("types one digit and advances focus, but not past the last box", () => {
    expect(applyOtpInput(emptyOtpDigits(), 0, "4")).toEqual({
      digits: ["4", "", "", "", "", ""],
      focusIndex: 1,
    });
    expect(applyOtpInput(emptyOtpDigits(), 5, "9").focusIndex).toBeNull();
  });

  it("clears a box on delete or non-digit input without moving focus", () => {
    const start = ["1", "2", "3", "", "", ""];
    expect(applyOtpInput(start, 1, "")).toEqual({
      digits: ["1", "", "3", "", "", ""],
      focusIndex: null,
    });
    expect(applyOtpInput(start, 2, "x").digits[2]).toBe("");
  });

  it("spreads autofilled codes forward and drops overflow", () => {
    expect(applyOtpInput(emptyOtpDigits(), 2, "98765")).toEqual({
      digits: ["", "", "9", "8", "7", "6"],
      focusIndex: 5,
    });
  });

  it("fills all boxes from a paste and ignores pastes without digits", () => {
    expect(digitsFromPaste("code: 12-34")).toEqual({
      digits: ["1", "2", "3", "4", "", ""],
      focusIndex: 4,
    });
    expect(digitsFromPaste("1234567")?.digits).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(digitsFromPaste("abc")).toBeNull();
  });
});
