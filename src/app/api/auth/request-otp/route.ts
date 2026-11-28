import { NextRequest, NextResponse } from "next/server";
import { requestEmailOtp } from "@/lib/auth";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { email?: string };
    if (!body.email || typeof body.email !== "string") {
      return NextResponse.json(
        { ok: false, message: "Please enter your email address." },
        { status: 400 }
      );
    }

    const result = await requestEmailOtp(body.email);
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
