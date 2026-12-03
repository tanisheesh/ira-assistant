"use client";

import { ActionDialogConfig } from "@/components/ui/action-dialog";
import { DashboardState } from "@/lib/dashboard-state";
import { DashboardController } from "@/hooks/use-dashboard";
import { SetupTab } from "./setup-tab";

interface PanelProps {
  d: DashboardController;
  data: DashboardState;
  isPaused: boolean;
  openDialog: (config: ActionDialogConfig) => void;
}

/** Wires the Setup tab: voice DNA, controls, morning brief and WhatsApp pairing. */
export function SetupPanel({ d, data, isPaused, openDialog }: PanelProps) {
  const handleTogglePause = () =>
    d.patchDashboard("toggle_pause", { payload: { paused: !isPaused } });

  const handleToggleFocus = () =>
    d.patchDashboard("toggle_focus", {
      payload: {
        active: !data.focusMode.active,
        durationMinutes: 120,
        reason: "focusing",
        autoReplyInDms: false,
      },
    });

  return (
    <SetupTab
      data={data}
      ownerEmail={d.ownerEmail}
      isPaused={isPaused}
      syncBusy={d.syncBusy}
      awaitingQr={d.awaitingQr}
      voiceDraft={d.voiceDraft}
      voiceDirty={d.voiceDirty}
      onChangeVoiceDraft={(val) => {
        d.setVoiceDraft(val);
        d.setVoiceDirty(true);
      }}
      onSaveVoice={async () => {
        const ok = await d.patchDashboard("update_persona", {
          payload: { voiceDna: d.voiceDraft },
        });
        if (!ok) return;
        d.setVoiceDirty(false);
        d.showToast("Voice DNA saved");
      }}
      onReanalyzeStyle={async () => {
        if (await d.patchDashboard("reanalyze_style")) d.showToast("Voice DNA re-analyzed");
      }}
      onTrainSamples={async (samplesText) => {
        const ok = await d.patchDashboard("train_style_samples", { payload: { samplesText } });
        if (ok) d.showToast("Style samples trained");
        return ok;
      }}
      onUpdateDefaultTone={(defaultTone) =>
        d.patchDashboard("update_persona", { payload: { defaultTone } })
      }
      onTogglePause={async () => {
        if (await handleTogglePause()) d.showToast(isPaused ? "Ira resumed" : "Ira paused");
      }}
      onToggleFocus={async () => {
        const wasActive = data.focusMode.active;
        if (await handleToggleFocus())
          d.showToast(wasActive ? "Focus mode off" : "Focus mode ON (2h)");
      }}
      onToggleMorningBrief={() =>
        d.patchDashboard("update_morning_brief", {
          payload: { enabled: !data.morningBrief.enabled },
        })
      }
      onUpdateMorningBriefTime={async (hour, minute) => {
        const ok = await d.patchDashboard("update_morning_brief", { payload: { hour, minute } });
        if (ok) d.showToast("Morning brief schedule updated");
      }}
      onConnectWhatsApp={() => void d.executeFullHistorySync()}
      onCancelPairing={() => void d.executeDisconnectWhatsApp()}
      onDisconnectWhatsApp={() =>
        openDialog({
          mode: "confirm",
          title: "Disconnect WhatsApp from Ira?",
          description:
            "Logs out Ira from WhatsApp Linked Devices and clears stored Signal keys. Your Dashboard memories/reminders stay safe, and you can reconnect with QR anytime.",
          confirmLabel: "Disconnect",
          danger: true,
          onConfirm: d.executeDisconnectWhatsApp,
        })
      }
      onExportBackup={d.handleExportBackup}
      onNotify={d.showToast}
      onLogout={d.handleLogout}
    />
  );
}
