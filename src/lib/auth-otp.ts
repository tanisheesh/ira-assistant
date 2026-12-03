import crypto from "crypto";
import { z } from "zod";
import { sendOtpEmail } from "./auth-mailer";
import { createSessionToken, getAuthSecret, isEmailAllowed } from "./auth-session";
import { sha256Hex, timingSafeEqualString } from "./crypto";
import { logger } from "./logger";
import { isRedisConfigured, redisCommand, redisExec } from "./store";
import { LOCK_RELEASE_SCRIPT } from "./store/lua-scripts";

const OTP_TTL_SECONDS = 10 * 60; // 10 minutes
const OTP_COOLDOWN_SECONDS = 30; // 30s between resend clicks
const MAX_OTP_ATTEMPTS = 5;

/**
 * Same answers for allowed and unknown emails (including the resend cooldown and every verify
 * failure), so neither endpoint can be used to probe the allowlist.
 */
const GENERIC_SENT_MESSAGE =
  "If this email is authorized, a 6-digit login code is on its way. Check your inbox. Codes can be requested every 30 seconds.";
const INVALID_CODE: OtpResult = {
  ok: false,
  status: 401,
  message: "Invalid or expired code. Request a new code if needed.",
};

const storedOtpSchema = z.object({
  codeHash: z.string(),
  email: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
  attempts: z.number().int().nonnegative(),
});
type StoredOtpRecord = z.infer<typeof storedOtpSchema>;

export interface OtpResult {
  ok: boolean;
  status: number;
  message: string;
  devMode?: boolean;
  sessionToken?: string;
  email?: string;
}

const memoryOtpStore = new Map<string, StoredOtpRecord>();

function otpKey(email: string): { hash: string; redisKey: string } {
  const hash = sha256Hex(email.toLowerCase());
  return { hash, redisKey: `ira:auth:otp:${hash}` };
}

async function saveOtpRecord(email: string, record: StoredOtpRecord) {
  const { hash, redisKey } = otpKey(email);
  if (!isRedisConfigured()) {
    memoryOtpStore.set(hash, record);
    return;
  }
  await redisCommand(["SET", redisKey, JSON.stringify(record), "EX", OTP_TTL_SECONDS]);
}

/** The record plus its exact stored form, which `consumeOtpRecord` compares before deleting. */
async function loadOtpRecord(
  email: string
): Promise<{ record: StoredOtpRecord; raw: string } | null> {
  const { hash, redisKey } = otpKey(email);
  if (!isRedisConfigured()) {
    const record = memoryOtpStore.get(hash);
    return record ? { record, raw: JSON.stringify(record) } : null;
  }
  const raw = await redisCommand<string>(["GET", redisKey]);
  if (!raw) return null;
  try {
    const parsed = storedOtpSchema.safeParse(JSON.parse(raw));
    return parsed.success ? { record: parsed.data, raw } : null;
  } catch (err) {
    logger.warn("IraAuth", "Failed to parse stored OTP record", { err: String(err) });
    return null;
  }
}

/**
 * Deletes the exact record that passed verification and reports whether this call removed it, so
 * two parallel requests with the same code can't both get a session. Redis errors count as "no".
 */
async function consumeOtpRecord(email: string, raw: string): Promise<boolean> {
  const { hash, redisKey } = otpKey(email);
  if (!isRedisConfigured()) {
    const current = memoryOtpStore.get(hash);
    return Boolean(current && JSON.stringify(current) === raw && memoryOtpStore.delete(hash));
  }
  try {
    return (await redisExec<number>(["EVAL", LOCK_RELEASE_SCRIPT, 1, redisKey, raw])) === 1;
  } catch (err) {
    logger.error("IraAuth", "Could not consume the OTP record", err);
    return false;
  }
}

async function deleteOtpRecord(email: string) {
  const { hash, redisKey } = otpKey(email);
  if (!isRedisConfigured()) {
    memoryOtpStore.delete(hash);
    return;
  }
  await redisCommand(["DEL", redisKey]);
}

function hashCode(email: string, code: string): string {
  return sha256Hex(`${email}:${code}:${getAuthSecret()}`);
}

export async function requestEmailOtp(rawEmail: string): Promise<OtpResult> {
  const email = rawEmail.trim().toLowerCase();
  if (!isEmailAllowed(email)) {
    logger.info("IraAuth", "OTP requested for a non-allowlisted email");
    return { ok: true, status: 200, message: GENERIC_SENT_MESSAGE, devMode: false };
  }

  const existing = await loadOtpRecord(email);
  const now = Date.now();
  if (existing && now - existing.record.createdAt < OTP_COOLDOWN_SECONDS * 1000) {
    // Silent cooldown: a 429 here would only ever happen for allowlisted addresses.
    logger.info("IraAuth", "OTP resend skipped during cooldown");
    return { ok: true, status: 200, message: GENERIC_SENT_MESSAGE, devMode: false };
  }

  const code = String(crypto.randomInt(100000, 999999));
  await saveOtpRecord(email, {
    codeHash: hashCode(email, code),
    email,
    createdAt: now,
    expiresAt: now + OTP_TTL_SECONDS * 1000,
    attempts: 0,
  });
  const delivery = await sendOtpEmail(email, code);

  // SMTP outages can't be triggered by a caller, so the owner still gets an honest error here.
  if (!delivery.sentViaEmail && delivery.error) {
    logger.error("IraAuth", "OTP email delivery failed", { reason: delivery.error.slice(0, 200) });
    return {
      ok: false,
      status: 500,
      message: "Could not send the login email right now. Please try again in a minute.",
    };
  }

  return {
    ok: true,
    status: 200,
    message: delivery.sentViaEmail
      ? GENERIC_SENT_MESSAGE
      : "Dev mode: 6-digit login code printed in server console.",
    devMode: !delivery.sentViaEmail,
  };
}

export async function verifyEmailOtp(rawEmail: string, rawCode: string): Promise<OtpResult> {
  const email = rawEmail.trim().toLowerCase();
  const code = rawCode.trim().replace(/\s+/g, "");

  if (!/^\d{6}$/.test(code)) {
    return { ok: false, status: 400, message: "Enter a valid 6-digit code." };
  }
  if (!isEmailAllowed(email)) return INVALID_CODE;

  const stored = await loadOtpRecord(email);
  if (!stored) return INVALID_CODE;
  const { record, raw } = stored;
  if (Date.now() > record.expiresAt || record.attempts >= MAX_OTP_ATTEMPTS) {
    await deleteOtpRecord(email);
    return INVALID_CODE;
  }

  if (!timingSafeEqualString(record.codeHash, hashCode(email, code))) {
    record.attempts += 1;
    await saveOtpRecord(email, record);
    return INVALID_CODE;
  }

  // Single-use OTP: only the request that actually deletes the record gets a session.
  if (!(await consumeOtpRecord(email, raw))) return INVALID_CODE;
  return {
    ok: true,
    status: 200,
    message: "Welcome back!",
    sessionToken: createSessionToken(email),
    email,
  };
}
