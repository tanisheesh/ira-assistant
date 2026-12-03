import { z } from "zod";
import { isSafeRecordKey } from "./store/redis-core";

/**
 * Per-action Zod contract for `PATCH /api/dashboard`. Every action declares exactly the fields it
 * reads, with length and range limits, so handlers receive typed input instead of casting a loose
 * `Record<string, unknown>`. Unknown actions and malformed payloads fail with 400 at the boundary.
 */

const MAX_IMPORT_CHARS = 4_000_000; // Vercel caps request bodies at 4.5 MB
const MAX_STYLE_SAMPLES_CHARS = 200_000;

const recordId = z.string().trim().min(1, "id is required").max(200);
export const chatIdSchema = z
  .string()
  .trim()
  .min(1, "chatId is required")
  .max(200)
  .refine(isSafeRecordKey, "Invalid chatId");
const chatId = chatIdSchema;
const shortText = (max: number) => z.string().trim().max(max);
const isoDate = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date");

export const recurrenceRuleSchema = z.enum(["none", "daily", "weekdays", "weekly", "monthly"]);
export const memoryCategorySchema = z.enum([
  "owner_profile",
  "people",
  "chat_specific",
  "general_notes",
]);
export const chatToneSchema = z.enum(["auto", "casual", "professional"]);

const noPayload = <T extends string>(type: T) =>
  z.object({ type: z.literal(type), id: recordId.optional() });
const byId = <T extends string>(type: T) => z.object({ type: z.literal(type), id: recordId });
const withPayload = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) =>
  z.object({ type: z.literal(type), id: recordId.optional(), payload: z.object(shape) });

export const dashboardActionSchema = z.discriminatedUnion("type", [
  withPayload("create_reminder", {
    taskDescription: shortText(1000).min(1, "taskDescription is required"),
    triggerAt: isoDate,
    recurrence: recurrenceRuleSchema.default("none"),
    chatId: chatId.optional(),
    chatName: shortText(200).optional(),
    reminderMessage: shortText(2000).optional(),
  }),
  z.object({
    type: z.literal("edit_reminder"),
    id: recordId,
    payload: z.object({
      taskDescription: shortText(1000).optional(),
      reminderMessage: shortText(2000).optional(),
      triggerAt: isoDate.optional(),
    }),
  }),
  byId("cancel_reminder"),
  withPayload("add_task", {
    title: shortText(300).min(1, "title is required"),
    chatId: chatId.optional(),
    chatName: shortText(200).optional(),
    assigneeName: shortText(120).optional(),
  }),
  byId("toggle_task"),
  byId("delete_task"),
  byId("settle_expense"),
  withPayload("add_memory", {
    key: shortText(160).min(1, "key is required"),
    content: shortText(2000).min(1, "content is required"),
    category: memoryCategorySchema.default("general_notes"),
    personName: shortText(120).optional(),
  }),
  byId("delete_memory"),
  noPayload("compact_memories"),
  withPayload("update_persona", {
    voiceDna: z.string().max(8000).optional(),
    defaultTone: z.enum(["casual", "professional"]).optional(),
    customRules: z.array(shortText(500)).max(50).optional(),
  }),
  withPayload("train_style_samples", {
    samplesText: z.string().max(MAX_STYLE_SAMPLES_CHARS),
  }),
  noPayload("reanalyze_style"),
  withPayload("set_chat_tone", { chatId, tone: chatToneSchema }),
  withPayload("update_dossier", {
    chatId,
    historySummary: shortText(8000).optional(),
    relationshipHint: shortText(1000).optional(),
  }),
  withPayload("toggle_pause", { paused: z.boolean() }),
  withPayload("toggle_focus", {
    active: z.boolean(),
    durationMinutes: z
      .number()
      .int()
      .min(5)
      .max(24 * 60)
      .default(120),
    reason: shortText(200).default("busy"),
    autoReplyInDms: z.boolean().default(false),
  }),
  withPayload("update_morning_brief", {
    enabled: z.boolean().optional(),
    hour: z.number().int().min(0).max(23).optional(),
    minute: z.number().int().min(0).max(59).optional(),
  }),
  noPayload("start_full_history_sync"),
  noPayload("disconnect_whatsapp"),
  withPayload("import_chat_txt", {
    chatName: shortText(200).default("Imported Chat"),
    rawText: z.string().max(MAX_IMPORT_CHARS, "Uploaded file is too large"),
    isGroup: z.boolean().default(true),
  }),
  noPayload("sync_contacts"),
  noPayload("heal_dossiers"),
  withPayload("rename_chat", { chatId, name: shortText(200).min(1, "name is required") }),
  z.object({
    type: z.literal("purge_chat"),
    id: chatId.optional(),
    payload: z
      .object({ chatId: chatId.optional(), mode: z.enum(["clear", "delete"]).default("delete") })
      .default({ mode: "delete" }),
  }),
]);

export type DashboardAction = z.infer<typeof dashboardActionSchema>;
export type DashboardPatchType = DashboardAction["type"];
export type DashboardActionOf<K extends DashboardPatchType> = Extract<DashboardAction, { type: K }>;

/** Every action type, derived from the schema (used by the OpenAPI enum and tests). */
export const DASHBOARD_PATCH_TYPES = dashboardActionSchema.options.map(
  (o) => o.shape.type.value
) as DashboardPatchType[];

export interface DashboardActionResult {
  status: number;
  body: Record<string, unknown>;
}

export type DashboardActionHandlerMap = {
  [K in DashboardPatchType]: (input: DashboardActionOf<K>) => Promise<DashboardActionResult>;
};
