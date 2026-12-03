"use client";

import { useEffect, useState } from "react";

export type SystemHealthState = "checking" | "ok" | "degraded";

export const SYSTEM_HEALTH_META: Record<SystemHealthState, { dotClass: string; label: string }> = {
  checking: { dotClass: "bg-zinc-400", label: "Checking status..." },
  ok: { dotClass: "bg-emerald-400", label: "All Systems Functional" },
  degraded: { dotClass: "bg-amber-400", label: "System Degraded" },
};

/** One-shot live health probe (5s timeout) used by the site footer and the dashboard sidebar. */
export function useSystemHealth(healthEndpoint = "/api/health"): SystemHealthState {
  const [health, setHealth] = useState<SystemHealthState>("checking");

  useEffect(() => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);

    async function checkHealth() {
      try {
        const res = await fetch(healthEndpoint, { cache: "no-store", signal: controller.signal });
        if (!res.ok) {
          setHealth("degraded");
          return;
        }
        const data: unknown = await res.json();
        const status =
          typeof data === "object" && data !== null && "status" in data
            ? (data as { status?: unknown }).status
            : undefined;
        setHealth(status === "ok" || status === "healthy" ? "ok" : "degraded");
      } catch (err) {
        // An unmount/timeout abort is expected; any other failure means the API is unhealthy.
        if (!controller.signal.aborted) {
          console.warn("Health check failed", err);
          setHealth("degraded");
        }
      } finally {
        clearTimeout(timeoutId);
      }
    }

    void checkHealth();

    return () => {
      clearTimeout(timeoutId);
      controller.abort();
    };
  }, [healthEndpoint]);

  return health;
}
