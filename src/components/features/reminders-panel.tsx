"use client";

import { ActionDialogConfig } from "@/components/ui/action-dialog";
import { DashboardController } from "@/hooks/use-dashboard";
import { DashboardState } from "./dashboard-types";
import { RemindersTab } from "./reminders-tab";

type ChatMetaEntry = DashboardState["chatsMeta"][string];

interface PanelProps {
  d: DashboardController;
  allChats: ChatMetaEntry[];
  openDialog: (config: ActionDialogConfig) => void;
}

/** Wires the Reminders tab (reminders, tasks, expenses) to dashboard actions. */
export function RemindersPanel({ d, allChats, openDialog }: PanelProps) {
  return (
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
        openDialog({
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
  );
}
