import { NextRequest, NextResponse } from "next/server";
import {
  badRequestResponse,
  parseJsonBody,
  rateLimitedResponse,
  readBodyText,
  unauthorizedResponse,
} from "@/lib/api/route-guards";
import { getSessionFromRequest, hasValidBridgeSecret } from "@/lib/auth";
import { logger } from "@/lib/logger";
import {
  getQStashSigningKeys,
  getRemindCallbackUrl,
  verifyQStashSignature,
} from "@/lib/qstash-signature";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { fireReminderById, processDueReminders } from "@/lib/scheduler";
import { remindRequestSchema } from "@/lib/validators";

/**
 * Triggered by:
 * 1. Authenticated Owner Dashboard ("Send now" button) — session cookie
 * 2. Upstash QStash scheduled callback — verified `Upstash-Signature` over the raw body
 * 3. Server-to-server callers — `BRIDGE_SECRET` in a header (never in the body)
 *
 * Auth runs on the raw body BEFORE any JSON parsing.
 */
function hasValidQStashSignature(req: NextRequest, rawBody: string): boolean {
  const signature = req.headers.get("upstash-signature");
  if (!signature) return false;
  if (getQStashSigningKeys().length === 0) {
    logger.error("RemindAPI", "QStash call rejected: QSTASH_*_SIGNING_KEY not configured");
    return false;
  }
  return verifyQStashSignature({ signature, rawBody, expectedUrl: getRemindCallbackUrl() });
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await readBodyText(req);
    if (rawBody === null) return badRequestResponse("Request body too large");

    const session = await getSessionFromRequest(req);
    const authorized =
      Boolean(session) || hasValidBridgeSecret(req) || hasValidQStashSignature(req, rawBody);
    if (!authorized) return unauthorizedResponse();

    const parsed = remindRequestSchema.safeParse(parseJsonBody(rawBody) ?? {});
    if (!parsed.success) {
      return badRequestResponse(parsed.error.issues[0]?.message || "Invalid request body");
    }
    const body = parsed.data;

    const rl = await checkRateLimit({
      bucket: "remind_post",
      identifier: session?.email || getClientIp(req),
      limit: 30,
      windowSeconds: 60,
    });
    if (!rl.allowed) return rateLimitedResponse(rl);

    if (body.reminderId) {
      const result = await fireReminderById(body.reminderId);
      return NextResponse.json({
        ok: true,
        fired: result.fired,
        reminder: result.reminder,
      });
    }

    const firedList = await processDueReminders();
    return NextResponse.json({
      ok: true,
      firedCount: firedList.length,
      fired: firedList,
    });
  } catch (err) {
    logger.error("RemindAPI", "POST remind failed", err);
    return NextResponse.json(
      { ok: false, error: "Failed to process reminder request" },
      { status: 500 }
    );
  }
}

/** Catch-up sweep for due reminders (owner session or bridge secret). Rate limited: it fires sends. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session && !hasValidBridgeSecret(req)) return unauthorizedResponse();

  const rl = await checkRateLimit({
    bucket: "remind_get",
    identifier: session?.email || getClientIp(req),
    limit: 6,
    windowSeconds: 60,
  });
  if (!rl.allowed) return rateLimitedResponse(rl);

  try {
    const firedList = await processDueReminders();
    return NextResponse.json({
      ok: true,
      firedCount: firedList.length,
      fired: firedList,
    });
  } catch (err) {
    logger.error("RemindAPI", "GET remind failed", err);
    return NextResponse.json(
      { ok: false, error: "Failed to process due reminders" },
      { status: 500 }
    );
  }
}
