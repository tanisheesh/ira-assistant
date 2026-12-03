import crypto from "crypto";
import { z } from "zod";
import { sendOtpEmail } from "./auth-mailer";
import { createSessionToken, getAuthSecret, isEmailAllowed } from "./auth-session";
import { sha256Hex, timingSafeEqualString } from "./crypto";
import { logger } from "./logger";
import { isRedisConfigured, redisCommand } from "./store";

const OTP_TTL_SECONDS = 10 * 60; // 10 minutes
const OTP_COOLDOWN_SECONDS = 30; // 30s between resend clicks
const MAX_OTP_ATTEMPTS = 5;

/** Same answer for allowed and unknown emails, so the endpoint cannot be used to probe the allowlist. */
const GENERIC_SENT_MESSAGE =
  "If this email is authorized, a 6-digit login code is on its way. Check your inbox.";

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

async function loadOtpRecord(email: string): Promise<StoredOtpRecord | null> {
  const { hash, redisKey } = otpKey(email);
  if (!isRedisConfigured()) return memoryOtpStore.get(hash) ?? null;
  const raw = await redisCommand<string>(["GET", redisKey]);
  if (!raw) return null;
  try {
    const parsed = storedOtpSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch (err) {
    logger.warn("IraAuth", "Failed to parse stored OTP record", { err: String(err) });
    return null;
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
  if (existing && now - existing.createdAt < OTP_COOLDOWN_SECONDS * 1000) {
    const waitSec = Math.ceil((OTP_COOLDOWN_SECONDS * 1000 - (now - existing.createdAt)) / 1000);
    return {
      ok: false,
      status: 429,
      message: `Please wait ${waitSec}s before requesting another code.`,
    };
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
  if (!isEmailAllowed(email)) {
    return { ok: false, status: 401, message: "Invalid or expired code." };
  }

  const record = await loadOtpRecord(email);
  if (!record) {
    return { ok: false, status: 400, message: "No active code found. Request a new code." };
  }
  if (Date.now() > record.expiresAt) {
    await deleteOtpRecord(email);
    return { ok: false, status: 400, message: "Code expired. Please request a fresh code." };
  }
  if (record.attempts >= MAX_OTP_ATTEMPTS) {
    await deleteOtpRecord(email);
    return {
      ok: false,
      status: 429,
      message: "Too many wrong attempts. Please request a new code.",
    };
  }

  if (!timingSafeEqualString(record.codeHash, hashCode(email, code))) {
    record.attempts += 1;
    await saveOtpRecord(email, record);
    return {
      ok: false,
      status: 401,
      message: `Invalid code (${MAX_OTP_ATTEMPTS - record.attempts} attempts left).`,
    };
  }

  // Single-use OTP: delete immediately upon verification.
  await deleteOtpRecord(email);
  return {
    ok: true,
    status: 200,
    message: "Welcome back!",
    sessionToken: createSessionToken(email),
    email,
  };
}
