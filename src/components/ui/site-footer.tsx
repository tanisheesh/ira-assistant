"use client";

import { useEffect, useState } from "react";

type HealthState = "checking" | "ok" | "degraded";

export interface SiteFooterProps {
  healthEndpoint?: string;
  apiDocsHref?: string;
  privacyHref?: string | null;
  termsHref?: string | null;
  sponsorHref?: string | null;
  coffeeHref?: string | null;
  className?: string;
}

const STATUS_META: Record<HealthState, { dotClass: string; label: string }> = {
  checking: {
    dotClass: "bg-zinc-400",
    label: "Checking status...",
  },
  ok: {
    dotClass: "bg-emerald-400",
    label: "All Systems Functional",
  },
  degraded: {
    dotClass: "bg-amber-400",
    label: "System Degraded",
  },
};

export function SiteFooter({
  healthEndpoint = "/api/health",
  apiDocsHref = "/api-docs",
  privacyHref = "/privacy",
  termsHref = "/terms",
  sponsorHref = "https://github.com/sponsors/tanisheesh",
  coffeeHref = "https://buymeacoffee.com/tanisheesh",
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
  const linkClass =
    "text-[#B4B2AC] transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2";

  return (
    <footer
      className={`border-t border-white/[0.08] bg-[#0D0D10] py-4 sm:py-3.5 px-4 sm:px-6 text-[11px] text-[#8B8A84] shrink-0 ${className}`.trim()}
    >
      <div className="mx-auto flex w-full flex-col items-center justify-between gap-2.5 sm:flex-row">
        <p className="text-center sm:text-left">
          © <span suppressHydrationWarning>{currentYear}</span> |{" "}
          <a
            href="https://tanisheesh.in"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#F5F4F0] underline-offset-4 transition-colors hover:text-[#E8925A] hover:underline"
          >
            Tanish Poddar
          </a>{" "}
          — crafted with{" "}
          <span aria-hidden="true" className="text-rose-500">
            ❤
          </span>
        </p>

        <nav
          aria-label="Footer links and system status"
          className="flex flex-wrap items-center justify-center gap-x-3.5 sm:gap-x-3 gap-y-2 sm:gap-y-1.5 font-mono"
        >
          <a
            href={healthEndpoint}
            target="_blank"
            rel="noopener noreferrer"
            aria-live="polite"
            className={`inline-flex items-center justify-center gap-1.5 w-full sm:w-auto ${linkClass}`}
          >
            <span
              aria-hidden="true"
              className={`inline-block h-1.5 w-1.5 rounded-full ${dotClass}`}
            />
            <span>{label}</span>
          </a>

          {apiDocsHref ? (
            <>
              <span aria-hidden="true" className="hidden sm:inline text-white/20">
                ·
              </span>
              <a href={apiDocsHref} className={linkClass}>
                API Docs
              </a>
            </>
          ) : null}

          {privacyHref ? (
            <>
              <span aria-hidden="true" className="hidden sm:inline text-white/20">
                ·
              </span>
              <a href={privacyHref} className={linkClass}>
                Privacy
              </a>
            </>
          ) : null}

          {termsHref ? (
            <>
              <span aria-hidden="true" className="hidden sm:inline text-white/20">
                ·
              </span>
              <a href={termsHref} className={linkClass}>
                Terms
              </a>
            </>
          ) : null}

          {sponsorHref ? (
            <>
              <span aria-hidden="true" className="hidden sm:inline text-white/20">
                ·
              </span>
              <a
                href={sponsorHref}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1 ${linkClass}`}
              >
                <span aria-hidden="true" className="text-pink-400">
                  ♥
                </span>
                <span>Sponsor</span>
              </a>
            </>
          ) : null}

          {coffeeHref ? (
            <>
              <span aria-hidden="true" className="hidden sm:inline text-white/20">
                ·
              </span>
              <a href={coffeeHref} target="_blank" rel="noopener noreferrer" className={linkClass}>
                Buy Me a Coffee
              </a>
            </>
          ) : null}
        </nav>
      </div>
    </footer>
  );
}
