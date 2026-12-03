import { requestOtpSchema, verifyOtpSchema } from "../validators";
import {
  errorResponse,
  jsonRequestBody,
  jsonResponse,
  OK_RESPONSE_SCHEMA,
  SERVER_ERROR,
} from "./components";

const HEALTH_SCHEMA = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["ok", "degraded"] },
    service: { type: "string" },
    uptimeSeconds: { type: "integer" },
    timestamp: { type: "string", format: "date-time" },
    checks: {
      type: "object",
      additionalProperties: { type: "string", enum: ["ok", "error"] },
    },
  },
  required: ["status", "service", "uptimeSeconds", "timestamp", "checks"],
} as const;

const AUTH_MESSAGE_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    message: { type: "string" },
    email: { type: "string", format: "email" },
  },
  required: ["ok", "message"],
} as const;

/** OpenAPI paths: health, docs and owner authentication. */
export const CORE_PATHS = {
  "/api/health": {
    get: {
      tags: ["Health"],
      summary: "Service health status",
      description:
        "Liveness, uptime and the Upstash Redis check (2s deadline). Never cached (`Cache-Control: no-store`).",
      responses: {
        "200": jsonResponse("All systems functional", HEALTH_SCHEMA),
        "503": jsonResponse("One or more backing dependencies are degraded", HEALTH_SCHEMA),
      },
    },
  },
  "/api/openapi.json": {
    get: {
      tags: ["Health"],
      summary: "This OpenAPI 3.1 document",
      responses: {
        "200": jsonResponse("OpenAPI 3.1 JSON (cached 5 min)", { type: "object" }),
      },
    },
  },
  "/api/auth/request-otp": {
    post: {
      tags: ["Auth"],
      summary: "Request 6-digit login OTP",
      description:
        "Sends a time-limited 6-digit OTP when the email is on the owner allowlist. Unknown emails get the same 200 response as allowlisted ones, including during the 30s resend cooldown, so the endpoint cannot be used to probe the allowlist. Only an SMTP outage (not caller-triggerable) returns 500.",
      requestBody: jsonRequestBody(requestOtpSchema),
      responses: {
        "200": jsonResponse(
          "Accepted; a code is emailed if the address is allowlisted",
          AUTH_MESSAGE_SCHEMA
        ),
        "400": errorResponse("Invalid email address"),
        "429": errorResponse("Rate limited (10 per 5 min per IP)"),
        "500": errorResponse("Login email could not be sent"),
      },
    },
  },
  "/api/auth/verify-otp": {
    post: {
      tags: ["Auth"],
      summary: "Verify 6-digit login OTP",
      description: "Validates the OTP code and sets an HttpOnly 30-day session cookie.",
      requestBody: jsonRequestBody(verifyOtpSchema),
      responses: {
        "200": jsonResponse("Authenticated and session cookie set", AUTH_MESSAGE_SCHEMA),
        "400": errorResponse("Malformed email or code"),
        "401": errorResponse(
          "Invalid or expired code. Unknown emails, missing, expired, wrong and exhausted codes all get this same answer."
        ),
        "429": errorResponse("Rate limited (15 per 5 min per IP)"),
        "500": SERVER_ERROR,
      },
    },
  },
  "/api/auth/me": {
    get: {
      tags: ["Auth"],
      summary: "Inspect active session",
      description: "Works without a cookie: `authenticated` is false and `email` is omitted.",
      security: [{}, { CookieAuth: [] }],
      responses: {
        "200": jsonResponse("Authentication state and owner email if logged in", {
          type: "object",
          properties: {
            authenticated: { type: "boolean" },
            email: { type: "string", format: "email" },
            assistantName: { type: "string" },
            ownerName: { type: "string" },
          },
          required: ["authenticated", "assistantName", "ownerName"],
        }),
      },
    },
  },
  "/api/auth/logout": {
    post: {
      tags: ["Auth"],
      summary: "Sign out: revoke the session token server-side and clear the cookie",
      security: [{ CookieAuth: [] }],
      responses: {
        "200": jsonResponse(
          "Signed out; the old cookie is rejected from now on",
          OK_RESPONSE_SCHEMA
        ),
        "503": errorResponse(
          "The server-side revocation could not be stored; the cookie is kept so the owner can retry"
        ),
      },
    },
  },
} as const;
