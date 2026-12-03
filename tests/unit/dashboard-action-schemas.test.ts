import { describe, expect, it } from "vitest";
import { DASHBOARD_PATCH_TYPES, dashboardActionSchema } from "@/lib/dashboard-action-schemas";
import { dashboardQuerySchema } from "@/lib/validators";

const parse = (value: unknown) => dashboardActionSchema.safeParse(value);

describe("dashboard PATCH per-action schemas", () => {
  it("covers all 25 dashboard actions", () => {
    expect(DASHBOARD_PATCH_TYPES).toHaveLength(25);
    expect(new Set(DASHBOARD_PATCH_TYPES).size).toBe(25);
  });

  it("applies defaults and keeps typed payloads", () => {
    const reminder = parse({
      type: "create_reminder",
      payload: { taskDescription: "Call mom", triggerAt: "2026-12-04T10:00:00.000Z" },
    });
    expect(reminder.success).toBe(true);
    if (reminder.success && reminder.data.type === "create_reminder") {
      expect(reminder.data.payload.recurrence).toBe("none");
    }

    const memory = parse({ type: "add_memory", payload: { key: "k", content: "c" } });
    expect(
      memory.success && memory.data.type === "add_memory" && memory.data.payload.category
    ).toBe("general_notes");

    const purge = parse({ type: "purge_chat", payload: { chatId: "123@g.us" } });
    expect(purge.success && purge.data.type === "purge_chat" && purge.data.payload.mode).toBe(
      "delete"
    );
    expect(parse({ type: "compact_memories" }).success).toBe(true);
  });

  it("rejects missing required fields, bad enums and out-of-range numbers", () => {
    expect(parse({ type: "create_reminder", payload: { taskDescription: "x" } }).success).toBe(
      false
    );
    expect(
      parse({
        type: "create_reminder",
        payload: { taskDescription: "x", triggerAt: "not a date" },
      }).success
    ).toBe(false);
    expect(parse({ type: "toggle_task" }).success).toBe(false);
    expect(
      parse({ type: "add_memory", payload: { key: "k", content: "c", category: "x" } }).success
    ).toBe(false);
    expect(parse({ type: "set_chat_tone", payload: { chatId: "1@s", tone: "rude" } }).success).toBe(
      false
    );
    expect(parse({ type: "update_morning_brief", payload: { hour: 24 } }).success).toBe(false);
    expect(
      parse({ type: "toggle_focus", payload: { active: true, durationMinutes: 1 } }).success
    ).toBe(false);
    expect(parse({ type: "toggle_pause", payload: { paused: "yes" } }).success).toBe(false);
    expect(parse({ type: "drop_database" }).success).toBe(false);
  });

  it("rejects prototype-polluting chat ids and oversized text", () => {
    expect(
      parse({ type: "rename_chat", payload: { chatId: "__proto__", name: "x" } }).success
    ).toBe(false);
    expect(parse({ type: "add_task", payload: { title: "t".repeat(301) } }).success).toBe(false);
    expect(parse({ type: "update_persona", payload: { voiceDna: "v".repeat(8001) } }).success).toBe(
      false
    );
  });
});

describe("dashboard GET query schema", () => {
  it("accepts the known views and rejects unknown values", () => {
    expect(dashboardQuerySchema.safeParse({}).success).toBe(true);
    expect(dashboardQuerySchema.safeParse({ view: "status" }).success).toBe(true);
    expect(dashboardQuerySchema.safeParse({ export: "backup" }).success).toBe(true);
    expect(dashboardQuerySchema.safeParse({ chatHistory: "123@g.us" }).success).toBe(true);
    expect(dashboardQuerySchema.safeParse({ view: "everything" }).success).toBe(false);
    expect(dashboardQuerySchema.safeParse({ chatHistory: "constructor" }).success).toBe(false);
  });
});
