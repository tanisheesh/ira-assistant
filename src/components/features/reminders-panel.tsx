"use client";

import { ActionDialogConfig } from "@/components/ui/action-dialog";
import { DashboardState } from "@/lib/dashboard-state";
import { DashboardController } from "@/hooks/use-dashboard";
import type { ChatMeta } from "@/lib/types";
import { RemindersTab } from "./reminders-tab";

interface PanelProps {
  d: DashboardController;
  data: DashboardState;
  allChats: ChatMeta[];
  openDialog: (config: ActionDialogConfig) => void;
}

/** Wires the Reminders tab (reminders, tasks, expenses) to dashboard actions. */
export function RemindersPanel({ d, data, allChats, openDialog }: PanelProps) {
  return (
    <RemindersTab
      reminders={data.reminders}
      tasks={data.tasks}
      expenses={data.expenses}
      chats={allChats}
      firingId={d.firingId}
      onCreateReminder={async (payload) => {
        const ok = await d.patchDashboard("create_reminder", { payload });
        if (ok) d.showToast("Reminder scheduled");
        return ok;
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
