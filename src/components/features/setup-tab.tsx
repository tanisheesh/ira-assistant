"use client";

import type { ToastTone } from "@/hooks/use-dashboard";
import { DashboardState } from "@/lib/dashboard-state";
import { SetupAntiBanSection } from "./setup-anti-ban-section";
import { SetupControlsSection } from "./setup-controls-section";
import { SetupSessionSection } from "./setup-session-section";
import { SetupVoiceSection } from "./setup-voice-section";

interface SetupTabProps {
  data: DashboardState | null;
  ownerEmail: string | null;
  isPaused: boolean;
  syncBusy: boolean;
  awaitingQr: boolean;
  voiceDraft: string;
  voiceDirty: boolean;
  onChangeVoiceDraft: (val: string) => void;
  onSaveVoice: () => Promise<unknown>;
  onReanalyzeStyle: () => Promise<unknown>;
  onTrainSamples: (samplesText: string) => Promise<boolean>;
  onUpdateDefaultTone: (tone: string) => Promise<unknown>;
  onTogglePause: () => Promise<unknown>;
  onToggleFocus: () => Promise<unknown>;
  onToggleMorningBrief: () => Promise<unknown>;
  onUpdateMorningBriefTime: (hour: number, minute: number) => Promise<unknown>;
  onConnectWhatsApp: () => void;
  onDisconnectWhatsApp: () => void;
  onCancelPairing: () => void;
  onExportBackup: () => Promise<unknown>;
  onNotify: (msg: string, tone?: ToastTone) => void;
  onLogout: () => Promise<unknown>;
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
  return (
    <div className="grid grid-cols-1 xl:grid-cols-12">
      <SetupVoiceSection
        data={data}
        voiceDraft={voiceDraft}
        voiceDirty={voiceDirty}
        onChangeVoiceDraft={onChangeVoiceDraft}
        onSaveVoice={onSaveVoice}
        onReanalyzeStyle={onReanalyzeStyle}
        onTrainSamples={onTrainSamples}
        onUpdateDefaultTone={onUpdateDefaultTone}
      />

      <div className="xl:col-span-5 bg-panel border-t xl:border-t-0 border-white/[0.08] divide-y divide-white/[0.08]">
        <SetupControlsSection
          data={data}
          isPaused={isPaused}
          onTogglePause={onTogglePause}
          onToggleFocus={onToggleFocus}
          onToggleMorningBrief={onToggleMorningBrief}
          onUpdateMorningBriefTime={onUpdateMorningBriefTime}
          onNotify={onNotify}
        />
        <SetupAntiBanSection data={data} />
        <SetupSessionSection
          data={data}
          ownerEmail={ownerEmail}
          syncBusy={syncBusy}
          awaitingQr={awaitingQr}
          onConnectWhatsApp={onConnectWhatsApp}
          onDisconnectWhatsApp={onDisconnectWhatsApp}
          onCancelPairing={onCancelPairing}
          onExportBackup={onExportBackup}
          onLogout={onLogout}
        />
      </div>
    </div>
  );
}
