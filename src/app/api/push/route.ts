import { NextRequest, NextResponse } from "next/server";
import { rateLimitedResponse, unauthorizedResponse } from "@/lib/api/route-guards";
import { getSessionFromRequest } from "@/lib/auth";
import { logger } from "@/lib/logger";
import {
  getVapidPublicKey,
  isPushConfigured,
  listPushSubscriptions,
  removePushSubscription,
  savePushSubscription,
  sendOwnerPushNotification,
} from "@/lib/push";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { pushActionSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return unauthorizedResponse();

  const subs = await listPushSubscriptions(true);
  return NextResponse.json({
    ok: true,
    configured: isPushConfigured(),
    publicKey: getVapidPublicKey(),
    subscriptionCount: subs.length,
  });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return unauthorizedResponse();

  const rl = await checkRateLimit({
    bucket: "push_post",
    identifier: session.email || getClientIp(req),
    limit: 30,
    windowSeconds: 60,
  });
  if (!rl.allowed) return rateLimitedResponse(rl);

  try {
    const rawBody: unknown = await req.json().catch(() => null);
    const parsed = pushActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message || "Invalid push payload" },
        { status: 400 }
      );
    }

    const data = parsed.data;
    if (data.action === "subscribe") {
      const next = await savePushSubscription({
        ...data.subscription,
        userAgent: req.headers.get("user-agent") || undefined,
      });
      return NextResponse.json({ ok: true, subscriptionCount: next.length });
    }

    if (data.action === "unsubscribe") {
      const removed = await removePushSubscription(data.endpoint);
      return NextResponse.json({ ok: true, removed });
    }

    const result = await sendOwnerPushNotification({
      title: "Ira Notifications Active",
      body: "Push alerts for reminders, Focus pings, and Introbot PRs are live on this device.",
      tag: "ira-test",
      url: "/",
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    logger.error("PushAPI", "POST /api/push failed", err);
    return NextResponse.json({ ok: false, error: "Push action failed" }, { status: 500 });
  }
}
