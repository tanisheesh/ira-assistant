"use client";

import React, { useState } from "react";
import { DashboardState } from "./dashboard-types";

interface SetupTabProps {
  data: DashboardState | null;
  voiceDraft: string;
  voiceDirty: boolean;
  onChangeVoiceDraft: (val: string) => void;
  onSaveVoice: () => Promise<void>;
  onReanalyzeStyle: () => Promise<void>;
  onTrainSamples: (samplesText: string) => Promise<void>;
  onUpdateDefaultTone: (tone: string) => Promise<void>;
  onToggleFocus: () => Promise<void>;
  onToggleMorningBrief: () => Promise<void>;
}

export function SetupTab({
  data,
  voiceDraft,
  voiceDirty,
  onChangeVoiceDraft,
  onSaveVoice,
  onReanalyzeStyle,
  onTrainSamples,
  onUpdateDefaultTone,
  onToggleFocus,
  onToggleMorningBrief,
}: SetupTabProps) {
  const [sampleBatch, setSampleBatch] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false);

  const handleSave = async () => {
    setVoiceBusy(true);
    try {
      await onSaveVoice();
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleTrain = async () => {
    if (!sampleBatch.trim()) return;
    setVoiceBusy(true);
    try {
      await onTrainSamples(sampleBatch);
      setSampleBatch("");
    } finally {
      setVoiceBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 min-h-full">
      {/* Left: Voice DNA & Training */}
      <section className="xl:col-span-7 xl:border-r border-white/[0.08] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#F5F4F0]">
              {data?.config?.ownerName || "Tanish"}&apos;s Voice DNA
            </h2>
            <p className="font-mono text-[11px] tabular-nums text-[#8B8A84] mt-0.5">
              {data?.persona?.styleSamples?.length || 0} / 80 real WhatsApp samples learned
            </p>
          </div>
          <select
            aria-label="Default tone"
            value={data?.persona?.defaultTone || "casual"}
            onChange={(e) => void onUpdateDefaultTone(e.target.value)}
            className="rounded-md bg-[#141417] border border-white/[0.1] px-2.5 py-1.5 text-xs text-[#F5F4F0]"
          >
            <option value="casual">Default: Casual Hinglish</option>
            <option value="professional">Default: Professional</option>
          </select>
        </div>

        <div className="space-y-2.5">
          <label htmlFor="voice-dna-textarea" className="sr-only">
            Voice DNA prompt
          </label>
          <textarea
            id="voice-dna-textarea"
            rows={4}
            value={voiceDraft}
            onChange={(e) => onChangeVoiceDraft(e.target.value)}
            className="w-full rounded-md bg-[#141417] border border-white/[0.1] p-3 text-sm text-[#F5F4F0] leading-relaxed focus:border-[#E8925A]"
          />

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={voiceBusy}
              onClick={() => void onReanalyzeStyle()}
              className="text-xs font-mono text-[#B4B2AC] hover:text-white px-3 py-1.5 cursor-pointer"
            >
              Re-analyze
            </button>
            <button
              type="button"
              disabled={voiceBusy || !voiceDirty}
              onClick={() => void handleSave()}
              className="rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] disabled:opacity-30 text-[#09090B] text-xs font-semibold px-3.5 py-1.5 cursor-pointer transition-colors"
            >
              Save DNA
            </button>
          </div>
        </div>

        <div className="pt-5 border-t border-white/[0.08] space-y-2.5">
          <label
            htmlFor="style-samples-textarea"
            className="block font-mono text-[10px] uppercase tracking-wider text-[#8B8A84]"
          >
            Add Clean WhatsApp Style Samples
          </label>
          <textarea
            id="style-samples-textarea"
            rows={3}
            value={sampleBatch}
            onChange={(e) => setSampleBatch(e.target.value)}
            placeholder="Paste 5-10 of your own WhatsApp texts (one per line)..."
            className="w-full rounded-md bg-[#141417] border border-white/[0.1] p-3 text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] focus:border-[#E8925A]"
          />
          <button
            type="button"
            disabled={voiceBusy || !sampleBatch.trim()}
            onClick={() => void handleTrain()}
            className="rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] disabled:opacity-30 text-[#09090B] font-semibold text-xs px-3.5 py-2 transition-colors cursor-pointer"
          >
            {voiceBusy ? "Analyzing..." : "Train on samples"}
          </button>
        </div>
      </section>

      {/* Right: Automation Switches + 6-Layer Anti-Ban Spec */}
      <div className="xl:col-span-5 bg-[#0B0B0E] border-t xl:border-t-0 border-white/[0.08] divide-y divide-white/[0.08]">
        <section className="p-5 sm:p-6 space-y-4">
          <h2 className="font-mono text-[11px] uppercase tracking-wider text-[#8B8A84]">
            Automations
          </h2>

          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium text-[#F5F4F0]">Focus / Exam Mode</div>
              <p className="text-xs text-[#8B8A84] mt-0.5">
                Silently collects urgent DMs &amp; @mentions while you focus.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onToggleFocus()}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                data?.focusMode?.active
                  ? "bg-[#E8925A] text-[#09090B]"
                  : "bg-[#141417] border border-white/[0.1] text-[#F5F4F0] hover:bg-[#1C1C20]"
              }`}
            >
              {data?.focusMode?.active ? "ON · 2h" : "Turn ON"}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 pt-3 border-t border-white/[0.06]">
            <div>
              <div className="text-sm font-medium text-[#F5F4F0]">Daily Morning Brief</div>
              <p className="text-xs tabular-nums text-[#8B8A84] mt-0.5">
                Self-Chat at {String(data?.morningBrief?.hour ?? 8).padStart(2, "0")}:
                {String(data?.morningBrief?.minute ?? 30).padStart(2, "0")} IST
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onToggleMorningBrief()}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                (data?.morningBrief?.enabled ?? true)
                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                  : "bg-[#141417] border border-white/[0.1] text-[#8B8A84]"
              }`}
            >
              {(data?.morningBrief?.enabled ?? true) ? "Enabled" : "Off"}
            </button>
          </div>

          <p className="font-mono text-[10px] text-[#8B8A84] pt-2">
            Whisper Voice · Vision · Follow-Up Radar · GitHub PRs{" "}
            {data?.config?.githubConfigured ? "ON" : "—"}
          </p>
        </section>

        <section className="p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="font-mono text-[11px] uppercase tracking-wider text-[#8B8A84]">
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
                <span className="text-[#B4B2AC]">{k}</span>
                <span className="font-mono text-[11px] text-[#8B8A84] break-all">{v}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
