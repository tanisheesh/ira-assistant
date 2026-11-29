"use client";

import React, { useMemo, useState } from "react";
import { ChatsTab } from "@/components/features/chats-tab";
import { NavSection } from "@/components/features/dashboard-types";
import { IraChatTab } from "@/components/features/ira-chat-tab";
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
import { ToastBanner } from "@/components/ui/toast-banner";
import { useDashboard } from "@/hooks/use-dashboard";

interface CommandCenterProps {
  initialAuthenticated?: boolean;
  initialEmail?: string | null;
}

export function CommandCenter({ initialAuthenticated, initialEmail = null }: CommandCenterProps) {
  const [section, setSection] = useState<NavSection>("overview");
  const [dialogConfig, setDialogConfig] = useState<ActionDialogConfig | null>(null);
  const d = useDashboard({ initialAuthenticated, initialEmail });

  const allChats = useMemo(() => {
    const entries = Object.values(d.data?.chatsMeta || {}).filter(
      (c) => c.chatId !== "web_console@local"
    );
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
  const pendingReminders = d.data?.reminders.filter((r) => r.status === "pending") || [];

  const handleTogglePause = () =>
    d.patchDashboard("toggle_pause", { payload: { paused: !isPaused } });

  const handleToggleFocus = () =>
    d.patchDashboard("toggle_focus", {
      payload: {
        active: !d.data?.focusMode?.active,
        durationMinutes: 120,
        reason: "focusing",
        autoReplyInDms: false,
      },
    });

  const handleJumpToChat = (chatId: string) => {
    const meta = d.data?.chatsMeta?.[chatId];
    setSection("chats");
    void d.openChatDrawer(chatId, meta?.historySummary, meta?.relationshipHint);
  };

  return (
    <div className="min-h-dvh bg-[#09090B] text-[#F5F4F0] flex flex-col lg:flex-row">
      <SidebarNav
        section={section}
        setSection={setSection}
        data={d.data}
        ownerEmail={d.ownerEmail}
        isPaused={isPaused}
        isConnected={isConnected}
        thinking={d.thinking}
        allChatsCount={allChats.length}
        pendingRemindersCount={pendingReminders.length}
      />

      <div className="flex-1 min-w-0 flex flex-col min-h-dvh">
        <WorkspaceHeader
          section={section}
          isPaused={isPaused}
          isConnected={isConnected}
          totalMessagesRead={d.data?.workerStatus?.totalMessagesRead ?? 0}
          allChatsCount={allChats.length}
          refreshing={d.refreshing}
          onRefresh={() => void d.handleManualRefresh()}
        />

        {d.fetchError ? (
          <ErrorBanner message={d.fetchError} onRetry={() => void d.fetchDashboard()} />
        ) : null}

        {!isConnected &&
        d.data?.workerStatus?.state === "qr_ready" &&
        d.data.workerStatus.qrDataUrl ? (
          <div className="border-b border-[#E8925A]/30 bg-[#141417] px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center gap-4 sm:gap-5 shrink-0">
            <div className="bg-white p-2.5 rounded-lg shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={d.data.workerStatus.qrDataUrl}
                alt="WhatsApp QR Code"
                className="w-36 h-36"
              />
            </div>
            <div className="space-y-1 text-center sm:text-left">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A]">
                Link WhatsApp
              </p>
              <h2 className="text-base font-semibold text-[#F5F4F0]">
                Scan once to connect Ira &amp; sync A-to-Z history
              </h2>
              <p className="text-xs text-[#B4B2AC]">
                WhatsApp → Linked Devices → Link a Device. Auth &amp; contacts persist in Redis.
              </p>
            </div>
          </div>
        ) : null}

        <main className="flex-1">
          {section === "overview" ? (
            <OverviewTab
              data={d.data}
              allChatsCount={allChats.length}
              firingId={d.firingId}
              onOpenChat={handleJumpToChat}
              onNavigate={setSection}
              onFireReminder={d.handleFireReminder}
              onToggleTask={(id) => d.patchDashboard("toggle_task", { id })}
              onSettleExpense={(id) => d.patchDashboard("settle_expense", { id })}
            />
          ) : null}

          {section === "ira" ? (
            <IraChatTab
              messages={d.iraMessages}
              loading={d.iraChatLoading}
              thinking={d.thinking}
              isConnected={isConnected}
              modelName={d.data?.config?.groqModel}
              onSendMessage={d.handleAskIra}
              onClearChat={() =>
                setDialogConfig({
                  mode: "confirm",
                  title: "Clear private chat with Ira?",
                  description:
                    "Removes all messages in your web console thread with Ira. Your WhatsApp chats, memories, and reminders remain untouched.",
                  confirmLabel: "Clear Chat",
                  danger: true,
                  onConfirm: d.clearIraChat,
                })
              }
            />
          ) : null}

          {section === "chats" ? (
            <ChatsTab
              allChats={allChats}
              expandedChatId={d.drawerChatId}
              messages={d.drawerMessages}
              dossierDraft={d.drawerDossierDraft}
              relationshipDraft={d.drawerRelationshipDraft}
              loadingThread={d.drawerLoading}
              contactsSyncing={d.contactsSyncing}
              contactsNotice={d.contactsNotice}
              onSyncContacts={() => void d.handleSyncContacts()}
              onExpandChat={(id, dossier, rel) => void d.openChatDrawer(id, dossier, rel)}
              onCloseExpanded={() => d.setDrawerChatId(null)}
              onChangeDossier={d.setDrawerDossierDraft}
              onChangeRelationship={d.setDrawerRelationshipDraft}
              onSaveChatContext={d.saveDrawerDossier}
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
                    await d.patchDashboard("rename_chat", { payload: { chatId, name: next } });
                  },
                })
              }
              onSetTone={(chatId, tone) =>
                void d.patchDashboard("set_chat_tone", { payload: { chatId, tone } })
              }
              onPurgeChat={(chatId, chatName) =>
                setDialogConfig({
                  mode: "confirm",
                  title: `Wipe all trace for ${chatName}?`,
                  description:
                    "Permanently removes this chat's cached messages, live stream entries, dossier, activity logs, missed pings, and linked memories from Ira.",
                  confirmLabel: "Wipe Trace",
                  danger: true,
                  onConfirm: async () => {
                    await d.patchDashboard("purge_chat", { payload: { chatId, mode: "delete" } });
                    d.setDrawerChatId(null);
                    d.showToast(`Wiped all trace for ${chatName}`);
                  },
                })
              }
            />
          ) : null}

          {section === "reminders" ? (
            <RemindersTab
              reminders={d.data?.reminders || []}
              tasks={d.data?.tasks || []}
              expenses={d.data?.expenses || []}
              chats={allChats}
              firingId={d.firingId}
              onCreateReminder={async (payload) => {
                await d.patchDashboard("create_reminder", { payload });
                d.showToast("Reminder scheduled");
              }}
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
              ownerEmail={d.ownerEmail}
              isPaused={isPaused}
              syncBusy={d.syncBusy}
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
                d.showToast("Voice DNA saved");
              }}
              onReanalyzeStyle={async () => {
                await d.patchDashboard("reanalyze_style");
                d.showToast("Voice DNA re-analyzed");
              }}
              onTrainSamples={async (samplesText) => {
                await d.patchDashboard("train_style_samples", { payload: { samplesText } });
                d.showToast("Style samples trained");
              }}
              onUpdateDefaultTone={(defaultTone) =>
                d.patchDashboard("update_persona", { payload: { defaultTone } })
              }
              onTogglePause={async () => {
                await handleTogglePause();
                d.showToast(isPaused ? "Ira resumed" : "Ira paused");
              }}
              onToggleFocus={async () => {
                await handleToggleFocus();
                d.showToast(d.data?.focusMode?.active ? "Focus mode off" : "Focus mode ON (2h)");
              }}
              onToggleMorningBrief={() =>
                d.patchDashboard("update_morning_brief", {
                  payload: { enabled: !(d.data?.morningBrief?.enabled ?? true) },
                })
              }
              onUpdateMorningBriefTime={async (hour, minute) => {
                await d.patchDashboard("update_morning_brief", {
                  payload: { hour, minute },
                });
                d.showToast("Morning brief schedule updated");
              }}
              onRelinkWhatsApp={() =>
                setDialogConfig({
                  mode: "confirm",
                  title: "Relink WhatsApp with a fresh QR?",
                  description:
                    "This logs out the current WhatsApp socket and generates a fresh QR code at the top of Ira so you can pair cleanly and re-sync history.",
                  confirmLabel: "Generate Fresh QR",
                  onConfirm: d.executeFullHistorySync,
                })
              }
              onDisconnectWhatsApp={() =>
                setDialogConfig({
                  mode: "confirm",
                  title: "Disconnect WhatsApp from Ira?",
                  description:
                    "Logs out Ira from WhatsApp Linked Devices and clears stored Signal keys. Your Dashboard memories/reminders stay safe, and you can relink with QR anytime.",
                  confirmLabel: "Disconnect WhatsApp",
                  danger: true,
                  onConfirm: d.executeDisconnectWhatsApp,
                })
              }
              onExportBackup={d.handleExportBackup}
              onNotify={d.showToast}
              onLogout={d.handleLogout}
            />
          ) : null}
        </main>

        <SiteFooter
          apiDocsHref="/api-docs"
          className="pb-[calc(4.75rem+env(safe-area-inset-bottom))] lg:pb-3.5"
        />
      </div>

      <ActionDialog config={dialogConfig} onClose={() => setDialogConfig(null)} />
      <ToastBanner message={d.toastMessage} onClose={() => d.setToastMessage(null)} />
    </div>
  );
}
