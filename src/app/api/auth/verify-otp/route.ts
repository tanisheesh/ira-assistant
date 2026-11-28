import { NextRequest, NextResponse } from "next/server";
import { getSessionCookieOptions, verifyEmailOtp } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { verifyOtpSchema } from "@/lib/validators";

export async function POST(req: NextRequest) {
  const rl = await checkRateLimit({
    bucket: "auth_verify_otp",
    identifier: getClientIp(req),
    limit: 15,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Too many verification attempts. Try again later." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  try {
    const rawBody: unknown = await req.json().catch(() => null);
    const parsed = verifyOtpSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          message: parsed.error.issues[0]?.message || "Email and 6-digit code are required.",
        },
        { status: 400 }
      );
    }

    const result = await verifyEmailOtp(parsed.data.email, parsed.data.code);
    if (!result.ok || !result.sessionToken) {
      return NextResponse.json({ ok: false, message: result.message }, { status: result.status });
    }

    const res = NextResponse.json({
      ok: true,
      email: result.email,
      message: result.message,
    });

    res.cookies.set({
      ...getSessionCookieOptions(),
      value: result.sessionToken,
    });

    return res;
  } catch (err) {
    logger.error("AuthAPI", "OTP verification failed", err);
    return NextResponse.json(
      { ok: false, message: "Unable to verify login code right now." },
      { status: 500 }
    );
  }
}
