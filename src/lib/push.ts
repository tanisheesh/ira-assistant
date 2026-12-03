import { type PushSubscription, sendNotification, setVapidDetails } from "web-push";
import { isAllowedPushEndpoint } from "./push-endpoint";
import { logger } from "./logger";
import { KEEP, updateJsonKey } from "./store/cas";
import { readKey } from "./store/redis-core";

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
  return updateJsonKey<StoredPushSubscription[]>(PUSH_SUBS_KEY, [], (existing) =>
    [entry, ...existing.filter((s) => s.endpoint !== sub.endpoint)].slice(0, MAX_STORED_DEVICES)
  );
}

export async function removePushSubscription(endpoint: string): Promise<number> {
  let removed = 0;
  await updateJsonKey<StoredPushSubscription[]>(PUSH_SUBS_KEY, [], (existing) => {
    const next = existing.filter((s) => s.endpoint !== endpoint);
    removed = existing.length - next.length;
    return removed > 0 ? next : KEEP;
  });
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
    // Defense in depth: never POST to a stored endpoint outside the browser push services.
    if (!isAllowedPushEndpoint(sub.endpoint)) {
      expiredEndpoints.push(sub.endpoint);
      continue;
    }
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
    await updateJsonKey<StoredPushSubscription[]>(PUSH_SUBS_KEY, [], (existing) =>
      existing.filter((s) => !expiredSet.has(s.endpoint))
    );
  }

  return { sent, failed, pruned: expiredEndpoints.length };
}
