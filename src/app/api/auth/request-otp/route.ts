import { NextRequest, NextResponse } from "next/server";
import { requestEmailOtp } from "@/lib/auth";
import { requestOtpSchema } from "@/lib/validators";

export async function POST(req: NextRequest) {
  try {
    const rawBody: unknown = await req.json().catch(() => null);
    const parsed = requestOtpSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          message:
            parsed.error.issues[0]?.message ||
            "Please enter a valid email address.",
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
    return NextResponse.json(
      { ok: false, message: String(err) },
      { status: 500 }
    );
  }
}
