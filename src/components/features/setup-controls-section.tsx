"use client";

import type { ToastTone } from "@/hooks/use-dashboard";
import { useState } from "react";
import { Clock, Pause, Play } from "lucide-react";
import { clockTime, timeZoneLabel } from "@/lib/display-format";
import { openNativePicker } from "@/lib/native-picker";
import { DashboardState } from "@/lib/dashboard-state";
import { PushNotificationsCard } from "./push-notifications-card";

interface SetupControlsSectionProps {
  data: DashboardState;
  isPaused: boolean;
  onTogglePause: () => Promise<unknown>;
  onToggleFocus: () => Promise<unknown>;
  onToggleMorningBrief: () => Promise<unknown>;
  onUpdateMorningBriefTime: (hour: number, minute: number) => Promise<unknown>;
  onNotify: (msg: string, tone?: ToastTone) => void;
}

/** Kill switch, focus mode, morning brief schedule and push notifications. */
export function SetupControlsSection({
  data,
  isPaused,
  onTogglePause,
  onToggleFocus,
  onToggleMorningBrief,
  onUpdateMorningBriefTime,
  onNotify,
}: SetupControlsSectionProps) {
  const { morningBrief, focusMode } = data;
  const zone = timeZoneLabel(data.config.timezone);
  const focusUntil = clockTime(focusMode.untilISO, data.config.timezone);
  const currentBriefTime = `${String(morningBrief.hour).padStart(2, "0")}:${String(
    morningBrief.minute
  ).padStart(2, "0")}`;
  const [briefTimeDraft, setBriefTimeDraft] = useState<string | null>(null);
  const effectiveBriefTime = briefTimeDraft ?? currentBriefTime;

  return (
    <section className="p-4 sm:p-6 space-y-4">
      <h2 className="font-mono text-[11px] uppercase tracking-wider text-ink-muted">
        Controls &amp; Automations
      </h2>

      {/* Assistant Kill Switch */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">Assistant Status</div>
          <p className="text-xs text-ink-muted mt-0.5">
            {isPaused
              ? "Paused — Ira ignores all incoming triggers until resumed."
              : "Active — Ira responds to your triggers across WhatsApp."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onTogglePause()}
          className={`h-10 sm:h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
            isPaused
              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25"
              : "bg-rose-500/12 text-rose-300 border border-rose-500/30 hover:bg-rose-500/20"
          }`}
        >
          {isPaused ? (
            <>
              <Play className="h-3 w-3 fill-current" aria-hidden="true" /> Resume
            </>
          ) : (
            <>
              <Pause className="h-3 w-3" aria-hidden="true" /> Pause
            </>
          )}
        </button>
      </div>

      {/* Focus Mode */}
      <div className="flex items-center justify-between gap-3 pt-3 border-t border-white/[0.06]">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">Focus / Exam Mode</div>
          <p className="text-xs text-ink-muted mt-0.5">
            Silently collects urgent DMs &amp; @mentions while you focus.
          </p>
        </div>
        <button
          type="button"
          aria-pressed={focusMode.active}
          onClick={() => void onToggleFocus()}
          className={`h-10 sm:h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
            focusMode.active
              ? "bg-accent text-canvas"
              : "bg-surface border border-white/[0.1] text-ink hover:bg-surface-hover"
          }`}
        >
          {focusMode.active ? (focusUntil ? `ON · until ${focusUntil}` : "ON") : "Turn ON"}
        </button>
      </div>

      {/* Morning Brief + Editable Time */}
      <div className="space-y-2.5 pt-3 border-t border-white/[0.06]">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-medium text-ink">Daily Morning Brief</div>
            <p className="text-xs tabular-nums text-ink-muted mt-0.5">
              Auto-sent to Self-Chat at {currentBriefTime} {zone}
            </p>
          </div>
          <button
            type="button"
            aria-pressed={morningBrief.enabled}
            aria-label={`Morning brief: ${morningBrief.enabled ? "Enabled" : "Off"}`}
            onClick={() => void onToggleMorningBrief()}
            className={`h-10 sm:h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
              morningBrief.enabled
                ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                : "bg-surface border border-white/[0.1] text-ink-muted"
            }`}
          >
            {morningBrief.enabled ? "Enabled" : "Off"}
          </button>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <label htmlFor="morning-brief-time" className="font-mono text-[11px] text-ink-muted">
            Time ({zone}):
          </label>
          <div className="relative h-10 sm:h-8 min-w-[116px] rounded-md bg-surface border border-white/[0.1] focus-within:border-accent px-2.5 flex items-center justify-between gap-2">
            <span aria-hidden="true" className="text-xs font-mono tabular-nums text-ink">
              {effectiveBriefTime}
            </span>
            <Clock className="h-3.5 w-3.5 text-accent shrink-0" aria-hidden="true" />
            <input
              id="morning-brief-time"
              data-no-focus-ring="true"
              type="time"
              value={effectiveBriefTime}
              onChange={(e) => setBriefTimeDraft(e.target.value)}
              onClick={(e) => openNativePicker(e.currentTarget)}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            />
          </div>
          {briefTimeDraft && briefTimeDraft !== currentBriefTime ? (
            <button
              type="button"
              onClick={async () => {
                const [hStr, mStr] = briefTimeDraft.split(":");
                const h = Number(hStr);
                const m = Number(mStr);
                if (Number.isFinite(h) && Number.isFinite(m)) {
                  await onUpdateMorningBriefTime(h, m);
                  setBriefTimeDraft(null);
                }
              }}
              className="h-10 sm:h-8 px-3 rounded-md bg-ink hover:bg-accent text-canvas text-xs font-semibold cursor-pointer"
            >
              Save
            </button>
          ) : null}
        </div>
      </div>

      <PushNotificationsCard onNotify={onNotify} />

      <p className="font-mono text-[10px] text-ink-muted pt-2 leading-relaxed">
        Whisper Voice · Vision · Follow-Up Radar · GitHub PRs{" "}
        {data.config.githubConfigured ? "ON" : "off"}
      </p>
    </section>
  );
}
