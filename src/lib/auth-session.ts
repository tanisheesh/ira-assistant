import crypto from "crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { hmacSha256Base64Url, sha256Hex, timingSafeEqualString } from "./crypto";
import { logger } from "./logger";
import { isRedisConfigured, redisExec } from "./store";

export const SESSION_COOKIE_NAME = "ira_session";
export const SESSION_TTL_SECONDS = 30 * 24 * 3600; // 30 days
/**
 * How long one serverless instance trusts a "not revoked" answer before asking Redis again. Bounds
 * how long a logged-out cookie can still work on another warm instance (~1 Redis GET/min/instance).
 */
/** How long one instance trusts a "not revoked" answer before asking Redis again (logout on another instance). */
const NOT_REVOKED_CACHE_MS = 5_000;
const REVOKED_KEY_PREFIX = "ira:auth:revoked:v1:";

const sessionPayloadSchema = z.object({
  email: z.string().min(3),
  iat: z.number().int(),
  exp: z.number().int(),
  /** Unique per token. Optional so sessions issued before revocation shipped stay valid. */
  jti: z.string().min(8).max(64).optional(),
});

export type SessionPayload = z.infer<typeof sessionPayloadSchema>;

let ephemeralDevAuthSecret: string | null = null;

/**
 * Session-signing key. Production requires a dedicated `AUTH_SECRET`; `BRIDGE_SECRET` is shared
 * with the worker and QStash-era callers, so it never signs owner sessions in production.
 */
export function getAuthSecret(): string {
  const authSecret = process.env.AUTH_SECRET?.trim();
  if (authSecret) return authSecret;

  if (process.env.NODE_ENV === "production") {
    throw new Error("AUTH_SECRET must be configured in production.");
  }

  const bridgeSecret = process.env.BRIDGE_SECRET?.trim();
  if (bridgeSecret) return bridgeSecret;
  if (!ephemeralDevAuthSecret) {
    ephemeralDevAuthSecret = crypto.randomBytes(32).toString("hex");
  }
  return ephemeralDevAuthSecret;
}

export function getBridgeSecret(): string | null {
  return process.env.BRIDGE_SECRET?.trim() || null;
}

export function getAllowedEmails(): string[] {
  const raw = process.env.DASHBOARD_ALLOWED_EMAILS || process.env.SMTP_USER || "";
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isEmailAllowed(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !normalized.includes("@")) return false;
  const allowed = getAllowedEmails();
  return allowed.length > 0 && allowed.includes(normalized);
}

export function createSessionToken(email: string): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    email: email.trim().toLowerCase(),
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
    jti: crypto.randomBytes(12).toString("base64url"),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  return `${payloadB64}.${hmacSha256Base64Url(getAuthSecret(), payloadB64)}`;
}

/** Verification fails closed (no session) instead of throwing when the signing key is missing. */
function getVerificationSecret(): string | null {
  try {
    return getAuthSecret();
  } catch (err) {
    logger.error("IraAuth", "Cannot verify sessions: signing key not configured", err);
    return null;
  }
}

/** Signature + expiry + allowlist check (synchronous; does not consult the revocation list). */
export function verifySessionToken(token?: string | null): SessionPayload | null {
  if (!token) return null;
  // Exactly `payload.signature`: extra segments would change the revocation id of a valid token.
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, providedSig] = parts;
  if (!payloadB64 || !providedSig) return null;
  const secret = getVerificationSecret();
  if (!secret || !timingSafeEqualString(providedSig, hmacSha256Base64Url(secret, payloadB64))) {
    return null;
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf-8"));
  } catch (err) {
    logger.warn("IraAuth", "Signed session payload is not valid JSON", { err: String(err) });
    return null;
  }
  const parsed = sessionPayloadSchema.safeParse(decoded);
  if (!parsed.success) return null;
  if (parsed.data.exp < Math.floor(Date.now() / 1000)) return null;
  if (!isEmailAllowed(parsed.data.email)) return null;
  return parsed.data;
}

const memoryRevoked = new Set<string>();
const revocationCache = new Map<string, { revoked: boolean; checkedAt: number }>();

/** Stable revocation id for any validly signed token (legacy tokens carry no `jti`). */
function revocationId(token: string): string {
  return sha256Hex(token.slice(token.lastIndexOf(".") + 1)).slice(0, 32);
}

async function isRevoked(id: string): Promise<boolean> {
  const cached = revocationCache.get(id);
  if (cached && (cached.revoked || Date.now() - cached.checkedAt < NOT_REVOKED_CACHE_MS)) {
    return cached.revoked;
  }
  let revoked = memoryRevoked.has(id);
  if (!revoked && isRedisConfigured()) {
    try {
      revoked = (await redisExec<string>(["GET", `${REVOKED_KEY_PREFIX}${id}`])) !== null;
    } catch (err) {
      // Fail closed and don't cache: an unreadable revocation list never proves a session is live.
      logger.error("IraAuth", "Session revocation check failed", err);
      return true;
    }
  }
  revocationCache.set(id, { revoked, checkedAt: Date.now() });
  return revoked;
}

/** Full session check: signature, expiry, allowlist and logout revocation. */
export async function resolveSessionToken(token?: string | null): Promise<SessionPayload | null> {
  const session = verifySessionToken(token);
  if (!session || !token) return null;
  return (await isRevoked(revocationId(token))) ? null : session;
}

export async function getSessionFromRequest(req: NextRequest): Promise<SessionPayload | null> {
  return resolveSessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
}

/**
 * Revokes one session token until its natural expiry (logout). Returns false only when the shared
 * revocation could not be written, so the caller can ask the owner to retry; a missing or invalid
 * token has nothing to revoke and counts as done.
 */
export async function revokeSessionToken(token?: string | null): Promise<boolean> {
  const session = verifySessionToken(token);
  if (!session || !token) return true;
  const id = revocationId(token);
  // +1: the token is accepted through the whole `exp` second.
  const ttl = Math.max(1, session.exp + 1 - Math.floor(Date.now() / 1000));
  memoryRevoked.add(id);
  revocationCache.set(id, { revoked: true, checkedAt: Date.now() });
  if (!isRedisConfigured()) return true;
  try {
    return (
      (await redisExec<string>(["SET", `${REVOKED_KEY_PREFIX}${id}`, "1", "EX", ttl])) === "OK"
    );
  } catch (err) {
    logger.error("IraAuth", "Session revocation write failed", err);
    return false;
  }
}

/** Worker / server-to-server auth: bridge secret in `x-bridge-secret` or `Authorization: Bearer`. */
export function hasValidBridgeSecret(req: NextRequest): boolean {
  const expected = getBridgeSecret();
  if (!expected) return false;
  const authHeader = req.headers.get("authorization") || "";
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  return (
    timingSafeEqualString(bearerToken, expected) ||
    timingSafeEqualString(req.headers.get("x-bridge-secret"), expected)
  );
}

export function getSessionCookieOptions() {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  };
}

export function resetSessionRevocationsForTest() {
  memoryRevoked.clear();
  revocationCache.clear();
}
