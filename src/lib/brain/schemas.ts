import { z } from "zod";
import { GITHUB_INTENTS, parseIssueNumber } from "../github/intent-parser";

export const inlineGateSchema = z.object({
  shouldRespond: z.boolean(),
  reason: z.string().max(240).optional(),
});

export const ROUTER_ACTIONS = [
  "schedule_reminder",
  "snooze_reminder",
  "list_reminders",
  "cancel_reminder",
  "add_task",
  "list_tasks",
  "complete_task",
  "delete_task",
  "add_expense",
  "list_expenses",
  "settle_expense",
  "github_prs",
  "focus_mode",
  "morning_brief",
  "admin_status",
  "admin_help",
  "compact_memories",
  "save_memory",
  "forget_memory",
  "list_memories",
  "set_chat_tone",
  "learn_style",
  "pause_assistant",
  "resume_assistant",
  "conversational_reply",
] as const;

export const iraRouterSchema = z.object({
  action: z.enum(ROUTER_ACTIONS),
  scope: z.enum(["current_chat", "all_chats"]).optional(),
  instantReply: z.string().max(4000).optional(),
  replyIntent: z.string().max(500).optional(),
  reminder: z
    .object({
      triggerAtISO: z.string().min(4).max(64),
      readableTime: z.string().max(120).optional().default("soon"),
      recurrence: z.enum(["none", "daily", "weekdays", "weekly", "monthly"]).optional(),
      deliverToOwnerDm: z.boolean().optional(),
      watchForReply: z.boolean().optional(),
      taskDescription: z.string().min(1).max(500),
      scheduledMessage: z.string().min(1).max(2000),
    })
    .optional(),
  snooze: z
    .object({
      query: z.string().max(200).optional(),
      minutes: z.coerce.number().finite().positive().max(10_080),
    })
    .optional(),
  cancelReminderIdOrQuery: z.string().max(200).optional(),
  task: z
    .object({
      title: z.string().min(1).max(300),
      assigneeName: z.string().max(120).optional(),
      dueTime: z.string().max(120).optional(),
    })
    .optional(),
  taskQuery: z.string().max(200).optional(),
  expense: z
    .object({
      description: z.string().max(300).optional().default(""),
      amount: z.coerce.number().finite().nonnegative().max(10_000_000),
      personName: z.string().max(120).optional().default(""),
      direction: z.enum(["they_owe_me", "i_owe_them", "split"]).optional(),
    })
    .optional(),
  expenseQuery: z.string().max(200).optional(),
  github: z
    .object({
      intent: z.enum(GITHUB_INTENTS).catch("my_prs"),
      repo: z.string().max(160).nullish().catch(null),
      number: z
        .union([z.number(), z.string()])
        .transform((v) => parseIssueNumber(v))
        .nullish()
        .catch(null),
      question: z.string().max(500).nullish().catch(null),
    })
    .nullish()
    .catch(null),
  focus: z
    .object({
      active: z.boolean(),
      durationMinutes: z.coerce.number().finite().positive().max(1440).optional(),
      reason: z.string().max(160).optional(),
      autoReplyInDms: z.boolean().optional(),
    })
    .optional(),
  memory: z
    .object({
      category: z.enum(["owner_profile", "people", "chat_specific", "general_notes"]).optional(),
      key: z.string().min(1).max(160),
      content: z.string().min(1).max(1200),
      personName: z.string().max(120).optional(),
      tags: z.array(z.string().max(40)).max(12).optional(),
    })
    .optional(),
  memoryQuery: z.string().max(200).optional(),
  chatTone: z.enum(["auto", "casual", "professional"]).optional(),
});

export type IraRouterDecision = z.infer<typeof iraRouterSchema>;

/**
 * Wraps untrusted WhatsApp messages/transcripts in explicit structural delimiters
 * so prompt instructions cannot be hijacked by group member text.
 */
export function wrapUntrustedBlock(tag: string, content: string): string {
  const safeTag = tag.replace(/[^a-z0-9_]/gi, "");
  const escaped = content.replace(new RegExp(`</${safeTag}>`, "gi"), `[/${safeTag}]`);
  return `<${safeTag}>\n${escaped}\n</${safeTag}>`;
}
