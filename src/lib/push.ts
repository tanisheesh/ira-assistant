import { type PushSubscription, sendNotification, setVapidDetails } from "web-push";
import { logger } from "./logger";
import { readKey, writeKey } from "./store/redis-core";

const PUSH_SUBS_KEY = "ira:push:subs:v1";
const MAX_STORED_DEVICES = 10;

export interface StoredPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
  createdAt: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}

export function getVapidPublicKey(): string | null {
  const key =
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || process.env.VAPID_PUBLIC_KEY?.trim();
  return key || null;
}

function getVapidPrivateKey(): string | null {
  return process.env.VAPID_PRIVATE_KEY?.trim() || null;
}

function getVapidSubject(): string {
  return process.env.VAPID_SUBJECT?.trim() || "mailto:hi@tanisheesh.in";
}

export function isPushConfigured(): boolean {
  return Boolean(getVapidPublicKey() && getVapidPrivateKey());
}

export async function listPushSubscriptions(
  forceRefresh = false
): Promise<StoredPushSubscription[]> {
  return readKey<StoredPushSubscription[]>(PUSH_SUBS_KEY, [], forceRefresh, 15_000);
}

export async function savePushSubscription(
  sub: Omit<StoredPushSubscription, "createdAt">
): Promise<StoredPushSubscription[]> {
  const existing = await listPushSubscriptions(true);
  const filtered = existing.filter((s) => s.endpoint !== sub.endpoint);
  const entry: StoredPushSubscription = {
    endpoint: sub.endpoint,
    expirationTime: sub.expirationTime ?? null,
    keys: {
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
    },
    userAgent: sub.userAgent?.slice(0, 140),
    createdAt: new Date().toISOString(),
  };
  const next = [entry, ...filtered].slice(0, MAX_STORED_DEVICES);
  await writeKey(PUSH_SUBS_KEY, next);
  return next;
}

export async function removePushSubscription(endpoint: string): Promise<number> {
  const existing = await listPushSubscriptions(true);
  const next = existing.filter((s) => s.endpoint !== endpoint);
  const removed = existing.length - next.length;
  if (removed > 0) {
    await writeKey(PUSH_SUBS_KEY, next);
  }
  return removed;
}

/**
 * Dispatches a native Web Push notification to all subscribed owner devices (Android TWA APK + Desktop).
 * Automatically prunes expired 404/410 push endpoints and never throws into callers.
 */
export async function sendOwnerPushNotification(
  payload: PushNotificationPayload
): Promise<{ sent: number; failed: number; pruned: number }> {
  const publicKey = getVapidPublicKey();
  const privateKey = getVapidPrivateKey();
  if (!publicKey || !privateKey) {
    return { sent: 0, failed: 0, pruned: 0 };
  }

  const subs = await listPushSubscriptions(true);
  if (subs.length === 0) {
    return { sent: 0, failed: 0, pruned: 0 };
  }

  setVapidDetails(getVapidSubject(), publicKey, privateKey);

  const encoded = JSON.stringify({
    title: payload.title.slice(0, 80),
    body: payload.body.slice(0, 220),
    tag: payload.tag || "ira-update",
    url: payload.url || "/",
  });

  let sent = 0;
  let failed = 0;
  const expiredEndpoints: string[] = [];

  for (const sub of subs) {
    try {
      const target: PushSubscription = {
        endpoint: sub.endpoint,
        keys: {
          p256dh: sub.keys.p256dh,
          auth: sub.keys.auth,
        },
      };
      await sendNotification(target, encoded, {
        TTL: 3600,
        urgency: "high",
        timeout: 6000,
      });
      sent++;
    } catch (err) {
      failed++;
      const statusCode =
        typeof err === "object" && err !== null && "statusCode" in err
          ? Number((err as { statusCode?: unknown }).statusCode)
          : 0;
      if (statusCode === 404 || statusCode === 410) {
        expiredEndpoints.push(sub.endpoint);
      } else {
        logger.warn("IraPush", "Push notification delivery failed", {
          statusCode,
          err: String(err),
        });
      }
    }
  }

  if (expiredEndpoints.length > 0) {
    const expiredSet = new Set(expiredEndpoints);
    const remaining = subs.filter((s) => !expiredSet.has(s.endpoint));
    await writeKey(PUSH_SUBS_KEY, remaining);
  }

  return { sent, failed, pruned: expiredEndpoints.length };
}
