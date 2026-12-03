import { z } from "zod";
import { chatIdSchema } from "./dashboard-action-schemas";
import { isAllowedPushEndpoint } from "./push-endpoint";

export const requestOtpSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address."),
});

export const verifyOtpSchema = z.object({
  email: z.string().trim().email("Please enter a valid email address."),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Please enter the 6-digit verification code."),
});

export const remindRequestSchema = z.object({
  reminderId: z.string().trim().min(1).max(128).optional(),
});

export const webhookMessageSchema = z.object({
  messageId: z.string().trim().min(1).max(200).optional(),
  chatId: z.string().trim().min(1, "chatId is required").max(200),
  chatName: z.string().trim().max(200).optional(),
  isGroup: z.boolean().optional(),
  senderJid: z.string().trim().max(200).optional(),
  senderName: z.string().trim().max(200).optional(),
  fromMe: z.boolean().optional(),
  text: z.string().trim().min(1, "text is required").max(16_000),
  timestamp: z.number().int().positive().optional(),
  mentionedJids: z.array(z.string()).max(100).optional(),
  mentionNames: z.record(z.string(), z.string()).optional(),
  quotedText: z.string().max(8_000).optional(),
  quotedSenderJid: z.string().max(200).optional(),
  quotedSenderName: z.string().max(200).optional(),
  ownerJid: z.string().max(200).optional(),
  simulateOnly: z.boolean().optional(),
});

/** `GET /api/dashboard` query: one of the lightweight views, or the full snapshot when empty. */
/** Web Push subscribe / unsubscribe / test; endpoints must belong to a browser push service. */
const pushEndpointSchema = z
  .string()
  .url()
  .max(1000)
  .refine(isAllowedPushEndpoint, "Unsupported push service endpoint");

export const pushActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("subscribe"),
    subscription: z.object({
      endpoint: pushEndpointSchema,
      expirationTime: z.number().nullable().optional(),
      keys: z.object({
        p256dh: z.string().min(10).max(500),
        auth: z.string().min(6).max(500),
      }),
    }),
  }),
  z.object({
    action: z.literal("unsubscribe"),
    endpoint: z.string().url().max(1000),
  }),
  z.object({
    action: z.literal("test"),
  }),
]);

export const dashboardQuerySchema = z.object({
  view: z.enum(["status"]).optional(),
  export: z.enum(["backup"]).optional(),
  chatHistory: chatIdSchema.optional(),
});

export {
  dashboardActionSchema as dashboardPatchSchema,
  DASHBOARD_PATCH_TYPES,
} from "./dashboard-action-schemas";
