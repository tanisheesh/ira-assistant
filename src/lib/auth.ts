import crypto from "crypto";
import fs from "fs";
import path from "path";
import nodemailer from "nodemailer";
import { NextRequest } from "next/server";
import { getAssistantName, getOwnerName } from "./mentions";
import { isRedisConfigured, redisCommand } from "./store";

export const SESSION_COOKIE_NAME = "ira_session";
const SESSION_TTL_SECONDS = 30 * 24 * 3600; // 30 days
const OTP_TTL_SECONDS = 10 * 60; // 10 minutes
const OTP_COOLDOWN_SECONDS = 30; // 30s between resend clicks
const MAX_OTP_ATTEMPTS = 5;

interface StoredOtpRecord {
  codeHash: string;
  email: string;
  createdAt: number;
  expiresAt: number;
  attempts: number;
}

export interface SessionPayload {
  email: string;
  iat: number;
  exp: number;
}

let ephemeralDevAuthSecret: string | null = null;

function getAuthSecret(): string {
  const configured =
    process.env.AUTH_SECRET?.trim() || process.env.BRIDGE_SECRET?.trim();
  if (configured) return configured;

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "AUTH_SECRET or BRIDGE_SECRET must be configured in production."
    );
  }

  if (!ephemeralDevAuthSecret) {
    ephemeralDevAuthSecret = crypto.randomBytes(32).toString("hex");
  }
  return ephemeralDevAuthSecret;
}

export function getBridgeSecret(): string | null {
  return process.env.BRIDGE_SECRET?.trim() || null;
}

export function getAllowedEmails(): string[] {
  const raw =
    process.env.DASHBOARD_ALLOWED_EMAILS ||
    process.env.SMTP_USER ||
    "";
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isEmailAllowed(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized || !normalized.includes("@")) return false;
  const allowed = getAllowedEmails();
  if (allowed.length === 0) return false;
  return allowed.includes(normalized);
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function hmacSign(payloadB64: string): string {
  return crypto
    .createHmac("sha256", getAuthSecret())
    .update(payloadB64)
    .digest("base64url");
}

export function createSessionToken(email: string): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    email: email.trim().toLowerCase(),
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf-8").toString(
    "base64url"
  );
  const sig = hmacSign(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function verifySessionToken(token?: string | null): SessionPayload | null {
  if (!token || !token.includes(".")) return null;
  const [payloadB64, providedSig] = token.split(".");
  if (!payloadB64 || !providedSig) return null;

  try {
    const expectedSig = hmacSign(payloadB64);
    const a = Buffer.from(providedSig, "utf-8");
    const b = Buffer.from(expectedSig, "utf-8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const parsed = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf-8")
    ) as SessionPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!parsed.email || !parsed.exp || parsed.exp < nowSec) {
      return null;
    }
    if (!isEmailAllowed(parsed.email)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getSessionFromRequest(req: NextRequest): SessionPayload | null {
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(cookieToken);
}

export function hasValidBridgeSecret(req: NextRequest, bodySecret?: string): boolean {
  const expected = process.env.BRIDGE_SECRET;
  if (!expected) return false;

  const safeEq = (candidate?: string | null): boolean => {
    if (!candidate) return false;
    const a = Buffer.from(candidate, "utf-8");
    const b = Buffer.from(expected, "utf-8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };

  const authHeader = req.headers.get("authorization") || "";
  const bearerToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const bridgeHeader = req.headers.get("x-bridge-secret") || "";

  return safeEq(bearerToken) || safeEq(bridgeHeader) || safeEq(bodySecret);
}

// ==========================================================
// OTP PERSISTENCE (Upstash Redis with 10m TTL + Local File Fallback)
// ==========================================================

function getLocalOtpPath(emailHash: string): string {
  const dir = path.join(process.cwd(), ".data", "ira-otp");
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `${emailHash}.json`);
  } catch {
    const tmpDir = path.join("/tmp", "ira-otp");
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    return path.join(tmpDir, `${emailHash}.json`);
  }
}

async function saveOtpRecord(email: string, record: StoredOtpRecord) {
  const hash = sha256Hex(email.toLowerCase());
  const redisKey = `ira:auth:otp:${hash}`;
  const serialized = JSON.stringify(record);

  if (isRedisConfigured()) {
    await redisCommand(["SET", redisKey, serialized, "EX", OTP_TTL_SECONDS]);
  }
  try {
    fs.writeFileSync(getLocalOtpPath(hash), serialized, "utf-8");
  } catch {
    // ignore on read-only serverless fs
  }
}

async function loadOtpRecord(email: string): Promise<StoredOtpRecord | null> {
  const hash = sha256Hex(email.toLowerCase());
  const redisKey = `ira:auth:otp:${hash}`;

  if (isRedisConfigured()) {
    const raw = await redisCommand<string>(["GET", redisKey]);
    if (raw) {
      try {
        return JSON.parse(raw) as StoredOtpRecord;
      } catch {
        return null;
      }
    }
  }

  try {
    const p = getLocalOtpPath(hash);
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, "utf-8")) as StoredOtpRecord;
    }
  } catch {
    // ignore
  }
  return null;
}

async function deleteOtpRecord(email: string) {
  const hash = sha256Hex(email.toLowerCase());
  const redisKey = `ira:auth:otp:${hash}`;
  if (isRedisConfigured()) {
    await redisCommand(["DEL", redisKey]);
  }
  try {
    const p = getLocalOtpPath(hash);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {
    // ignore
  }
}

// ==========================================================
// EMAIL DELIVERY (Gmail SMTP via Nodemailer)
// ==========================================================

async function sendOtpEmail(toEmail: string, code: string): Promise<{
  sentViaEmail: boolean;
  error?: string;
}> {
  const smtpUser = process.env.SMTP_USER || process.env.MAIL_USERNAME;
  const smtpPass = process.env.SMTP_PASS || process.env.MAIL_PASSWORD;
  const assistantName = getAssistantName();
  const ownerName = getOwnerName();

  if (!smtpUser || !smtpPass) {
    if (process.env.NODE_ENV !== "production") {
      console.log(
        `\n🔐 [${assistantName} Dev Login OTP] Email: ${toEmail} | Code: ${code}\n`
      );
      return { sentViaEmail: false };
    }
    return { sentViaEmail: false, error: "SMTP credentials not configured" };
  }

  try {
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });

    await transporter.sendMail({
      from: `"${assistantName} · ${ownerName}'s Assistant" <${smtpUser}>`,
      to: toEmail,
      subject: `${code} — Your ${assistantName} Dashboard Login Code`,
      text: `Hey ${ownerName},\n\nYour one-time login code for ${assistantName} Command Center is:\n\n${code}\n\nThis code expires in 10 minutes. If you did not request this, simply ignore this email.\n\n— ${assistantName}, ${ownerName}'s Assistant`,
      html: `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #0b141a; color: #e9edef; padding: 32px; border-radius: 16px; max-width: 480px; margin: 0 auto;">
          <div style="font-size: 13px; color: #00a884; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase;">${assistantName} · Owner-Only Access</div>
          <h2 style="margin: 8px 0 12px; color: #ffffff; font-size: 20px;">Your Login Code</h2>
          <p style="margin: 0 0 20px; color: #8696a0; font-size: 14px; line-height: 1.5;">
            Hey ${ownerName}, enter this 6-digit code to unlock your ${assistantName} WhatsApp Command Center:
          </p>
          <div style="background: #111b21; border: 1px solid #00a884; border-radius: 12px; padding: 18px; text-align: center; font-size: 32px; font-weight: 800; letter-spacing: 0.25em; color: #00a884;">
            ${code}
          </div>
          <p style="margin: 20px 0 0; color: #8696a0; font-size: 12px;">
            Expires in 10 minutes • Single-use • If this wasn't you, ignore this email.
          </p>
        </div>
      `,
    });

    if (process.env.NODE_ENV !== "production") {
      console.log(`📧 [${assistantName} Login OTP] Sent to ${toEmail}`);
    }

    return { sentViaEmail: true };
  } catch (err) {
    console.error("[IraAuth] Failed to send OTP email:", err);
    return {
      sentViaEmail: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function requestEmailOtp(rawEmail: string): Promise<{
  ok: boolean;
  status: number;
  message: string;
  devMode?: boolean;
}> {
  const email = rawEmail.trim().toLowerCase();

  if (!isEmailAllowed(email)) {
    return {
      ok: false,
      status: 403,
      message: "Access denied. This dashboard is strictly locked to the owner's email.",
    };
  }

  const existing = await loadOtpRecord(email);
  const now = Date.now();
  if (existing && now - existing.createdAt < OTP_COOLDOWN_SECONDS * 1000) {
    const waitSec = Math.ceil(
      (OTP_COOLDOWN_SECONDS * 1000 - (now - existing.createdAt)) / 1000
    );
    return {
      ok: false,
      status: 429,
      message: `Please wait ${waitSec}s before requesting another code.`,
    };
  }

  const code = String(crypto.randomInt(100000, 999999));
  const record: StoredOtpRecord = {
    codeHash: sha256Hex(`${email}:${code}:${getAuthSecret()}`),
    email,
    createdAt: now,
    expiresAt: now + OTP_TTL_SECONDS * 1000,
    attempts: 0,
  };

  await saveOtpRecord(email, record);
  const delivery = await sendOtpEmail(email, code);

  if (!delivery.sentViaEmail && delivery.error) {
    return {
      ok: false,
      status: 500,
      message: `Could not send login email: ${delivery.error}`,
    };
  }

  return {
    ok: true,
    status: 200,
    message: delivery.sentViaEmail
      ? `6-digit login code sent to ${email}! Check your inbox.`
      : `Dev mode: 6-digit login code printed in server console.`,
    devMode: !delivery.sentViaEmail,
  };
}

export async function verifyEmailOtp(
  rawEmail: string,
  rawCode: string
): Promise<{
  ok: boolean;
  status: number;
  message: string;
  sessionToken?: string;
  email?: string;
}> {
  const email = rawEmail.trim().toLowerCase();
  const code = rawCode.trim().replace(/\s+/g, "");

  if (!isEmailAllowed(email)) {
    return { ok: false, status: 403, message: "Unauthorized email." };
  }

  if (!/^\d{6}$/.test(code)) {
    return { ok: false, status: 400, message: "Enter a valid 6-digit code." };
  }

  const record = await loadOtpRecord(email);
  if (!record) {
    return {
      ok: false,
      status: 400,
      message: "No active code found. Request a new code.",
    };
  }

  if (Date.now() > record.expiresAt) {
    await deleteOtpRecord(email);
    return {
      ok: false,
      status: 400,
      message: "Code expired. Please request a fresh code.",
    };
  }

  if (record.attempts >= MAX_OTP_ATTEMPTS) {
    await deleteOtpRecord(email);
    return {
      ok: false,
      status: 429,
      message: "Too many wrong attempts. Please request a new code.",
    };
  }

  const expectedHash = sha256Hex(`${email}:${code}:${getAuthSecret()}`);
  const a = Buffer.from(record.codeHash, "utf-8");
  const b = Buffer.from(expectedHash, "utf-8");

  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    record.attempts += 1;
    await saveOtpRecord(email, record);
    return {
      ok: false,
      status: 401,
      message: `Invalid code (${MAX_OTP_ATTEMPTS - record.attempts} attempts left).`,
    };
  }

  // Single-use OTP: delete immediately upon verification
  await deleteOtpRecord(email);

  const sessionToken = createSessionToken(email);
  return {
    ok: true,
    status: 200,
    message: "Welcome back!",
    sessionToken,
    email,
  };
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
