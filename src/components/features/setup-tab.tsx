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
    <div className="space-y-6">
      <h1 className="sr-only">Voice DNA, Focus Mode, and Anti-Ban Shield</h1>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-white/[0.08] bg-[#141416] p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white">Focus / Exam Mode</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Collects urgent DMs &amp; @mentions silently while you focus.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onToggleFocus()}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer shrink-0 ${
                data?.focusMode?.active
                  ? "bg-[#E8925A] text-[#0B0B0D]"
                  : "bg-white/[0.07] text-zinc-200 hover:bg-white/[0.12]"
              }`}
            >
              {data?.focusMode?.active ? "ON (2h)" : "Turn ON"}
            </button>
          </div>
          {(data?.missedPings?.length || 0) > 0 ? (
            <p className="font-mono text-[11px] tabular-nums text-[#E8925A]">
              {data?.missedPings?.length} missed ping(s) collected
            </p>
          ) : null}
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#141416] p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white">Daily Morning Brief</h2>
              <p className="text-xs tabular-nums text-zinc-400 mt-0.5">
                Auto-sent to your Self-Chat at{" "}
                {String(data?.morningBrief?.hour ?? 8).padStart(2, "0")}:
                {String(data?.morningBrief?.minute ?? 30).padStart(2, "0")} IST
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onToggleMorningBrief()}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer shrink-0 ${
                (data?.morningBrief?.enabled ?? true)
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                  : "bg-white/[0.07] text-zinc-300"
              }`}
            >
              {(data?.morningBrief?.enabled ?? true) ? "Enabled" : "Off"}
            </button>
          </div>
          <p className="font-mono text-[10px] text-zinc-400">
            Voice Notes (Whisper) · Vision · Follow-Up Radar · GitHub PRs{" "}
            {data?.config?.githubConfigured ? "ON" : "—"}
          </p>
        </div>
      </div>

      <section className="rounded-xl border border-white/[0.08] bg-[#141416] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white">
              {data?.config?.ownerName || "Tanish"}&apos;s Voice DNA
            </h2>
            <p className="font-mono text-[11px] tabular-nums text-zinc-400 mt-0.5">
              {data?.persona?.styleSamples?.length || 0} / 80 real WhatsApp samples learned
            </p>
          </div>
          <select
            aria-label="Default tone"
            value={data?.persona?.defaultTone || "casual"}
            onChange={(e) => void onUpdateDefaultTone(e.target.value)}
            className="rounded-lg bg-[#0B0B0D] border border-white/10 px-3 py-1.5 text-xs text-zinc-200"
          >
            <option value="casual">Default: Casual Hinglish</option>
            <option value="professional">Default: Professional</option>
          </select>
        </div>

        <label htmlFor="voice-dna-textarea" className="sr-only">
          Voice DNA prompt
        </label>
        <textarea
          id="voice-dna-textarea"
          rows={4}
          value={voiceDraft}
          onChange={(e) => onChangeVoiceDraft(e.target.value)}
          className="w-full rounded-xl bg-[#0B0B0D] border border-white/10 p-3.5 text-sm text-zinc-100 leading-relaxed focus:outline-none focus:border-[#E8925A]"
        />

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={voiceBusy}
            onClick={() => void onReanalyzeStyle()}
            className="text-xs font-mono text-zinc-300 hover:text-white px-3 py-1.5 cursor-pointer"
          >
            Re-analyze
          </button>
          <button
            type="button"
            disabled={voiceBusy || !voiceDirty}
            onClick={() => void handleSave()}
            className="rounded-lg bg-white hover:bg-[#E8925A] disabled:opacity-30 text-[#0B0B0D] text-xs font-semibold px-4 py-1.5 cursor-pointer"
          >
            Save DNA
          </button>
        </div>

        <div className="pt-4 border-t border-white/[0.07] space-y-2.5">
          <label htmlFor="style-samples-textarea" className="sr-only">
            WhatsApp style training samples
          </label>
          <textarea
            id="style-samples-textarea"
            rows={3}
            value={sampleBatch}
            onChange={(e) => setSampleBatch(e.target.value)}
            placeholder="Paste 5-10 of your own WhatsApp texts (one per line) to train Ira faster..."
            className="w-full rounded-xl bg-[#0B0B0D] border border-white/10 p-3 text-xs text-white placeholder-zinc-400 focus:outline-none focus:border-[#E8925A]"
          />
          <button
            type="button"
            disabled={voiceBusy || !sampleBatch.trim()}
            onClick={() => void handleTrain()}
            className="rounded-lg bg-white hover:bg-[#E8925A] disabled:opacity-30 text-[#0B0B0D] font-semibold text-xs px-4 py-2 transition cursor-pointer"
          >
            {voiceBusy ? "Analyzing..." : "Train on samples"}
          </button>
        </div>
      </section>

      <section className="rounded-xl border border-white/[0.08] bg-[#141416] p-5 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 className="text-base font-bold text-white">6-Layer Anti-Ban Shield</h2>
          <span className="font-mono text-xs tabular-nums text-emerald-400">
            {data?.antiBan?.sentLastMinute ?? 0}/{data?.antiBan?.maxPerMinute ?? 5} min ·{" "}
            {data?.antiBan?.sentLastHour ?? 0}/{data?.antiBan?.maxPerHour ?? 35} hr ·{" "}
            {data?.antiBan?.sentToday ?? 0}/{data?.antiBan?.maxPerDay ?? 150} day
          </span>
        </div>

        <div className="divide-y divide-white/[0.06] text-xs">
          {[
            [
              "Linked Account",
              `${data?.workerStatus?.ownerName || "—"} (${data?.workerStatus?.ownerJid?.split("@")[0] || "offline"})`,
            ],
            ["Browser Fingerprint", "Ubuntu Chrome (Stealth, zero bot metadata)"],
            ["Human Pacing", "Reading pause + typing indicator + staggered reminders"],
            ["Velocity Cap", "5 msgs/min · 35 msgs/hr · 150 msgs/day · 4s per-chat cooldown"],
            ["Single-Instance Lock", data?.antiBan?.workerLockOwner || "Dedicated Render"],
          ].map(([k, v]) => (
            <div
              key={k}
              className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
            >
              <span className="text-zinc-200 font-medium">{k}</span>
              <span className="font-mono text-zinc-400 break-all">{v}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
