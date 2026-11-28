import { NextRequest, NextResponse } from "next/server";
import { requestEmailOtp } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { requestOtpSchema } from "@/lib/validators";

export async function POST(req: NextRequest) {
  const rl = await checkRateLimit({
    bucket: "auth_request_otp",
    identifier: getClientIp(req),
    limit: 10,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Too many login attempts. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  try {
    const rawBody: unknown = await req.json().catch(() => null);
    const parsed = requestOtpSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          message: parsed.error.issues[0]?.message || "Please enter a valid email address.",
        },
        { status: 400 }
      );
    }

    const result = await requestEmailOtp(parsed.data.email);
    return NextResponse.json(
      { ok: result.ok, message: result.message, devMode: result.devMode },
      { status: result.status }
    );
  } catch (err) {
    logger.error("AuthAPI", "OTP request failed", err);
    return NextResponse.json(
      { ok: false, message: "Unable to process login request right now." },
      { status: 500 }
    );
  }
}
