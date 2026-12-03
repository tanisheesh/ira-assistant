"use client";

import React, { useMemo, useState } from "react";
import { ChatsPanel } from "@/components/features/chats-panel";
import { NavSection } from "@/lib/dashboard-state";
import { IraChatTab } from "@/components/features/ira-chat-tab";
import { LoginGate } from "@/components/features/login-gate";
import { MemoryTab } from "@/components/features/memory-tab";
import { OverviewTab } from "@/components/features/overview-tab";
import { RemindersPanel } from "@/components/features/reminders-panel";
import { SetupPanel } from "@/components/features/setup-panel";
import { SidebarNav, WorkspaceHeader } from "@/components/features/sidebar-nav";
import { WhatsAppQrBanner } from "@/components/features/whatsapp-qr-banner";
import { ActionDialog, ActionDialogConfig } from "@/components/ui/action-dialog";
import { DashboardSkeleton } from "@/components/ui/dashboard-skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorBanner } from "@/components/ui/error-banner";
import { SidebarCredits } from "@/components/ui/sidebar-credits";
import { TabSkeleton } from "@/components/ui/tab-skeleton";
import { ToastBanner } from "@/components/ui/toast-banner";
import { useDashboard } from "@/hooks/use-dashboard";
import { WEB_CONSOLE_CHAT_ID } from "@/lib/web-console";

interface CommandCenterProps {
  initialAuthenticated?: boolean;
  initialEmail?: string | null;
}

export function CommandCenter({ initialAuthenticated, initialEmail = null }: CommandCenterProps) {
  const [section, setSection] = useState<NavSection>("overview");
  const [dialogConfig, setDialogConfig] = useState<ActionDialogConfig | null>(null);
  const d = useDashboard({ initialAuthenticated, initialEmail, activeSection: section });

  const allChats = useMemo(() => {
    const entries = Object.values(d.data?.chatsMeta || {}).filter(
      (c) => c.chatId !== WEB_CONSOLE_CHAT_ID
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

  const handleJumpToChat = (chatId: string) => {
    const meta = d.data?.chatsMeta?.[chatId];
    setSection("chats");
    void d.openChatDrawer(chatId, meta?.historySummary, meta?.relationshipHint);
  };

  return (
    <div className="min-h-dvh bg-canvas text-ink flex flex-col lg:flex-row">
      <SidebarNav
        section={section}
        setSection={setSection}
        data={d.data}
        ownerEmail={d.ownerEmail}
        isPaused={isPaused}
        isConnected={isConnected}
        thinking={d.iraChat.thinking}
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

        {d.fetchError && d.data ? (
          <ErrorBanner message={d.fetchError} onRetry={() => void d.fetchDashboard()} />
        ) : null}

        {section !== "setup" &&
        !isConnected &&
        d.data?.workerStatus?.state === "qr_ready" &&
        d.data.workerStatus.qrDataUrl ? (
          <WhatsAppQrBanner qrDataUrl={d.data.workerStatus.qrDataUrl} />
        ) : null}

        <main
          className={`flex-1 lg:pb-0 ${
            section === "ira"
              ? "pb-[calc(3.5rem+env(safe-area-inset-bottom))]"
              : "pb-[calc(4.75rem+env(safe-area-inset-bottom))]"
          }`}
        >
          {section !== "ira" && !d.data ? (
            d.fetchError ? (
              <div role="alert">
                <EmptyState
                  title="Dashboard data unavailable"
                  description={d.fetchError}
                  action={
                    <button
                      type="button"
                      onClick={() => void d.fetchDashboard()}
                      className="h-10 sm:h-8 px-3.5 rounded-md bg-ink hover:bg-accent text-canvas text-xs font-semibold cursor-pointer"
                    >
                      Retry
                    </button>
                  }
                />
              </div>
            ) : (
              <TabSkeleton />
            )
          ) : null}

          {section === "overview" && d.data ? (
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
              messages={d.iraChat.messages}
              status={d.iraChat.status}
              thinking={d.iraChat.thinking}
              isConnected={isConnected}
              modelName={d.data?.config?.groqModel}
              onSendMessage={(prompt) => d.iraChat.send(prompt)}
              onRetryMessage={d.iraChat.retry}
              onReload={() => void d.iraChat.reload()}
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

          {section === "chats" && d.data ? (
            <ChatsPanel d={d} allChats={allChats} openDialog={setDialogConfig} />
          ) : null}

          {section === "reminders" && d.data ? (
            <RemindersPanel d={d} data={d.data} allChats={allChats} openDialog={setDialogConfig} />
          ) : null}

          {section === "memory" && d.data ? (
            <MemoryTab
              memories={d.data.memories}
              historySync={d.data.historySync}
              compacting={d.compacting}
              txtUploading={d.txtUploading}
              syncNotice={d.syncNotice}
              onCompactMemories={() => void d.handleCompactMemories()}
              onUploadTxt={(file) => void d.handleUploadTxtExport(file)}
              onAddMemory={(payload) => d.patchDashboard("add_memory", { payload })}
              onDeleteMemory={(id) => d.patchDashboard("delete_memory", { id })}
            />
          ) : null}

          {section === "setup" && d.data ? (
            <SetupPanel d={d} data={d.data} isPaused={isPaused} openDialog={setDialogConfig} />
          ) : null}
          {section === "setup" ? (
            <SidebarCredits className="lg:hidden px-4 sm:px-6 pb-6 text-center" />
          ) : null}
        </main>
      </div>

      <ActionDialog config={dialogConfig} onClose={() => setDialogConfig(null)} />
      <ToastBanner toast={d.toast} onClose={d.dismissToast} />
    </div>
  );
}
