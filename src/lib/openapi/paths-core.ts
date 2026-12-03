/** OpenAPI paths: health, docs and owner authentication. */
export const CORE_PATHS = {
  "/api/health": {
    get: {
      tags: ["Health"],
      summary: "Service health status",
      description: "Returns liveness status, uptime, and backing Upstash Redis check.",
      responses: {
        "200": {
          description: "All systems functional",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  status: { type: "string", enum: ["ok"] },
                  service: { type: "string" },
                  uptimeSeconds: { type: "integer" },
                  timestamp: { type: "string", format: "date-time" },
                  checks: {
                    type: "object",
                    additionalProperties: { type: "string", enum: ["ok", "error"] },
                  },
                },
                required: ["status", "service", "uptimeSeconds", "timestamp", "checks"],
              },
            },
          },
        },
        "503": {
          description: "One or more backing dependencies are degraded",
        },
      },
    },
  },
  "/api/auth/request-otp": {
    post: {
      tags: ["Auth"],
      summary: "Request 6-digit login OTP",
      description:
        "Sends a time-limited 6-digit OTP when the email is on the owner allowlist. Unknown emails get the same 200 response as allowlisted ones, including during the 30s resend cooldown, so the endpoint cannot be used to probe the allowlist. Only an SMTP outage (not caller-triggerable) returns 500.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                email: { type: "string", format: "email" },
              },
              required: ["email"],
            },
          },
        },
      },
      responses: {
        "200": { description: "Accepted; a code is emailed if the address is allowlisted" },
        "400": { description: "Invalid email address" },
        "429": { description: "Rate limited (10 per 5 min per IP)" },
        "500": { description: "Login email could not be sent" },
      },
    },
  },
  "/api/auth/verify-otp": {
    post: {
      tags: ["Auth"],
      summary: "Verify 6-digit login OTP",
      description: "Validates the OTP code and sets an HttpOnly 30-day session cookie.",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                email: { type: "string", format: "email" },
                code: { type: "string", pattern: "^\\d{6}$" },
              },
              required: ["email", "code"],
            },
          },
        },
      },
      responses: {
        "200": { description: "Authenticated and session cookie set" },
        "400": { description: "Malformed email or code" },
        "401": {
          description:
            "Invalid or expired code. Unknown emails, missing, expired, wrong and exhausted codes all get this same answer.",
        },
        "429": { description: "Rate limited (15 per 5 min per IP)" },
      },
    },
  },
  "/api/auth/me": {
    get: {
      tags: ["Auth"],
      summary: "Inspect active session",
      security: [{ CookieAuth: [] }],
      responses: {
        "200": { description: "Authentication state and owner email if logged in" },
      },
    },
  },
  "/api/auth/logout": {
    post: {
      tags: ["Auth"],
      summary: "Sign out: revoke the session token server-side and clear the cookie",
      security: [{ CookieAuth: [] }],
      responses: {
        "200": { description: "Signed out; the old cookie is rejected from now on" },
        "503": {
          description:
            "The server-side revocation could not be stored; the cookie is kept so the owner can retry",
        },
      },
    },
  },
} as const;
