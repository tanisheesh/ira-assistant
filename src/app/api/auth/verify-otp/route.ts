import { NextRequest, NextResponse } from "next/server";
import { getSessionCookieOptions, verifyEmailOtp } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      email?: string;
      code?: string;
    };
    if (!body.email || !body.code) {
      return NextResponse.json(
        { ok: false, message: "Email and 6-digit code are required." },
        { status: 400 }
      );
    }

    const result = await verifyEmailOtp(body.email, body.code);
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
