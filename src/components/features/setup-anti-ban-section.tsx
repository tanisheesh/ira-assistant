import { DashboardState } from "@/lib/dashboard-state";

/** Live send counters and the anti-ban layers protecting the linked account. */
export function SetupAntiBanSection({ data }: { data: DashboardState | null }) {
  return (
    <section className="p-4 sm:p-6 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
          6-Layer Anti-Ban Shield
        </h2>
        <span className="font-mono text-[11px] tabular-nums text-emerald-400">
          {data?.antiBan?.sentLastMinute ?? 0}/{data?.antiBan?.maxPerMinute ?? 5}m ·{" "}
          {data?.antiBan?.sentLastHour ?? 0}/{data?.antiBan?.maxPerHour ?? 35}h ·{" "}
          {data?.antiBan?.sentToday ?? 0}/{data?.antiBan?.maxPerDay ?? 150}d
        </span>
      </div>

      <div className="divide-y divide-white/[0.06] text-xs">
        {[
          [
            "Linked Account",
            `${data?.workerStatus?.ownerName || "—"} (${data?.workerStatus?.ownerJid?.split("@")[0] || "offline"})`,
          ],
          ["Fingerprint", "Ubuntu Chrome · Stealth · markOnline off"],
          ["Pacing", "Reading pause + typing + staggered reminders"],
          ["Velocity Caps", "5/min · 35/hr · 150/day · 4s chat cooldown"],
          ["Group Sync", "24h Redis cache (0 IQ flood on reconnect)"],
          ["Worker Lock", data?.antiBan?.workerLockOwner || "Dedicated Render"],
        ].map(([k, v]) => (
          <div
            key={k}
            className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
          >
            <span className="text-ink-secondary">{k}</span>
            <span className="font-mono text-[11px] text-ink-muted break-all">{v}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
