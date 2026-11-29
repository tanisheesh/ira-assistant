"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Bell, BellOff, Send } from "lucide-react";

interface PushNotificationsCardProps {
  onNotify: (message: string) => void;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function PushNotificationsCard({ onNotify }: PushNotificationsCardProps) {
  const [supported, setSupported] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [deviceCount, setDeviceCount] = useState(0);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [busy, setBusy] = useState(false);

  const syncPushState = useCallback(async () => {
    const canPush =
      typeof window !== "undefined" &&
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window;
    if (!canPush) {
      return {
        supported: false,
        configured: false,
        publicKey: null as string | null,
        subscribed: false,
        deviceCount: 0,
        permission: "default" as NotificationPermission,
      };
    }

    try {
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      const existingSub = await reg.pushManager.getSubscription();
      const res = await fetch("/api/push", { cache: "no-store" });
      let nextConfigured = false;
      let nextPublicKey: string | null = null;
      let nextCount = 0;

      if (res.ok) {
        const json = (await res.json()) as {
          configured?: boolean;
          publicKey?: string | null;
          subscriptionCount?: number;
        };
        nextConfigured = Boolean(json.configured);
        nextPublicKey = json.publicKey || null;
        nextCount = json.subscriptionCount || 0;
      }

      return {
        supported: true,
        configured: nextConfigured,
        publicKey: nextPublicKey,
        subscribed: Boolean(existingSub),
        deviceCount: nextCount,
        permission: Notification.permission,
      };
    } catch {
      return {
        supported: true,
        configured: false,
        publicKey: null as string | null,
        subscribed: false,
        deviceCount: 0,
        permission: Notification.permission,
      };
    }
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      const state = await syncPushState();
      if (!active) return;
      setSupported(state.supported);
      setConfigured(state.configured);
      setPublicKey(state.publicKey);
      setSubscribed(state.subscribed);
      setDeviceCount(state.deviceCount);
      setPermission(state.permission);
    };
    void init();
    return () => {
      active = false;
    };
  }, [syncPushState]);

  const handleEnable = async () => {
    if (!supported || !publicKey || busy) return;
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== "granted") {
        onNotify("Notification permission blocked — enable it in Android/browser settings");
        return;
      }

      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      const sub =
        existing ||
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        }));

      const rawSub = sub.toJSON();
      const res = await fetch("/api/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "subscribe",
          subscription: {
            endpoint: rawSub.endpoint,
            expirationTime: rawSub.expirationTime ?? null,
            keys: rawSub.keys,
          },
        }),
      });

      if (res.ok) {
        const json = (await res.json()) as { subscriptionCount?: number };
        setSubscribed(true);
        setDeviceCount(json.subscriptionCount ?? deviceCount + 1);
        onNotify("Phone notifications enabled");
      } else {
        onNotify("Failed to save push subscription");
      }
    } catch {
      onNotify("Could not enable push notifications on this device");
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    if (!supported || busy) return;
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await fetch("/api/push", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "unsubscribe", endpoint: existing.endpoint }),
        });
        await existing.unsubscribe();
      }
      setSubscribed(false);
      const refreshed = await syncPushState();
      setDeviceCount(refreshed.deviceCount);
      onNotify("Push notifications disabled on this device");
    } catch {
      onNotify("Could not disable push notifications");
    } finally {
      setBusy(false);
    }
  };

  const handleSendTest = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "test" }),
      });
      const json = (await res.json()) as { ok?: boolean; sent?: number };
      if (res.ok && json.ok) {
        onNotify(
          json.sent && json.sent > 0
            ? `Test notification sent to ${json.sent} device(s)`
            : "No subscribed devices yet — enable notifications first"
        );
      } else {
        onNotify("Test notification failed");
      }
    } catch {
      onNotify("Could not reach push endpoint");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pt-4 border-t border-white/[0.06] space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-[#F5F4F0]">Phone &amp; Push Notifications</div>
          <p className="text-xs text-[#8B8A84] mt-0.5">
            {!supported
              ? "Not supported in this browser."
              : !configured
                ? "Configure VAPID keys to enable Android APK & desktop push alerts."
                : permission === "denied"
                  ? "Blocked in system settings — allow notifications for Ira to receive alerts."
                  : subscribed
                    ? `Active on this device · ${deviceCount} device(s) subscribed for reminders, Focus pings & PR alerts.`
                    : `Receive instant lock-screen alerts for reminders, Focus pings, and Introbot PR updates.`}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
          {subscribed ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSendTest()}
                className="flex-1 sm:flex-none h-9 sm:h-8 px-3 rounded-md border border-white/[0.12] bg-[#141417] hover:bg-[#1C1C20] text-[#F5F4F0] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5 text-[#E8925A]" aria-hidden="true" />
                <span>Test</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDisable()}
                className="flex-1 sm:flex-none h-9 sm:h-8 px-3 rounded-md border border-white/[0.12] bg-[#141417] hover:bg-rose-500/15 hover:border-rose-500/30 hover:text-rose-200 text-[#B4B2AC] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Disable</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy || !supported || !configured}
              onClick={() => void handleEnable()}
              className="w-full sm:w-auto h-9 sm:h-8 px-3 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35 whitespace-nowrap"
            >
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{busy ? "Enabling..." : "Enable Push"}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
