import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  cancelFollowUpIfReplied,
  checkAndSendFocusExpiryDigest,
  computeNextRecurrenceISO,
  registerLocalWhatsAppSender,
} from "@/lib/scheduler";
import {
  addMissedPing,
  addReminder,
  clearMissedPings,
  getFocusMode,
  getLastMemoryCompactAt,
  listMissedPings,
  listReminders,
  setFocusMode,
  setLastMemoryCompactAt,
} from "@/lib/store";

describe("Ira scheduler & persistence guards", () => {
  const prevRedis = process.env.UPSTASH_REDIS_REST_URL;

  beforeEach(async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    await clearMissedPings();
    await setFocusMode({ active: false, reason: "", untilISO: null, autoReplyInDms: false });
  });

  afterEach(() => {
    if (prevRedis === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevRedis;
  });

  it("computes daily, weekday (skipping weekend), weekly, and month-end safe recurrences", () => {
    // Future base date (Friday, 2030-01-04 04:00 UTC = 09:30 IST)
    const fridayISO = "2030-01-04T04:00:00.000Z";
    const daily = computeNextRecurrenceISO(fridayISO, "daily");
    expect(daily).toBe("2030-01-05T04:00:00.000Z");

    // Weekdays skips Saturday (Jan 5) and Sunday (Jan 6) -> Monday Jan 7
    const weekday = computeNextRecurrenceISO(fridayISO, "weekdays");
    expect(weekday).toBe("2030-01-07T04:00:00.000Z");

    const weekly = computeNextRecurrenceISO(fridayISO, "weekly");
    expect(weekly).toBe("2030-01-11T04:00:00.000Z");

    // Month-end clamping: Jan 31 -> Feb 28 (non-leap year 2030), not Mar 3!
    const jan31ISO = "2030-01-31T04:00:00.000Z";
    const monthly = computeNextRecurrenceISO(jan31ISO, "monthly");
    expect(monthly).toBe("2030-02-28T04:00:00.000Z");

    expect(computeNextRecurrenceISO(fridayISO, "none")).toBeNull();
  });

  it("auto-expires Focus Mode and sends missed pings digest to owner Self-Chat without duplicating", async () => {
    const sent: Array<{ chatId: string; text: string }> = [];
    registerLocalWhatsAppSender(async (payload) => {
      sent.push({ chatId: payload.chatId, text: payload.text });
      return true;
    });

    const expiredISO = new Date(Date.now() - 5000).toISOString();
    await setFocusMode({
      active: true,
      reason: "deep work",
      untilISO: expiredISO,
      autoReplyInDms: false,
      startedAt: new Date(Date.now() - 3600_000).toISOString(),
    });
    await addMissedPing({
      chatId: "919999988888@s.whatsapp.net",
      chatName: "Sam",
      senderName: "Sam",
      text: "Check R2 prod build ASAP",
      timestamp: new Date().toISOString(),
      isMention: false,
    });

    // A dashboard poll reading the effective state must NOT consume the expiry transition.
    expect((await getFocusMode(true)).active).toBe(false);

    const ownerJid = "919000000001@s.whatsapp.net";
    expect(await checkAndSendFocusExpiryDigest(ownerJid)).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].chatId).toBe(ownerJid);
    expect(sent[0].text).toContain("Focus Mode ended");
    expect(sent[0].text).toContain("Check R2 prod build ASAP");
    expect(sent[0].text).toContain("> Message from Ira");

    // Focus Mode disabled and missed pings cleared; repeat call sends nothing
    expect((await getFocusMode(true)).active).toBe(false);
    expect(await listMissedPings()).toHaveLength(0);
    expect(await checkAndSendFocusExpiryDigest(ownerJid)).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it("auto-cancels Follow-Up Radar reminder when target contact replies in time", async () => {
    const chatId = "120363000000111222@g.us";
    const created = await addReminder({
      id: "rem_followup_test_1",
      createdAt: new Date().toISOString(),
      status: "pending",
      chatId,
      chatName: "Project Squad",
      targetChatId: chatId,
      targetChatName: "Project Squad",
      triggerAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
      recurrence: "none",
      taskDescription: "Follow up with Sam on deployment",
      reminderMessage: "@100000000000005 gentle follow up on deployment!",
      mentionedJids: ["100000000000005@lid"],
      mentionNames: { "100000000000005@lid": "Sam" },
      watchForReplyFromJid: "100000000000005@lid",
      watchForReplyFromName: "Sam",
    });

    // Unrelated person replying does NOT cancel
    expect(await cancelFollowUpIfReplied(chatId, "999999999@lid", "Someone Else")).toBe(0);

    // Target person replying cancels the follow-up cleanly
    expect(await cancelFollowUpIfReplied(chatId, "100000000000005@lid", "Sam")).toBe(1);
    const updated = (await listReminders(chatId)).find((r) => r.id === created.id);
    expect(updated?.status).toBe("cancelled");
  });

  it("persists lastMemoryCompactAt timestamp cleanly", async () => {
    const now = Date.now();
    await setLastMemoryCompactAt(now);
    expect(await getLastMemoryCompactAt(true)).toBe(now);
  });
});
