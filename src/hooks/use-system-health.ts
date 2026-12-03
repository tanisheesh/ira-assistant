"use client";

import { useEffect, useState } from "react";
import { logger } from "@/lib/logger";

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
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 5000);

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
        // An unmount abort is expected; a timeout or any other failure means the API is unhealthy.
        if (timedOut || !controller.signal.aborted) {
          logger.warn("SystemHealth", "Health check failed", { err: String(err) });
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
