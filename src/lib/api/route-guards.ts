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
 * Reads the raw body as text (needed for signature checks before parsing). Returns `null` as soon
 * as the body exceeds `maxBytes`: bytes are counted while streaming, so a chunked request without
 * `Content-Length` is never buffered past the cap.
 */
export async function readBodyText(
  req: NextRequest,
  maxBytes = MAX_JSON_BODY_BYTES
): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") || "0");
  if (declared > maxBytes) return null;
  if (!req.body) return "";

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf-8");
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
