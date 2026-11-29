import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockSetVapidDetails, mockSendNotification } = vi.hoisted(() => ({
  mockSetVapidDetails: vi.fn(),
  mockSendNotification: vi.fn(),
}));

vi.mock("web-push", () => ({
  setVapidDetails: mockSetVapidDetails,
  sendNotification: mockSendNotification,
}));

import {
  listPushSubscriptions,
  removePushSubscription,
  savePushSubscription,
  sendOwnerPushNotification,
} from "@/lib/push";

describe("Ira Web Push subscription store & dispatcher", () => {
  const prevRedis = process.env.UPSTASH_REDIS_REST_URL;
  const prevPub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const prevPriv = process.env.VAPID_PRIVATE_KEY;

  beforeEach(async () => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    mockSetVapidDetails.mockReset();
    mockSendNotification.mockReset();
    const existing = await listPushSubscriptions(true);
    for (const s of existing) {
      await removePushSubscription(s.endpoint);
    }
  });

  afterEach(() => {
    if (prevRedis === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevRedis;
    if (prevPub === undefined) delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    else process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = prevPub;
    if (prevPriv === undefined) delete process.env.VAPID_PRIVATE_KEY;
    else process.env.VAPID_PRIVATE_KEY = prevPriv;
  });

  it("saves, deduplicates, and removes push subscriptions cleanly", async () => {
    const subA = {
      endpoint: "https://fcm.googleapis.com/fcm/send/device-a",
      keys: { p256dh: "test-p256dh-key-device-a", auth: "test-auth-a" },
    };
    const subB = {
      endpoint: "https://fcm.googleapis.com/fcm/send/device-b",
      keys: { p256dh: "test-p256dh-key-device-b", auth: "test-auth-b" },
    };

    await savePushSubscription(subA);
    await savePushSubscription(subA);
    await savePushSubscription(subB);

    const list = await listPushSubscriptions(true);
    expect(list).toHaveLength(2);

    expect(await removePushSubscription(subA.endpoint)).toBe(1);
    expect((await listPushSubscriptions(true)).map((s) => s.endpoint)).toEqual([subB.endpoint]);
  });

  it("dispatches push notifications and auto-prunes expired 410 endpoints", async () => {
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "mock-public-vapid-key";
    process.env.VAPID_PRIVATE_KEY = "mock-private-vapid-key";

    await savePushSubscription({
      endpoint: "https://fcm.googleapis.com/fcm/send/live-device",
      keys: { p256dh: "test-p256dh-key-live", auth: "test-auth-live" },
    });
    await savePushSubscription({
      endpoint: "https://fcm.googleapis.com/fcm/send/expired-device",
      keys: { p256dh: "test-p256dh-key-expired", auth: "test-auth-expired" },
    });

    mockSendNotification.mockImplementation(async (sub: { endpoint: string }) => {
      if (sub.endpoint.includes("expired-device")) {
        const err = Object.assign(new Error("Gone"), { statusCode: 410 });
        throw err;
      }
      return { statusCode: 201, headers: {}, body: "" };
    });

    const res = await sendOwnerPushNotification({
      title: "Reminder Sent",
      body: "Pinged @DevLead",
      tag: "ira-reminder",
    });

    expect(mockSetVapidDetails).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ sent: 1, failed: 1, pruned: 1 });
    const remaining = await listPushSubscriptions(true);
    expect(remaining.map((s) => s.endpoint)).toEqual([
      "https://fcm.googleapis.com/fcm/send/live-device",
    ]);
  });
});
