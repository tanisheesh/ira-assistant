import { createHmac, randomBytes } from "node:crypto";
import type { BrowserContext } from "@playwright/test";

/** Must match the webServer env in playwright.config.ts. */
const E2E_AUTH_SECRET = "e2e-auth-secret-for-playwright-only";
const E2E_OWNER = "owner@e2e.test";

/** Mirrors src/lib/auth-session.ts createSessionToken (base64url payload + HMAC-SHA256). */
function signSessionCookie(email: string): string {
  const now = Math.floor(Date.now() / 1000);
  const jti = randomBytes(12).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ email, iat: now, exp: now + 3600, jti })).toString(
    "base64url"
  );
  const sig = createHmac("sha256", E2E_AUTH_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

/** Signs the test owner into the dashboard for this browser context. */
export async function signInAsOwner(context: BrowserContext, baseURL: string): Promise<void> {
  await context.addCookies([
    { name: "ira_session", value: signSessionCookie(E2E_OWNER), url: baseURL },
  ]);
}
