/** Pure state transitions for the 6-box OTP input on the sign-in screen. */

export const OTP_LENGTH = 6;

export interface OtpInputUpdate {
  digits: string[];
  /** Box to move focus to, or null to leave focus where it is. */
  focusIndex: number | null;
}

export function emptyOtpDigits(): string[] {
  return Array<string>(OTP_LENGTH).fill("");
}

/** Applies typed (or autofilled, multi-digit) text at `index`. Non-digits are ignored. */
export function applyOtpInput(
  digits: readonly string[],
  index: number,
  raw: string
): OtpInputUpdate {
  const clean = raw.replace(/\D/g, "");
  const next = [...digits];
  if (!clean) {
    next[index] = "";
    return { digits: next, focusIndex: null };
  }
  if (clean.length > 1) {
    for (let i = 0; i < OTP_LENGTH - index && i < clean.length; i++) {
      next[index + i] = clean[i];
    }
    return { digits: next, focusIndex: Math.min(index + clean.length, OTP_LENGTH - 1) };
  }
  next[index] = clean;
  return { digits: next, focusIndex: index < OTP_LENGTH - 1 ? index + 1 : null };
}

/** Fills every box from pasted text; null when the paste holds no digits. */
export function digitsFromPaste(text: string): OtpInputUpdate | null {
  const pasted = text.replace(/\D/g, "").slice(0, OTP_LENGTH);
  if (!pasted) return null;
  return {
    digits: Array.from({ length: OTP_LENGTH }, (_, idx) => pasted[idx] || ""),
    focusIndex: Math.min(pasted.length, OTP_LENGTH - 1),
  };
}
