import { APP_PATHS } from "./paths-app";
import { CORE_PATHS } from "./paths-core";

/** OpenAPI 3.1 document served at /api/openapi.json (keep in sync with src/app/api). */
export const OPENAPI_SPEC = {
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
  paths: { ...CORE_PATHS, ...APP_PATHS },
} as const;
