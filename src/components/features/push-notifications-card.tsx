"use client";

import { Bell, BellOff, RotateCw, Send } from "lucide-react";
import type { ToastTone } from "@/hooks/use-dashboard";
import { usePushSubscription } from "@/hooks/use-push-subscription";

interface PushNotificationsCardProps {
  onNotify: (message: string, tone?: ToastTone) => void;
}

export function PushNotificationsCard({ onNotify }: PushNotificationsCardProps) {
  const { status, subscribed, deviceCount, permission, busy, refresh, enable, disable, sendTest } =
    usePushSubscription(onNotify);

  return (
    <div className="pt-4 border-t border-white/[0.06] space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">Phone &amp; Push Notifications</div>
          <p className="text-xs text-ink-muted mt-0.5">
            {status === "checking"
              ? "Checking notification support on this device..."
              : status === "unsupported"
                ? "Not supported in this browser."
                : status === "error"
                  ? "Couldn't check push status. Check your connection and retry."
                  : status === "unconfigured"
                    ? "Push keys (VAPID) are not configured on the server yet."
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
                onClick={() => void sendTest()}
                className="flex-1 sm:flex-none h-10 sm:h-8 px-3 rounded-md border border-white/[0.12] bg-surface hover:bg-surface-hover text-ink text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>Test</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void disable()}
                className="flex-1 sm:flex-none h-10 sm:h-8 px-3 rounded-md border border-white/[0.12] bg-surface hover:bg-rose-500/15 hover:border-rose-500/30 hover:text-rose-200 text-ink-secondary text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Disable</span>
              </button>
            </>
          ) : status === "error" ? (
            <button
              type="button"
              onClick={() => void refresh()}
              className="w-full sm:w-auto h-10 sm:h-8 px-3 rounded-md border border-white/[0.12] bg-surface hover:bg-surface-hover text-ink text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || status !== "ready"}
              onClick={() => void enable()}
              className="w-full sm:w-auto h-10 sm:h-8 px-3 rounded-md bg-ink hover:bg-accent text-canvas text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35 whitespace-nowrap"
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
