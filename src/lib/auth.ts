/** Owner auth public surface: sessions (`auth-session.ts`) and email OTP login (`auth-otp.ts`). */
export {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  type SessionPayload,
  createSessionToken,
  getAllowedEmails,
  getAuthSecret,
  getBridgeSecret,
  getSessionCookieOptions,
  getSessionFromRequest,
  hasValidBridgeSecret,
  isEmailAllowed,
  resetSessionRevocationsForTest,
  resolveSessionToken,
  revokeSessionToken,
  verifySessionToken,
} from "./auth-session";
export { type OtpResult, requestEmailOtp, verifyEmailOtp } from "./auth-otp";
