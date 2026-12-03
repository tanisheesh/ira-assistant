"use client";

import { ActionDialogConfig } from "@/components/ui/action-dialog";
import { DashboardController } from "@/hooks/use-dashboard";
import { ChatsTab } from "./chats-tab";
import { DashboardState } from "./dashboard-types";

type ChatMetaEntry = DashboardState["chatsMeta"][string];

interface PanelProps {
  d: DashboardController;
  allChats: ChatMetaEntry[];
  openDialog: (config: ActionDialogConfig) => void;
}

/** Wires the Chats tab to dashboard actions (rename, tone, wipe trace). */
export function ChatsPanel({ d, allChats, openDialog }: PanelProps) {
  return (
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
        openDialog({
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
        openDialog({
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
  );
}
