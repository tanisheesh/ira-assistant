"use client";

import React, { useState } from "react";
import { Clock, Download, LogOut, Pause, Play, QrCode, RefreshCw, Unplug } from "lucide-react";
import { DashboardState } from "./dashboard-types";
import { PushNotificationsCard } from "./push-notifications-card";

interface SetupTabProps {
  data: DashboardState | null;
  ownerEmail: string | null;
  isPaused: boolean;
  syncBusy: boolean;
  awaitingQr: boolean;
  voiceDraft: string;
  voiceDirty: boolean;
  onChangeVoiceDraft: (val: string) => void;
  onSaveVoice: () => Promise<void>;
  onReanalyzeStyle: () => Promise<void>;
  onTrainSamples: (samplesText: string) => Promise<void>;
  onUpdateDefaultTone: (tone: string) => Promise<void>;
  onTogglePause: () => Promise<void>;
  onToggleFocus: () => Promise<void>;
  onToggleMorningBrief: () => Promise<void>;
  onUpdateMorningBriefTime: (hour: number, minute: number) => Promise<void>;
  onConnectWhatsApp: () => void;
  onDisconnectWhatsApp: () => void;
  onCancelPairing: () => void;
  onExportBackup: () => Promise<void>;
  onNotify: (msg: string) => void;
  onLogout: () => Promise<void>;
}

export function SetupTab({
  data,
  ownerEmail,
  isPaused,
  syncBusy,
  awaitingQr,
  voiceDraft,
  voiceDirty,
  onChangeVoiceDraft,
  onSaveVoice,
  onReanalyzeStyle,
  onTrainSamples,
  onUpdateDefaultTone,
  onTogglePause,
  onToggleFocus,
  onToggleMorningBrief,
  onUpdateMorningBriefTime,
  onConnectWhatsApp,
  onDisconnectWhatsApp,
  onCancelPairing,
  onExportBackup,
  onNotify,
  onLogout,
}: SetupTabProps) {
  const [sampleBatch, setSampleBatch] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false);
  const currentBriefTime = `${String(data?.morningBrief?.hour ?? 8).padStart(2, "0")}:${String(
    data?.morningBrief?.minute ?? 30
  ).padStart(2, "0")}`;
  const [briefTimeDraft, setBriefTimeDraft] = useState<string | null>(null);
  const effectiveBriefTime = briefTimeDraft ?? currentBriefTime;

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
    <div className="grid grid-cols-1 xl:grid-cols-12">
      {/* Left: Voice DNA & Training */}
      <section className="xl:col-span-7 xl:border-r border-white/[0.08] p-4 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
            className="w-full sm:w-auto h-10 sm:h-8 rounded-md bg-[#141417] border border-white/[0.1] px-2.5 text-base sm:text-xs text-[#F5F4F0]"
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
            rows={5}
            value={voiceDraft}
            onChange={(e) => onChangeVoiceDraft(e.target.value)}
            className="w-full rounded-md bg-[#141417] border border-white/[0.1] p-3 text-base sm:text-sm text-[#F5F4F0] leading-relaxed focus:border-[#E8925A]"
          />

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={voiceBusy}
              onClick={() => void onReanalyzeStyle()}
              className="h-9 sm:h-8 text-xs font-mono text-[#B4B2AC] hover:text-white px-3 cursor-pointer"
            >
              Re-analyze
            </button>
            <button
              type="button"
              disabled={voiceBusy || !voiceDirty}
              onClick={() => void handleSave()}
              className="h-9 sm:h-8 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] disabled:opacity-30 text-[#09090B] text-xs font-semibold px-3.5 cursor-pointer transition-colors whitespace-nowrap"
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
            className="w-full rounded-md bg-[#141417] border border-white/[0.1] p-3 text-base sm:text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] focus:border-[#E8925A]"
          />
          <button
            type="button"
            disabled={voiceBusy || !sampleBatch.trim()}
            onClick={() => void handleTrain()}
            className="w-full sm:w-auto h-10 sm:h-9 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] disabled:opacity-30 text-[#09090B] font-semibold text-xs px-4 transition-colors cursor-pointer"
          >
            {voiceBusy ? "Analyzing..." : "Train on samples"}
          </button>
        </div>
      </section>

      {/* Right: Controls, Automations, Anti-Ban & Account Sign Out */}
      <div className="xl:col-span-5 bg-[#0B0B0E] border-t xl:border-t-0 border-white/[0.08] divide-y divide-white/[0.08]">
        <section className="p-4 sm:p-6 space-y-4">
          <h2 className="font-mono text-[11px] uppercase tracking-wider text-[#8B8A84]">
            Controls &amp; Automations
          </h2>

          {/* Assistant Kill Switch */}
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-[#F5F4F0]">Assistant Status</div>
              <p className="text-xs text-[#8B8A84] mt-0.5">
                {isPaused
                  ? "Paused — Ira ignores all incoming triggers until resumed."
                  : "Active — Ira responds to your triggers across WhatsApp."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onTogglePause()}
              className={`h-9 sm:h-8 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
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
              <div className="text-sm font-medium text-[#F5F4F0]">Focus / Exam Mode</div>
              <p className="text-xs text-[#8B8A84] mt-0.5">
                Silently collects urgent DMs &amp; @mentions while you focus.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onToggleFocus()}
              className={`h-9 sm:h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                data?.focusMode?.active
                  ? "bg-[#E8925A] text-[#09090B]"
                  : "bg-[#141417] border border-white/[0.1] text-[#F5F4F0] hover:bg-[#1C1C20]"
              }`}
            >
              {data?.focusMode?.active ? "ON · 2h" : "Turn ON"}
            </button>
          </div>

          {/* Morning Brief + Editable Time */}
          <div className="space-y-2.5 pt-3 border-t border-white/[0.06]">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-[#F5F4F0]">Daily Morning Brief</div>
                <p className="text-xs tabular-nums text-[#8B8A84] mt-0.5">
                  Auto-sent to Self-Chat at {currentBriefTime} IST
                </p>
              </div>
              <button
                type="button"
                onClick={() => void onToggleMorningBrief()}
                className={`h-9 sm:h-8 px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                  (data?.morningBrief?.enabled ?? true)
                    ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                    : "bg-[#141417] border border-white/[0.1] text-[#8B8A84]"
                }`}
              >
                {(data?.morningBrief?.enabled ?? true) ? "Enabled" : "Off"}
              </button>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <label htmlFor="morning-brief-time" className="font-mono text-[11px] text-[#8B8A84]">
                Time (IST):
              </label>
              <div className="relative h-9 sm:h-8 min-w-[116px] rounded-md bg-[#141417] border border-white/[0.1] focus-within:border-[#E8925A] px-2.5 flex items-center justify-between gap-2">
                <span aria-hidden="true" className="text-xs font-mono tabular-nums text-[#F5F4F0]">
                  {effectiveBriefTime}
                </span>
                <Clock className="h-3.5 w-3.5 text-[#E8925A] shrink-0" aria-hidden="true" />
                <input
                  id="morning-brief-time"
                  data-no-focus-ring="true"
                  type="time"
                  value={effectiveBriefTime}
                  onChange={(e) => setBriefTimeDraft(e.target.value)}
                  onClick={(e) => {
                    try {
                      if (typeof e.currentTarget.showPicker === "function") {
                        e.currentTarget.showPicker();
                      }
                    } catch {
                      // Fallback to default browser behavior
                    }
                  }}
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
                  className="h-9 sm:h-8 px-3 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] text-xs font-semibold cursor-pointer"
                >
                  Save
                </button>
              ) : null}
            </div>
          </div>

          <PushNotificationsCard onNotify={onNotify} />

          <p className="font-mono text-[10px] text-[#8B8A84] pt-2 leading-relaxed">
            Whisper Voice · Vision · Follow-Up Radar · GitHub PRs{" "}
            {data?.config?.githubConfigured ? "ON" : "—"}
          </p>
        </section>

        {/* 6-Layer Anti-Ban Shield */}
        <section className="p-4 sm:p-6 space-y-3">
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

        {/* WhatsApp Session & Account Sign Out */}
        <section className="p-4 sm:p-6 space-y-4">
          {(() => {
            const waState = data?.workerStatus?.state;
            const qrUrl = data?.workerStatus?.qrDataUrl;
            const isWaConnected = waState === "connected";
            const isQrReady = !isWaConnected && waState === "qr_ready" && Boolean(qrUrl);
            const isConnecting =
              !isWaConnected && !isQrReady && (waState === "connecting" || awaitingQr);

            return (
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={`h-2 w-2 rounded-full shrink-0 ${
                          isWaConnected
                            ? "bg-emerald-400"
                            : isQrReady || isConnecting
                              ? "bg-[#E8925A]"
                              : "bg-zinc-500"
                        }`}
                      />
                      <span className="text-sm font-medium text-[#F5F4F0]">WhatsApp Session</span>
                    </div>
                    <p className="text-xs text-[#8B8A84] mt-0.5 break-words">
                      {isWaConnected
                        ? `Connected as ${data?.workerStatus?.ownerName || "Owner"} (${data?.workerStatus?.ownerJid?.split("@")[0] || "online"}).`
                        : isQrReady
                          ? "Scan the QR code below in WhatsApp → Linked Devices → Link a Device."
                          : isConnecting
                            ? "Generating a fresh WhatsApp QR code..."
                            : "Not linked. Connect WhatsApp to start syncing chats and replies."}
                    </p>
                  </div>

                  {isWaConnected ? (
                    <button
                      type="button"
                      disabled={syncBusy}
                      onClick={onDisconnectWhatsApp}
                      className="w-full sm:w-auto h-9 sm:h-8 px-3 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 shrink-0 whitespace-nowrap"
                    >
                      <Unplug className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Disconnect</span>
                    </button>
                  ) : isQrReady || isConnecting ? (
                    <button
                      type="button"
                      disabled={syncBusy}
                      onClick={onCancelPairing}
                      className="w-full sm:w-auto h-9 sm:h-8 px-3 rounded-md border border-white/[0.12] bg-[#141417] hover:bg-[#1C1C20] text-[#B4B2AC] hover:text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 shrink-0 whitespace-nowrap"
                    >
                      <span>Cancel</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={syncBusy}
                      onClick={onConnectWhatsApp}
                      className="w-full sm:w-auto h-9 sm:h-8 px-3.5 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 shrink-0 whitespace-nowrap"
                    >
                      <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Connect WhatsApp</span>
                    </button>
                  )}
                </div>

                {isConnecting ? (
                  <div className="rounded-lg border border-white/[0.08] bg-[#141417] p-4 flex items-center gap-3 text-xs font-mono text-[#B4B2AC]">
                    <RefreshCw
                      className="h-4 w-4 text-[#E8925A] animate-spin shrink-0"
                      aria-hidden="true"
                    />
                    <span>Requesting fresh QR code from WhatsApp...</span>
                  </div>
                ) : null}

                {isQrReady && qrUrl ? (
                  <div className="rounded-lg border border-[#E8925A]/35 bg-[#141417] p-4 flex flex-col items-center text-center gap-3">
                    <div className="bg-white p-3 rounded-lg">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={qrUrl} alt="WhatsApp QR Code" className="w-44 h-44" />
                    </div>
                    <div className="space-y-1">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A]">
                        Waiting for scan...
                      </p>
                      <p className="text-xs text-[#B4B2AC]">
                        Open WhatsApp → Linked Devices → Link a Device
                      </p>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })()}

          <div className="pt-4 border-t border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-[#F5F4F0]">Export Ira Backup</div>
              <p className="text-xs text-[#8B8A84] mt-0.5">
                Download memories, dossiers, reminders, tasks &amp; Voice DNA as JSON.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onExportBackup()}
              className="w-full sm:w-auto h-9 sm:h-8 px-3 rounded-md border border-white/[0.12] bg-[#141417] hover:bg-[#1C1C20] text-[#F5F4F0] text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 text-[#E8925A]" aria-hidden="true" />
              <span>Export JSON</span>
            </button>
          </div>

          <div className="pt-4 border-t border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#8B8A84]">
                Dashboard Owner Session
              </div>
              <div className="text-sm font-medium text-[#F5F4F0] truncate mt-0.5">
                {ownerEmail || "Authorized Owner"}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="w-full sm:w-auto h-9 sm:h-8 px-3 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sign out web</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
