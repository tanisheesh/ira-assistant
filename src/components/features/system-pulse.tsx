"use client";

import { AlertTriangle, Radio } from "lucide-react";
import { DashboardState } from "@/lib/dashboard-state";
import { countOrUnknown } from "@/lib/display-format";

/** Bar width in percent; 0 when either side is unknown. */
function percentOf(value: number | undefined, max: number | undefined): number {
  if (!value || !max || max <= 0) return 0;
  return Math.min(100, Math.round((value / max) * 100));
}

type ReceiveHealth = NonNullable<DashboardState["workerStatus"]["receiveHealth"]>;

function formatAgo(iso: string | null, nowMs: number): string {
  if (!iso) return "never";
  if (!Number.isFinite(nowMs)) return new Date(iso).toLocaleTimeString();
  const mins = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

/** Inbound-receive telemetry: makes a connected-but-deaf WhatsApp socket visible. */
function ReceiveHealthRow({ health, heartbeat }: { health?: ReceiveHealth; heartbeat?: string }) {
  if (!health) return null;
  const warning = health.needsRelink
    ? "Receiving stopped. Relink from Settings → Link / New QR."
    : health.deafSuspect
      ? "Receiving stalled. Auto-recovery in progress."
      : null;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
        <span className="inline-flex items-center gap-1.5 text-ink-secondary">
          <Radio className="w-3 h-3" aria-hidden="true" />
          Last Received
        </span>
        <span className="text-ink truncate">
          {formatAgo(health.lastDecodedAt, heartbeat ? Date.parse(heartbeat) : NaN)} ·{" "}
          {health.decodedLastHour}/h
          {health.stubsLastHour > 0 ? ` · ${health.stubsLastHour} failed` : ""}
        </span>
      </div>
      {warning ? (
        <p
          role="status"
          className="flex items-start gap-1.5 rounded-md border border-[#F87171]/30 bg-[#F87171]/[0.06] px-2.5 py-2 text-[11px] text-[#FCA5A5]"
        >
          <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
          <span>{warning}</span>
        </p>
      ) : null}
    </div>
  );
}

export function SystemPulse({
  data,
  allChatsCount,
}: {
  data: DashboardState;
  allChatsCount: number;
}) {
  const { used: paidUsed, limit: paidLimit } = data.paidAiUsage;
  const paidPct = percentOf(paidUsed, paidLimit);
  const ab = data.antiBan;
  const dayPct = percentOf(ab.sentToday, ab.maxPerDay);

  return (
    <section className="p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="font-mono text-[11px] uppercase tracking-wider text-ink-muted shrink-0">
          System Pulse
        </h2>
        <span className="font-mono text-[10px] text-accent truncate max-w-full">
          {data.config.groqModel}
        </span>
      </div>

      <div className="grid grid-cols-3 border border-white/[0.08] rounded-md divide-x divide-white/[0.08] bg-[#111114]">
        {[
          ["Messages", (data.workerStatus.totalMessagesRead ?? 0).toLocaleString()],
          ["Chats", String(allChatsCount)],
          ["Memories", String(data.memories.length)],
        ].map(([label, val]) => (
          <div key={label} className="px-2.5 sm:px-3 py-2.5 min-w-0">
            <div className="font-mono text-[10px] text-ink-muted truncate">{label}</div>
            <div className="text-sm font-semibold tabular-nums text-ink mt-0.5 truncate">{val}</div>
          </div>
        ))}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
          <span className="text-ink-secondary">Paid AI Today</span>
          <span className="text-ink">
            {paidUsed} / {paidLimit}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Paid AI calls used today"
          aria-valuemin={0}
          aria-valuemax={paidLimit}
          aria-valuenow={paidUsed}
          className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden"
        >
          <div
            className="h-full rounded-full bg-accent transition-all"
            style={{ width: `${paidPct}%` }}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
          <span className="text-ink-secondary">Anti-Ban Daily</span>
          <span className="text-emerald-400">
            {countOrUnknown(ab.sentToday)} / {countOrUnknown(ab.maxPerDay)} · {ab.sentLastMinute}/
            {ab.maxPerMinute}m
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="WhatsApp sends used today"
          aria-valuemin={0}
          aria-valuemax={ab.maxPerDay}
          aria-valuenow={ab.sentToday}
          className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden"
        >
          <div
            className="h-full rounded-full bg-emerald-400 transition-all"
            style={{ width: `${dayPct}%` }}
          />
        </div>
      </div>

      <ReceiveHealthRow
        health={data.workerStatus.receiveHealth}
        heartbeat={data.workerStatus.lastHeartbeat}
      />
    </section>
  );
}
