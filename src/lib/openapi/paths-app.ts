import { DASHBOARD_PATCH_TYPES } from "../dashboard-action-schemas";

/** OpenAPI paths: dashboard, reminders, push and the webhook/brain bridge. */
export const APP_PATHS = {
  "/api/dashboard": {
    get: {
      tags: ["Dashboard"],
      summary: "Fetch dashboard snapshot, a chat thread, a lightweight status view, or a backup",
      security: [{ CookieAuth: [] }],
      parameters: [
        {
          name: "view",
          in: "query",
          required: false,
          schema: { type: "string", enum: ["status"] },
          description:
            "view=status returns only { workerStatus, historySync } (~2 Redis commands) for fast QR polling.",
        },
        {
          name: "chatHistory",
          in: "query",
          required: false,
          schema: { type: "string" },
          description:
            "Chat JID (or web_console@local for Ask Ira) to fetch the last 60 messages, always read fresh from Redis. Each message carries a stable messageId (replies use <triggerId>:reply).",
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
        "400": { description: "Invalid query parameter" },
        "401": { description: "Unauthorized — owner email login required" },
        "429": {
          description: "Rate limited (status and snapshot 240/min, backup export 5/min)",
        },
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
                  enum: DASHBOARD_PATCH_TYPES,
                },
                id: { type: "string", maxLength: 200 },
                payload: {
                  type: "object",
                  description:
                    "Per-action fields, validated by a Zod discriminated union with length and range limits (see src/lib/dashboard-action-schemas.ts). Unknown fields are ignored.",
                },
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
        "429": { description: "Rate limited (60/min)" },
        "500": { description: "Action failed" },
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
        "429": { description: "Rate limited (6/min)" },
      },
    },
    post: {
      tags: ["Reminders"],
      summary: "Fire a specific reminder or all due reminders",
      description:
        "Authenticated before the body is parsed. QStash callbacks must carry a valid Upstash-Signature; the bridge secret is accepted only in a header.",
      security: [
        { CookieAuth: [] },
        { QStashSignatureAuth: [] },
        { BearerAuth: [] },
        { BridgeSecretAuth: [] },
      ],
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
        "400": { description: "Invalid request payload or body over 64 KB" },
        "401": { description: "Unauthorized" },
        "429": { description: "Rate limited (30/min)" },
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
        "400": {
          description:
            "Invalid payload, or a subscription endpoint outside the browser push services (FCM, Mozilla, Apple, WNS)",
        },
        "401": { description: "Unauthorized" },
      },
    },
  },
  "/api/webhook": {
    post: {
      tags: ["Webhook"],
      summary: "Process an incoming WhatsApp message or web console command",
      description:
        "Authenticated before the body is read; the bridge secret is accepted only in a header.",
      security: [{ CookieAuth: [] }, { BearerAuth: [] }, { BridgeSecretAuth: [] }],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                messageId: {
                  type: "string",
                  description:
                    "Client-generated stable id (UUID). The stored reply uses <messageId>:reply.",
                },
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
        "200": {
          description:
            "Brain result: triggered, replyText (with signature), replyDisplayText (as stored), triggerHistoryId, replyHistoryId, latencyMs, paused, llmUnavailable.",
        },
        "400": { description: "Validation failed or body over 64 KB" },
        "401": { description: "Unauthorized" },
        "429": { description: "Rate limited (30/min)" },
      },
    },
  },
} as const;
