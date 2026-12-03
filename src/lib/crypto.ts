import crypto from "crypto";

/** Constant-time string comparison (false for missing or different-length values). */
export function timingSafeEqualString(
  candidate: string | null | undefined,
  expected: string
): boolean {
  if (!candidate || !expected) return false;
  const a = Buffer.from(candidate, "utf-8");
  const b = Buffer.from(expected, "utf-8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function sha256Base64Url(value: string): string {
  return crypto.createHash("sha256").update(value).digest("base64url");
}

export function hmacSha256Base64Url(secret: string, value: string): string {
  return crypto.createHmac("sha256", secret).update(value).digest("base64url");
}
