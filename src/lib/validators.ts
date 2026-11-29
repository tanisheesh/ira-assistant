import { z } from "zod";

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
  secret: z.string().min(1).optional(),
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
  secret: z.string().min(1).optional(),
});

export const DASHBOARD_PATCH_TYPES = [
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
] as const;

export const dashboardPatchSchema = z.object({
  type: z.enum(DASHBOARD_PATCH_TYPES),
  id: z.string().trim().max(200).optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});
