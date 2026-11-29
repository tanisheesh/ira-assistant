import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const OPENAPI_SPEC = {
  openapi: "3.1.0",
  info: {
    title: "Ira API",
    version: "2.0.0",
    description:
      "Owner-only 24/7 personal WhatsApp AI assistant API with email OTP authentication, live dashboard state, reminder scheduling, and worker webhook bridge.",
    contact: {
      name: "Tanish Poddar",
      url: "https://tanisheesh.in",
    },
  },
  servers: [
    {
      url: "/",
      description: "Current deployment",
    },
  ],
  components: {
    securitySchemes: {
      CookieAuth: {
        type: "apiKey",
        in: "cookie",
        name: "ira_session",
        description: "HttpOnly HMAC-signed owner session cookie issued via Email OTP.",
      },
      BearerAuth: {
        type: "http",
        scheme: "bearer",
        description: "Bridge secret bearer token for worker and QStash callbacks.",
      },
      BridgeSecretAuth: {
        type: "apiKey",
        in: "header",
        name: "x-bridge-secret",
        description: "Shared bridge secret header for worker/Vercel communication.",
      },
    },
  },
  tags: [
    { name: "Health", description: "Runtime liveness and dependency health checks" },
    { name: "Auth", description: "Owner-only Email OTP authentication and session lifecycle" },
    {
      name: "Dashboard",
      description: "Command center state, chat threads, memories, tasks, and controls",
    },
    { name: "Reminders", description: "Scheduled reminder dispatch and QStash callbacks" },
    { name: "Push", description: "Owner Web Push / Android TWA notification subscriptions" },
    { name: "Webhook", description: "Incoming WhatsApp command ingestion and simulation" },
  ],
  paths: {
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
    "/api/dashboard": {
      get: {
        tags: ["Dashboard"],
        summary: "Fetch read-only dashboard snapshot or single chat thread",
        security: [{ CookieAuth: [] }],
        parameters: [
          {
            name: "chatHistory",
            in: "query",
            required: false,
            schema: { type: "string" },
            description: "Optional chat JID to fetch the last 60 synced messages and dossier.",
          },
          {
            name: "export",
            in: "query",
            required: false,
            schema: { type: "string", enum: ["backup"] },
            description:
              "Pass export=backup to download a full JSON backup snapshot as an attachment.",
          },
        ],
        responses: {
          "200": { description: "Dashboard state snapshot or chat thread payload" },
          "401": { description: "Unauthorized — owner email login required" },
        },
      },
      patch: {
        tags: ["Dashboard"],
        summary: "Execute authenticated dashboard action",
        security: [{ CookieAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  type: {
                    type: "string",
                    enum: [
                      "create_reminder",
                      "edit_reminder",
                      "cancel_reminder",
                      "add_task",
                      "toggle_task",
                      "delete_task",
                      "settle_expense",
                      "add_memory",
                      "delete_memory",
                      "compact_memories",
                      "update_persona",
                      "train_style_samples",
                      "reanalyze_style",
                      "set_chat_tone",
                      "update_dossier",
                      "toggle_pause",
                      "toggle_focus",
                      "update_morning_brief",
                      "start_full_history_sync",
                      "disconnect_whatsapp",
                      "import_chat_txt",
                      "sync_contacts",
                      "heal_dossiers",
                      "rename_chat",
                      "purge_chat",
                    ],
                  },
                  id: { type: "string" },
                  payload: { type: "object", additionalProperties: true },
                },
                required: ["type"],
              },
            },
          },
        },
        responses: {
          "200": { description: "Mutation applied" },
          "400": { description: "Validation failed or unknown action" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/remind": {
      get: {
        tags: ["Reminders"],
        summary: "Process due reminders",
        security: [{ CookieAuth: [] }, { BearerAuth: [] }, { BridgeSecretAuth: [] }],
        responses: {
          "200": { description: "Processed due reminders with atomic fire lock" },
          "401": { description: "Unauthorized" },
        },
      },
      post: {
        tags: ["Reminders"],
        summary: "Fire a specific reminder or all due reminders",
        security: [{ CookieAuth: [] }, { BearerAuth: [] }, { BridgeSecretAuth: [] }],
        requestBody: {
          required: false,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  reminderId: { type: "string" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "Reminder execution result" },
          "400": { description: "Invalid request payload" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/push": {
      get: {
        tags: ["Push"],
        summary: "Inspect Web Push VAPID config and subscribed device count",
        security: [{ CookieAuth: [] }],
        responses: {
          "200": { description: "Push configuration and subscription count" },
          "401": { description: "Unauthorized" },
        },
      },
      post: {
        tags: ["Push"],
        summary: "Subscribe device, unsubscribe device, or send a test notification",
        security: [{ CookieAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  action: { type: "string", enum: ["subscribe", "unsubscribe", "test"] },
                },
                required: ["action"],
              },
            },
          },
        },
        responses: {
          "200": { description: "Push action completed" },
          "400": { description: "Invalid payload" },
          "401": { description: "Unauthorized" },
        },
      },
    },
    "/api/webhook": {
      post: {
        tags: ["Webhook"],
        summary: "Process an incoming WhatsApp message or web console command",
        security: [{ CookieAuth: [] }, { BearerAuth: [] }, { BridgeSecretAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  chatId: { type: "string" },
                  text: { type: "string" },
                  chatName: { type: "string" },
                  simulateOnly: { type: "boolean" },
                },
                required: ["chatId", "text"],
              },
            },
          },
        },
        responses: {
          "200": { description: "Brain processing result and optional reply text" },
          "400": { description: "Validation failed" },
          "401": { description: "Unauthorized" },
        },
      },
    },
  },
} as const;

export function GET() {
  return NextResponse.json(OPENAPI_SPEC, {
    headers: {
      "Cache-Control": "public, max-age=300",
    },
  });
}
