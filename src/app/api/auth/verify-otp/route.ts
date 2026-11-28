import { NextRequest, NextResponse } from "next/server";
import { getSessionCookieOptions, verifyEmailOtp } from "@/lib/auth";
import { verifyOtpSchema } from "@/lib/validators";

export async function POST(req: NextRequest) {
  try {
    const rawBody: unknown = await req.json().catch(() => null);
    const parsed = verifyOtpSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          message:
            parsed.error.issues[0]?.message ||
            "Email and 6-digit code are required.",
        },
        { status: 400 }
      );
    }

    const result = await verifyEmailOtp(parsed.data.email, parsed.data.code);
    if (!result.ok || !result.sessionToken) {
      return NextResponse.json(
        { ok: false, message: result.message },
        { status: result.status }
      );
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
    return NextResponse.json(
      { ok: false, message: String(err) },
      { status: 500 }
    );
  }
}
