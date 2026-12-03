"use client";

import { SYSTEM_HEALTH_META, useSystemHealth } from "@/hooks/use-system-health";

/**
 * Compact credits + live system status for the private dashboard (sidebar footer and the
 * mobile Settings tab). Public pages keep the full `SiteFooter`.
 */
export function SidebarCredits({ className = "" }: { className?: string }) {
  const health = useSystemHealth();
  const { dotClass, label } = SYSTEM_HEALTH_META[health];
  const currentYear = new Date().getFullYear();

  return (
    <div className={`space-y-1 text-[10px] text-[#8B8A84] ${className}`.trim()}>
      <a
        href="/api/health"
        target="_blank"
        rel="noopener noreferrer"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 font-mono text-[#B4B2AC] transition-colors hover:text-white rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E8925A]"
      >
        <span aria-hidden="true" className={`inline-block h-1.5 w-1.5 rounded-full ${dotClass}`} />
        <span>{label}</span>
      </a>
      <p>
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
    </div>
  );
}
