import { describe, expect, it } from "vitest";
import {
  dashboardPatchSchema,
  remindRequestSchema,
  requestOtpSchema,
  verifyOtpSchema,
  webhookMessageSchema,
} from "@/lib/validators";

describe("Zod API validators", () => {
  it("validates OTP request and verification schemas", () => {
    expect(requestOtpSchema.safeParse({ email: "owner@example.com" }).success).toBe(true);
    expect(requestOtpSchema.safeParse({ email: "not-an-email" }).success).toBe(false);

    expect(
      verifyOtpSchema.safeParse({ email: "owner@example.com", code: "123456" }).success
    ).toBe(true);
    expect(
      verifyOtpSchema.safeParse({ email: "owner@example.com", code: "12ab" }).success
    ).toBe(false);
  });

  it("validates webhook message payloads", () => {
    expect(
      webhookMessageSchema.safeParse({
        chatId: "123@g.us",
        text: "Ira status",
      }).success
    ).toBe(true);

    expect(webhookMessageSchema.safeParse({ chatId: "", text: "" }).success).toBe(
      false
    );
  });

  it("validates dashboard patch actions and rejects unknown action types", () => {
    expect(
      dashboardPatchSchema.safeParse({
        type: "toggle_pause",
        payload: { paused: true },
      }).success
    ).toBe(true);

    expect(
      dashboardPatchSchema.safeParse({
        type: "drop_database",
      }).success
    ).toBe(false);

    expect(remindRequestSchema.safeParse({ reminderId: "rem_123" }).success).toBe(
      true
    );
  });
});
