import { NextRequest, NextResponse } from "next/server";
import { RateLimitResult } from "../rate-limit";

export const MAX_JSON_BODY_BYTES = 64 * 1024;

export function unauthorizedResponse(message = "Unauthorized") {
  return NextResponse.json({ ok: false, error: message }, { status: 401 });
}

export function rateLimitedResponse(rl: RateLimitResult) {
  return NextResponse.json(
    { ok: false, error: "Rate limit exceeded" },
    { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
  );
}

export function badRequestResponse(message: string) {
  return NextResponse.json({ ok: false, error: message }, { status: 400 });
}

/**
 * Reads the raw body as text (needed for signature checks before parsing). Returns `null` when the
 * body is larger than `maxBytes`.
 */
export async function readBodyText(
  req: NextRequest,
  maxBytes = MAX_JSON_BODY_BYTES
): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") || "0");
  if (declared > maxBytes) return null;
  const text = await req.text();
  return Buffer.byteLength(text, "utf-8") > maxBytes ? null : text;
}

/** Parses JSON text; empty or malformed bodies become `undefined` so Zod reports the error. */
export function parseJsonBody(text: string): unknown {
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined; // Zod's safeParse turns this into a 400 with a readable message
  }
}
