import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest, hasValidBridgeSecret } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { fireReminderById, processDueReminders } from "@/lib/scheduler";
import { remindRequestSchema } from "@/lib/validators";

/**
 * Triggered by:
 * 1. Authenticated Owner Dashboard ("Send now" button)
 * 2. Upstash QStash / Worker with BRIDGE_SECRET
 */
export async function POST(req: NextRequest) {
  try {
    const rawBody: unknown = await req.json().catch(() => ({}));
    const parsed = remindRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: parsed.error.issues[0]?.message || "Invalid request body",
        },
        { status: 400 }
      );
    }

    const body = parsed.data;
    const session = getSessionFromRequest(req);
    const bridgeOk = hasValidBridgeSecret(req, body.secret);
    if (!session && !bridgeOk) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const rl = await checkRateLimit({
      bucket: "remind_post",
      identifier: session?.email || getClientIp(req),
      limit: 30,
      windowSeconds: 60,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { ok: false, error: "Rate limit exceeded" },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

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

export async function GET(req: NextRequest) {
  const session = getSessionFromRequest(req);
  const bridgeOk = hasValidBridgeSecret(req);
  if (!session && !bridgeOk) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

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
