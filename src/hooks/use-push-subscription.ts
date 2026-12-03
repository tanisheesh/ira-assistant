"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { readJsonSafely } from "@/lib/ira-chat-merge";
import type { ToastTone } from "./use-dashboard";

/** `checking` until the browser and `/api/push` answer; `error` means the check itself failed. */
export type PushStatus = "checking" | "unsupported" | "error" | "unconfigured" | "ready";

const pushStatusSchema = z.object({
  configured: z.boolean().optional(),
  publicKey: z.string().nullable().optional(),
  subscriptionCount: z.number().optional(),
});

const pushActionSchema = z.object({
  ok: z.boolean().optional(),
  sent: z.number().optional(),
  subscriptionCount: z.number().optional(),
});

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const output = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i++) output[i] = rawData.charCodeAt(i);
  return output;
}

function browserSupportsPush(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function postPush(body: Record<string, unknown>) {
  const res = await fetch("/api/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const parsed = pushActionSchema.safeParse(await readJsonSafely<unknown>(res));
  return { ok: res.ok, json: parsed.success ? parsed.data : {} };
}

/** Web Push opt-in for this browser: status check, subscribe, unsubscribe and test send. */
export function usePushSubscription(onNotify: (message: string, tone?: ToastTone) => void) {
  const [status, setStatus] = useState<PushStatus>("checking");
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [deviceCount, setDeviceCount] = useState(0);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!browserSupportsPush()) {
      setStatus("unsupported");
      return;
    }
    setStatus("checking");
    setPermission(Notification.permission);
    try {
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      const existing = await reg.pushManager.getSubscription();
      const res = await fetch("/api/push", { cache: "no-store" });
      const parsed = pushStatusSchema.safeParse(await readJsonSafely<unknown>(res));
      if (!res.ok || !parsed.success) {
        setStatus("error");
        return;
      }
      setPublicKey(parsed.data.publicKey ?? null);
      setDeviceCount(parsed.data.subscriptionCount ?? 0);
      setSubscribed(Boolean(existing));
      setStatus(parsed.data.configured ? "ready" : "unconfigured");
    } catch {
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  const run = async (action: () => Promise<void>, failure: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch {
      onNotify(failure, "error");
    } finally {
      setBusy(false);
    }
  };

  const enable = () =>
    run(async () => {
      if (status !== "ready" || !publicKey) return;
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== "granted") {
        onNotify(
          "Notification permission blocked — enable it in Android/browser settings",
          "error"
        );
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ||
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }));
      const rawSub = sub.toJSON();
      const { ok, json } = await postPush({
        action: "subscribe",
        subscription: {
          endpoint: rawSub.endpoint,
          expirationTime: rawSub.expirationTime ?? null,
          keys: rawSub.keys,
        },
      });
      if (!ok) {
        onNotify("Failed to save push subscription", "error");
        return;
      }
      setSubscribed(true);
      setDeviceCount((n) => json.subscriptionCount ?? n + 1);
      onNotify("Phone notifications enabled");
    }, "Could not enable push notifications on this device");

  const disable = () =>
    run(async () => {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await postPush({ action: "unsubscribe", endpoint: existing.endpoint });
        await existing.unsubscribe();
      }
      setSubscribed(false);
      await refresh();
      onNotify("Push notifications disabled on this device");
    }, "Could not disable push notifications");

  const sendTest = () =>
    run(async () => {
      const { ok, json } = await postPush({ action: "test" });
      if (!ok || !json.ok) {
        onNotify("Test notification failed", "error");
        return;
      }
      onNotify(
        json.sent && json.sent > 0
          ? `Test notification sent to ${json.sent} device(s)`
          : "No subscribed devices yet — enable notifications first"
      );
    }, "Could not reach push endpoint");

  return { status, subscribed, deviceCount, permission, busy, refresh, enable, disable, sendTest };
}
