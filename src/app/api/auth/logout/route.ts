import { NextRequest, NextResponse } from "next/server";
import { getSessionCookieOptions, revokeSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";

/** Revokes the token server-side, then clears the cookie, so a copied cookie stops working too. */
export async function POST(req: NextRequest) {
  const revoked = await revokeSessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!revoked) {
    // Keep the cookie so the owner can retry: clearing it would hide a token that still works.
    return NextResponse.json(
      { ok: false, error: "Could not sign out on the server. Please try again." },
      { status: 503 }
    );
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set({ ...getSessionCookieOptions(), value: "", maxAge: 0 });
  return res;
}
