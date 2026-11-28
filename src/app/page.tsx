"use client";

import React, { useMemo, useState } from "react";
import { ChatDrawer } from "@/components/features/chat-drawer";
import { ChatsTab } from "@/components/features/chats-tab";
import { NavSection } from "@/components/features/dashboard-types";
import { LoginGate } from "@/components/features/login-gate";
import { MemoryTab } from "@/components/features/memory-tab";
import { OverviewTab } from "@/components/features/overview-tab";
import { RemindersTab } from "@/components/features/reminders-tab";
import { SetupTab } from "@/components/features/setup-tab";
import { SidebarNav, WorkspaceHeader } from "@/components/features/sidebar-nav";
import { ActionDialog, ActionDialogConfig } from "@/components/ui/action-dialog";
import { DashboardSkeleton } from "@/components/ui/dashboard-skeleton";
import { ErrorBanner } from "@/components/ui/error-banner";
import { SiteFooter } from "@/components/ui/site-footer";
import { useDashboard } from "@/hooks/use-dashboard";

export default function IraCommandCenter() {
  const [section, setSection] = useState<NavSection>("overview");
  const [dialogConfig, setDialogConfig] = useState<ActionDialogConfig | null>(null);
  const d = useDashboard();

  const allChats = useMemo(() => {
    const entries = Object.values(d.data?.chatsMeta || {});
    return entries.sort((a, b) =>
      (b.lastMessageAt || b.updatedAt || "").localeCompare(a.lastMessageAt || a.updatedAt || "")
    );
  }, [d.data?.chatsMeta]);

  if (d.authChecking) {
    return <DashboardSkeleton />;
  }

  if (!d.authenticated) {
    return (
      <LoginGate
        onAuthenticated={(email) => {
          d.setOwnerEmail(email);
          d.setAuthenticated(true);
        }}
      />
    );
  }

  const isPaused = Boolean(d.data?.settings?.paused);
  const isConnected = d.data?.workerStatus?.state === "connected";
  const iraMood = d.thinking
    ? "thinking"
    : isPaused
      ? "paused"
      : isConnected
        ? "online"
        : d.data?.workerStatus?.state === "qr_ready"
          ? "qr_ready"
          : "offline";

  const pendingReminders = d.data?.reminders.filter((r) => r.status === "pending") || [];

  const handleTogglePause = () =>
    void d.patchDashboard("toggle_pause", { payload: { paused: !isPaused } });

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden bg-[#0B0B0D] text-[#F4F4F5] flex flex-col lg:flex-row">
      <SidebarNav
        section={section}
        setSection={setSection}
        data={d.data}
        ownerEmail={d.ownerEmail}
        isPaused={isPaused}
        isConnected={isConnected}
        thinking={d.thinking}
        iraMood={iraMood}
        allChatsCount={allChats.length}
        pendingRemindersCount={pendingReminders.length}
        onTogglePause={handleTogglePause}
        onLogout={() => void d.handleLogout()}
      />

      <div className="flex-1 min-w-0 flex flex-col lg:h-screen lg:overflow-hidden">
        <WorkspaceHeader
          section={section}
          isPaused={isPaused}
          isConnected={isConnected}
          totalMessagesRead={d.data?.workerStatus?.totalMessagesRead ?? 0}
          allChatsCount={allChats.length}
          onRefresh={() => void d.fetchDashboard()}
          onTogglePause={handleTogglePause}
          onLogout={() => void d.handleLogout()}
        />

        <main className="flex-1 lg:overflow-y-auto pb-24 lg:pb-10">
          <div className="max-w-4xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-7">
            {d.fetchError ? (
              <ErrorBanner message={d.fetchError} onRetry={() => void d.fetchDashboard()} />
            ) : null}

            {!isConnected &&
            d.data?.workerStatus?.state === "qr_ready" &&
            d.data.workerStatus.qrDataUrl ? (
              <div className="rounded-2xl border border-[#E8925A]/30 bg-[#141416] p-5 flex flex-col sm:flex-row items-center gap-6">
                <div className="bg-white p-3 rounded-xl shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={d.data.workerStatus.qrDataUrl}
                    alt="WhatsApp QR Code"
                    className="w-44 h-44"
                  />
                </div>
                <div className="space-y-1.5 text-center sm:text-left">
                  <p className="font-mono text-[11px] uppercase tracking-wider text-[#E8925A]">
                    Link WhatsApp
                  </p>
                  <h2 className="text-xl font-bold text-white">
                    Scan once to connect Ira &amp; sync A-to-Z history
                  </h2>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    WhatsApp → Linked Devices → Link a Device. Session &amp; contact book persist
                    automatically in Upstash Redis.
                  </p>
                </div>
              </div>
            ) : null}

            {section === "overview" ? (
              <OverviewTab
                data={d.data}
                isPaused={isPaused}
                isConnected={isConnected}
                iraMood={iraMood}
                allChatsCount={allChats.length}
                pendingRemindersCount={pendingReminders.length}
                thinking={d.thinking}
                webReplies={d.webReplies}
                onAskIra={d.handleAskIra}
              />
            ) : null}

            {section === "chats" ? (
              <ChatsTab
                allChats={allChats}
                contactsSyncing={d.contactsSyncing}
                contactsNotice={d.contactsNotice}
                onSyncContacts={() => void d.handleSyncContacts()}
                onOpenDrawer={(id, dossier) => void d.openChatDrawer(id, dossier)}
                onRenameChat={(chatId, currentName) =>
                  setDialogConfig({
                    mode: "prompt",
                    title: "Save contact name",
                    description: "Update the saved display name for this chat across Ira.",
                    initialValue: currentName,
                    placeholder: "Contact name",
                    confirmLabel: "Save Name",
                    onConfirm: async (next) => {
                      if (!next || next === currentName) return;
                      await d.patchDashboard("rename_chat", {
                        payload: { chatId, name: next },
                      });
                    },
                  })
                }
                onSetTone={(chatId, tone) =>
                  void d.patchDashboard("set_chat_tone", {
                    payload: { chatId, tone },
                  })
                }
              />
            ) : null}

            {section === "reminders" ? (
              <RemindersTab
                reminders={d.data?.reminders || []}
                tasks={d.data?.tasks || []}
                expenses={d.data?.expenses || []}
                firingId={d.firingId}
                onCreateReminder={(payload) => d.patchDashboard("create_reminder", { payload })}
                onEditReminder={(id, currentTask) =>
                  setDialogConfig({
                    mode: "prompt",
                    title: "Edit reminder description",
                    initialValue: currentTask,
                    placeholder: "Reminder description",
                    confirmLabel: "Update Reminder",
                    onConfirm: async (nextTask) => {
                      if (!nextTask || nextTask === currentTask) return;
                      await d.patchDashboard("edit_reminder", {
                        id,
                        payload: { taskDescription: nextTask },
                      });
                    },
                  })
                }
                onFireReminder={d.handleFireReminder}
                onCancelReminder={(id) => d.patchDashboard("cancel_reminder", { id })}
                onCreateTask={(title) => d.patchDashboard("add_task", { payload: { title } })}
                onToggleTask={(id) => d.patchDashboard("toggle_task", { id })}
                onDeleteTask={(id) => d.patchDashboard("delete_task", { id })}
                onSettleExpense={(id) => d.patchDashboard("settle_expense", { id })}
              />
            ) : null}

            {section === "memory" ? (
              <MemoryTab
                memories={d.data?.memories || []}
                historySync={d.data?.historySync}
                syncBusy={d.syncBusy}
                compacting={d.compacting}
                txtUploading={d.txtUploading}
                syncNotice={d.syncNotice}
                onCompactMemories={() => void d.handleCompactMemories()}
                onStartFullHistorySync={() =>
                  setDialogConfig({
                    mode: "confirm",
                    title: "Start Full A-to-Z History Sync?",
                    description:
                      "This generates a fresh WhatsApp QR code so your phone streams all past chats and saved contact names A-to-Z into Ira.",
                    confirmLabel: "Generate Fresh QR",
                    onConfirm: d.executeFullHistorySync,
                  })
                }
                onUploadTxt={(file) => void d.handleUploadTxtExport(file)}
                onAddMemory={(payload) => d.patchDashboard("add_memory", { payload })}
                onDeleteMemory={(id) => d.patchDashboard("delete_memory", { id })}
              />
            ) : null}

            {section === "setup" ? (
              <SetupTab
                data={d.data}
                voiceDraft={d.voiceDraft}
                voiceDirty={d.voiceDirty}
                onChangeVoiceDraft={(val) => {
                  d.setVoiceDraft(val);
                  d.setVoiceDirty(true);
                }}
                onSaveVoice={async () => {
                  await d.patchDashboard("update_persona", {
                    payload: { voiceDna: d.voiceDraft },
                  });
                  d.setVoiceDirty(false);
                }}
                onReanalyzeStyle={() => d.patchDashboard("reanalyze_style")}
                onTrainSamples={(samplesText) =>
                  d.patchDashboard("train_style_samples", {
                    payload: { samplesText },
                  })
                }
                onUpdateDefaultTone={(defaultTone) =>
                  d.patchDashboard("update_persona", {
                    payload: { defaultTone },
                  })
                }
                onToggleFocus={() =>
                  d.patchDashboard("toggle_focus", {
                    payload: {
                      active: !d.data?.focusMode?.active,
                      durationMinutes: 120,
                      reason: "focusing",
                      autoReplyInDms: false,
                    },
                  })
                }
                onToggleMorningBrief={() =>
                  d.patchDashboard("update_morning_brief", {
                    payload: { enabled: !(d.data?.morningBrief?.enabled ?? true) },
                  })
                }
              />
            ) : null}

            <SiteFooter apiDocsHref="/api-docs" className="mt-10 px-0" />
          </div>
        </main>
      </div>

      <ActionDialog config={dialogConfig} onClose={() => setDialogConfig(null)} />

      <ChatDrawer
        chatId={d.drawerChatId}
        chatName={d.drawerChatId ? d.data?.chatsMeta?.[d.drawerChatId]?.name || d.drawerChatId : ""}
        messages={d.drawerMessages}
        dossierDraft={d.drawerDossierDraft}
        loading={d.drawerLoading}
        onChangeDossier={d.setDrawerDossierDraft}
        onSaveDossier={() => void d.saveDrawerDossier()}
        onClose={() => d.setDrawerChatId(null)}
      />
    </div>
  );
}
