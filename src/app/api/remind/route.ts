import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest, hasValidBridgeSecret } from "@/lib/auth";
import { fireReminderById, processDueReminders } from "@/lib/scheduler";

/**
 * Triggered by:
 * 1. Authenticated Owner Dashboard ("Fire Now" button)
 * 2. Upstash QStash / Worker with BRIDGE_SECRET
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      reminderId?: string;
      secret?: string;
    };

    const session = getSessionFromRequest(req);
    const bridgeOk = hasValidBridgeSecret(req, body.secret);
    if (!session && !bridgeOk) {
      return NextResponse.json(
        { ok: false, error: "Unauthorized" },
        { status: 401 }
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
    return NextResponse.json(
      { ok: false, error: String(err) },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  const session = getSessionFromRequest(req);
  const bridgeOk = hasValidBridgeSecret(req);
  if (!session && !bridgeOk) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized" },
      { status: 401 }
    );
  }

  try {
    const firedList = await processDueReminders();
    return NextResponse.json({
      ok: true,
      firedCount: firedList.length,
      fired: firedList,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: String(err) },
      { status: 500 }
    );
  }
}
