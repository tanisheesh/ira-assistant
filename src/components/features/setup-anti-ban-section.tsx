import { DashboardState } from "@/lib/dashboard-state";
import { countOrUnknown, UNKNOWN } from "@/lib/display-format";

/** Live send counters and the anti-ban layers protecting the linked account. */
export function SetupAntiBanSection({ data }: { data: DashboardState }) {
  const ab = data.antiBan;
  const linkedNumber = data.workerStatus.ownerJid?.split("@")[0];
  return (
    <section className="p-4 sm:p-6 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
          6-Layer Anti-Ban Shield
        </h2>
        <span className="font-mono text-[11px] tabular-nums text-emerald-400">
          {ab.sentLastMinute}/{ab.maxPerMinute}m · {ab.sentLastHour}/{ab.maxPerHour}h ·{" "}
          {countOrUnknown(ab.sentToday)}/{countOrUnknown(ab.maxPerDay)}d
        </span>
      </div>

      <div className="divide-y divide-white/[0.06] text-xs">
        {[
          [
            "Linked Account",
            linkedNumber
              ? `${data.workerStatus.ownerName || UNKNOWN} (${linkedNumber})`
              : "Not linked",
          ],
          ["Fingerprint", "Ubuntu Chrome · Stealth · markOnline off"],
          ["Pacing", "Reading pause + typing + staggered reminders"],
          [
            "Velocity Caps",
            `${ab.maxPerMinute}/min · ${ab.maxPerHour}/hr · ${countOrUnknown(ab.maxPerDay)}/day · ${Math.round(ab.chatCooldownMs / 1000)}s chat cooldown`,
          ],
          ["Group Sync", "24h Redis cache (0 IQ flood on reconnect)"],
          ["Worker Lock", ab.workerLockOwner || "Not held"],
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
