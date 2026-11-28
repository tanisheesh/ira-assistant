"use client";

import { useEffect, useState } from "react";

type HealthState = "checking" | "ok" | "degraded";

export interface SiteFooterProps {
  /** Health check URL polled on mount (defaults to "/api/health"). */
  healthEndpoint?: string;
  /** Optional interactive API docs URL (e.g. "/api-docs"). */
  apiDocsHref?: string;
  /** Optional extra Tailwind classes for layout integration. */
  className?: string;
}

const STATUS_META: Record<HealthState, { dotClass: string; label: string }> = {
  checking: {
    dotClass: "bg-zinc-400",
    label: "Checking status...",
  },
  ok: {
    dotClass: "bg-emerald-500",
    label: "All Systems Functional",
  },
  degraded: {
    dotClass: "bg-amber-500",
    label: "System Degraded",
  },
};

export function SiteFooter({
  healthEndpoint = "/api/health",
  apiDocsHref = "/api-docs",
  className = "",
}: SiteFooterProps) {
  const [health, setHealth] = useState<HealthState>("checking");
  const currentYear = new Date().getFullYear();

  useEffect(() => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);

    async function checkHealth() {
      try {
        const res = await fetch(healthEndpoint, {
          cache: "no-store",
          signal: controller.signal,
        });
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
      } catch {
        if (!controller.signal.aborted) {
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

  const { dotClass, label } = STATUS_META[health];

  return (
    <footer
      className={`border-t border-white/[0.08] py-5 px-5 sm:px-8 text-xs text-zinc-400 ${className}`.trim()}
    >
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 sm:flex-row">
        <p className="text-center sm:text-left">
          © <span suppressHydrationWarning>{currentYear}</span> |{" "}
          <a
            href="https://tanisheesh.in"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-zinc-100 underline-offset-4 transition-colors hover:text-[#E8925A] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E8925A]"
          >
            Tanish Poddar
          </a>{" "}
          — crafted with{" "}
          <span aria-hidden="true" className="text-red-500">
            ❤
          </span>
        </p>

        <div className="flex items-center gap-4" aria-live="polite">
          <a
            href={healthEndpoint}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 text-zinc-300 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E8925A]"
          >
            <span
              aria-hidden="true"
              className={`inline-block h-2 w-2 rounded-full ${dotClass}`}
            />
            <span>{label}</span>
          </a>

          {apiDocsHref ? (
            <>
              <span aria-hidden="true" className="text-zinc-600">
                ·
              </span>
              <a
                href={apiDocsHref}
                className="text-zinc-300 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E8925A]"
              >
                API Docs
              </a>
            </>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
