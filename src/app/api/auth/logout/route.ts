import { NextRequest, NextResponse } from "next/server";
import { getSessionCookieOptions, revokeSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";
import { logger } from "@/lib/logger";

/** Clears the cookie and revokes the token server-side, so a copied cookie stops working too. */
export async function POST(req: NextRequest) {
  try {
    await revokeSessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  } catch (err) {
    logger.warn("IraAuth", "Session revocation failed during logout", { err: String(err) });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set({ ...getSessionCookieOptions(), value: "", maxAge: 0 });
  return res;
}
