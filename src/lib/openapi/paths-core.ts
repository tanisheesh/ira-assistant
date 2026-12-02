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
      description: "Sends a time-limited 6-digit OTP to an allowlisted owner email address.",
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
        "200": { description: "OTP dispatched" },
        "400": { description: "Invalid email address" },
        "403": { description: "Email not on owner allowlist" },
        "429": { description: "Cooldown active between OTP requests" },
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
        "400": { description: "Invalid or expired OTP" },
        "429": { description: "Too many failed OTP attempts" },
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
      summary: "Clear active session cookie",
      security: [{ CookieAuth: [] }],
      responses: {
        "200": { description: "Signed out" },
      },
    },
  },
} as const;
