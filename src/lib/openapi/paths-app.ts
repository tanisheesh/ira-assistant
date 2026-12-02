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
        "400": { description: "Validation failed" },
        "401": { description: "Unauthorized" },
      },
    },
  },
} as const;
