import {
  dashboardPatchSchema,
  pushActionSchema,
  remindRequestSchema,
  webhookMessageSchema,
} from "../validators";
import {
  BAD_REQUEST,
  errorResponse,
  jsonRequestBody,
  jsonResponse,
  OK_RESPONSE_SCHEMA,
  SERVER_ERROR,
  UNAUTHORIZED,
} from "./components";

const BRIDGE_AUTH = [{ CookieAuth: [] }, { BearerAuth: [] }, { BridgeSecretAuth: [] }];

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
          schema: { type: "string", maxLength: 200 },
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
        "200": jsonResponse("Dashboard state snapshot, chat thread, status view or backup", {
          type: "object",
        }),
        "400": errorResponse("Invalid query parameter"),
        "401": errorResponse("Unauthorized — owner email login required"),
        "429": errorResponse("Rate limited (status and snapshot 240/min, backup export 5/min)"),
        "500": SERVER_ERROR,
      },
    },
    patch: {
      tags: ["Dashboard"],
      summary: "Execute authenticated dashboard action",
      description:
        "One of the dashboard actions, discriminated by `type`. Each action's fields, length and range limits come from src/lib/dashboard-action-schemas.ts.",
      security: [{ CookieAuth: [] }],
      requestBody: jsonRequestBody(dashboardPatchSchema),
      responses: {
        "200": jsonResponse("Mutation applied", OK_RESPONSE_SCHEMA),
        "400": errorResponse("Validation failed or unknown action"),
        "401": UNAUTHORIZED,
        "429": errorResponse("Rate limited (60/min)"),
        "500": errorResponse("Action failed"),
      },
    },
  },
  "/api/remind": {
    get: {
      tags: ["Reminders"],
      summary: "Process due reminders",
      security: BRIDGE_AUTH,
      responses: {
        "200": jsonResponse("Processed due reminders with atomic fire lock", OK_RESPONSE_SCHEMA),
        "401": UNAUTHORIZED,
        "429": errorResponse("Rate limited (6/min)"),
        "500": SERVER_ERROR,
      },
    },
    post: {
      tags: ["Reminders"],
      summary: "Fire a specific reminder or all due reminders",
      description:
        "Authenticated before the body is parsed. QStash callbacks must carry a valid Upstash-Signature; the bridge secret is accepted only in a header.",
      security: [...BRIDGE_AUTH.slice(0, 1), { QStashSignatureAuth: [] }, ...BRIDGE_AUTH.slice(1)],
      requestBody: jsonRequestBody(remindRequestSchema, false),
      responses: {
        "200": jsonResponse("Reminder execution result", OK_RESPONSE_SCHEMA),
        "400": BAD_REQUEST,
        "401": UNAUTHORIZED,
        "429": errorResponse("Rate limited (30/min)"),
        "500": SERVER_ERROR,
      },
    },
  },
  "/api/push": {
    get: {
      tags: ["Push"],
      summary: "Inspect Web Push VAPID config and subscribed device count",
      security: [{ CookieAuth: [] }],
      responses: {
        "200": jsonResponse("Push configuration and subscription count", OK_RESPONSE_SCHEMA),
        "401": UNAUTHORIZED,
      },
    },
    post: {
      tags: ["Push"],
      summary: "Subscribe device, unsubscribe device, or send a test notification",
      description:
        "Subscription endpoints must be https URLs on a browser push service (FCM, Mozilla, Apple, WNS).",
      security: [{ CookieAuth: [] }],
      requestBody: jsonRequestBody(pushActionSchema),
      responses: {
        "200": jsonResponse("Push action completed", OK_RESPONSE_SCHEMA),
        "400": errorResponse(
          "Invalid payload, or a subscription endpoint outside the browser push services"
        ),
        "401": UNAUTHORIZED,
        "429": errorResponse("Rate limited (30/min)"),
        "500": errorResponse("Push action failed"),
      },
    },
  },
  "/api/webhook": {
    post: {
      tags: ["Webhook"],
      summary: "Process an incoming WhatsApp message or web console command",
      description:
        "Authenticated before the body is read; the bridge secret is accepted only in a header. `messageId` is a client-generated stable id; the stored reply uses <messageId>:reply.",
      security: BRIDGE_AUTH,
      requestBody: jsonRequestBody(webhookMessageSchema),
      responses: {
        "200": jsonResponse(
          "Brain result: triggered, replyText (with signature), replyDisplayText (as stored), triggerHistoryId, replyHistoryId, latencyMs, paused, llmUnavailable.",
          OK_RESPONSE_SCHEMA
        ),
        "400": BAD_REQUEST,
        "401": UNAUTHORIZED,
        "429": errorResponse("Rate limited (30/min)"),
        "500": SERVER_ERROR,
      },
    },
  },
};
