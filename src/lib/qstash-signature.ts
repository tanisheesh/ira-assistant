import { z } from "zod";
import { hmacSha256Base64Url, sha256Base64Url, timingSafeEqualString } from "./crypto";

/**
 * Verifies the `Upstash-Signature` header QStash attaches to every delivery: an HS256 JWT signed
 * with the current or next signing key whose `body` claim is base64url(sha256(raw body)).
 * See https://upstash.com/docs/qstash/howto/signature
 */

const CLOCK_TOLERANCE_SECONDS = 60;

const claimsSchema = z.object({
  iss: z.literal("Upstash"),
  sub: z.string(),
  exp: z.number(),
  nbf: z.number(),
  body: z.string(),
});

export function getQStashSigningKeys(): string[] {
  return [process.env.QSTASH_CURRENT_SIGNING_KEY, process.env.QSTASH_NEXT_SIGNING_KEY]
    .map((k) => k?.trim() ?? "")
    .filter(Boolean);
}

function decodeSegment(segment: string): unknown {
  return JSON.parse(Buffer.from(segment, "base64url").toString("utf-8"));
}

/** Body hash is compared without base64 padding: QStash signs with standard padding stripped. */
function normalizeB64(value: string): string {
  return value.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** `/api/remind` callback URL that `scheduleQStashCallback` publishes to (null when not public). */
export function getRemindCallbackUrl(): string | null {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!appUrl || appUrl.includes("localhost") || appUrl.includes("127.0.0.1")) return null;
  return `${appUrl.replace(/\/$/, "")}/api/remind`;
}

function sameUrl(a: string, b: string): boolean {
  try {
    return new URL(a).href === new URL(b).href;
  } catch {
    return false; // a malformed `sub` claim can never match
  }
}

export interface QStashVerifyInput {
  signature: string | null;
  rawBody: string;
  /**
   * Exact destination URL this deployment publishes to. Signing keys are account-wide, so the
   * `sub` claim is what binds a token to this endpoint (not to another destination of the account).
   */
  expectedUrl: string | null;
  keys?: string[];
  nowSeconds?: number;
}

export function verifyQStashSignature(input: QStashVerifyInput): boolean {
  const keys = input.keys ?? getQStashSigningKeys();
  const token = input.signature?.trim();
  if (!token || keys.length === 0) return false;

  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [headerB64, payloadB64, signatureB64] = parts as [string, string, string];

  let header: unknown;
  let payload: unknown;
  try {
    header = decodeSegment(headerB64);
    payload = decodeSegment(payloadB64);
  } catch {
    return false; // malformed token segments are simply an invalid signature
  }
  if ((header as { alg?: unknown })?.alg !== "HS256") return false;

  const signingInput = `${headerB64}.${payloadB64}`;
  const signed = keys.some((key) =>
    timingSafeEqualString(signatureB64, hmacSha256Base64Url(key, signingInput))
  );
  if (!signed) return false;

  const claims = claimsSchema.safeParse(payload);
  if (!claims.success) return false;

  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (claims.data.exp + CLOCK_TOLERANCE_SECONDS < now) return false;
  if (claims.data.nbf - CLOCK_TOLERANCE_SECONDS > now) return false;

  if (!input.expectedUrl || !sameUrl(claims.data.sub, input.expectedUrl)) return false;

  return timingSafeEqualString(
    normalizeB64(claims.data.body),
    normalizeB64(sha256Base64Url(input.rawBody))
  );
}
