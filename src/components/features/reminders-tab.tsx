"use client";

import React, { useState } from "react";
import { Check, Clock, Pencil, Plus, Repeat, Target, Trash2 } from "lucide-react";
import { EmptyState } from "../ui/empty-state";
import { DashboardState } from "./dashboard-types";

interface RemindersTabProps {
  reminders: DashboardState["reminders"];
  tasks: DashboardState["tasks"];
  expenses: NonNullable<DashboardState["expenses"]>;
  firingId: string | null;
  onCreateReminder: (payload: {
    taskDescription: string;
    triggerAt: string;
    recurrence: "none" | "daily" | "weekdays" | "weekly";
  }) => Promise<void>;
  onEditReminder: (id: string, currentTask: string) => void;
  onFireReminder: (id: string) => Promise<void>;
  onCancelReminder: (id: string) => Promise<void>;
  onCreateTask: (title: string) => Promise<void>;
  onToggleTask: (id: string) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onSettleExpense: (id: string) => Promise<void>;
}

export function RemindersTab({
  reminders,
  tasks,
  expenses,
  firingId,
  onCreateReminder,
  onEditReminder,
  onFireReminder,
  onCancelReminder,
  onCreateTask,
  onToggleTask,
  onDeleteTask,
  onSettleExpense,
}: RemindersTabProps) {
  const [newRemTask, setNewRemTask] = useState("");
  const [newRemTime, setNewRemTime] = useState("");
  const [newRemRec, setNewRemRec] = useState<"none" | "daily" | "weekdays" | "weekly">("none");
  const [newTaskTitle, setNewTaskTitle] = useState("");

  const pendingReminders = reminders.filter((r) => r.status === "pending");
  const pendingTasks = tasks.filter((t) => t.status === "pending");
  const openExpenses = expenses.filter((e) => e.status === "open");

  const handleReminderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRemTask.trim() || !newRemTime) return;
    await onCreateReminder({
      taskDescription: newRemTask.trim(),
      triggerAt: new Date(newRemTime).toISOString(),
      recurrence: newRemRec,
    });
    setNewRemTask("");
    setNewRemTime("");
  };

  const handleTaskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    await onCreateTask(newTaskTitle.trim());
    setNewTaskTitle("");
  };

  return (
    <div className="space-y-8">
      <h1 className="sr-only">Reminders, Master Task List, and Splits</h1>

      <section className="space-y-3">
        <h2 className="font-mono text-xs uppercase tracking-wider tabular-nums text-zinc-400">
          Scheduled Reminders ({pendingReminders.length} pending)
        </h2>

        <form
          onSubmit={handleReminderSubmit}
          className="rounded-xl border border-white/[0.08] bg-[#141416] p-3 grid grid-cols-1 sm:grid-cols-12 gap-2"
        >
          <input
            aria-label="New reminder description"
            type="text"
            value={newRemTask}
            onChange={(e) => setNewRemTask(e.target.value)}
            placeholder="New personal reminder..."
            className="sm:col-span-5 rounded-lg bg-[#0B0B0D] border border-white/10 px-3 py-2 text-xs text-white placeholder-zinc-400 focus:outline-none focus:border-[#E8925A]"
          />
          <input
            aria-label="Reminder date and time"
            type="datetime-local"
            value={newRemTime}
            onChange={(e) => setNewRemTime(e.target.value)}
            className="sm:col-span-3 rounded-lg bg-[#0B0B0D] border border-white/10 px-2.5 py-2 text-xs text-zinc-200 focus:outline-none focus:border-[#E8925A]"
          />
          <select
            aria-label="Reminder recurrence"
            value={newRemRec}
            onChange={(e) =>
              setNewRemRec(e.target.value as "none" | "daily" | "weekdays" | "weekly")
            }
            className="sm:col-span-2 rounded-lg bg-[#0B0B0D] border border-white/10 px-2 py-2 text-xs text-zinc-200"
          >
            <option value="none">Once</option>
            <option value="daily">Daily</option>
            <option value="weekdays">Weekdays</option>
            <option value="weekly">Weekly</option>
          </select>
          <button
            type="submit"
            className="sm:col-span-2 rounded-lg bg-white hover:bg-[#E8925A] text-[#0B0B0D] font-semibold text-xs py-2 px-3 flex items-center justify-center gap-1 transition cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add
          </button>
        </form>

        {reminders.length === 0 ? (
          <EmptyState
            title="No reminders scheduled"
            description="Add one above or type on WhatsApp:"
            codeHint="ira remind @name at 2pm..."
          />
        ) : (
          <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
            {reminders.map((r) => (
              <div
                key={r.id}
                className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap font-mono text-[11px] tabular-nums">
                    <span
                      className={
                        r.status === "pending"
                          ? "text-[#E8925A]"
                          : r.status === "sent"
                            ? "text-emerald-400"
                            : "text-zinc-400"
                      }
                    >
                      {r.status.toUpperCase()}
                    </span>
                    <span className="text-zinc-500">·</span>
                    <span className="text-zinc-200 flex items-center gap-1">
                      <Clock className="h-3 w-3 text-zinc-400" aria-hidden="true" />
                      {new Date(r.triggerAt).toLocaleString("en-IN", {
                        hour: "2-digit",
                        minute: "2-digit",
                        day: "numeric",
                        month: "short",
                      })}
                    </span>
                    {r.recurrence && r.recurrence !== "none" ? (
                      <span className="inline-flex items-center gap-1 text-[#E8925A] bg-[#E8925A]/10 px-2 py-0.5 rounded-full">
                        <Repeat className="h-2.5 w-2.5" aria-hidden="true" /> {r.recurrence}
                      </span>
                    ) : null}
                    {r.watchForReplyFromJid ? (
                      <span className="inline-flex items-center gap-1 text-sky-300 bg-sky-500/15 px-2 py-0.5 rounded-full">
                        <Target className="h-2.5 w-2.5" aria-hidden="true" />
                        Auto-cancels on {r.watchForReplyFromName || "reply"}
                      </span>
                    ) : null}
                    {r.targetChatName ? (
                      <span className="text-zinc-400">→ {r.targetChatName}</span>
                    ) : null}
                  </div>
                  <div className="text-sm font-semibold text-white">{r.taskDescription}</div>
                  <p className="text-xs text-zinc-400">{r.reminderMessage}</p>
                </div>

                {r.status === "pending" ? (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      aria-label={`Edit ${r.taskDescription}`}
                      onClick={() => onEditReminder(r.id, r.taskDescription)}
                      title="Edit reminder"
                      className="rounded-lg border border-white/10 text-zinc-300 hover:text-white p-1.5 transition cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={firingId === r.id}
                      onClick={() => void onFireReminder(r.id)}
                      className="rounded-lg bg-white hover:bg-[#E8925A] text-[#0B0B0D] text-xs font-semibold px-3 py-1.5 transition cursor-pointer"
                    >
                      {firingId === r.id ? "..." : "Send now"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onCancelReminder(r.id)}
                      className="rounded-lg border border-white/10 text-zinc-300 hover:text-rose-300 text-xs px-3 py-1.5 transition cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-mono text-xs uppercase tracking-wider tabular-nums text-zinc-400">
          Master Task List ({pendingTasks.length} open)
        </h2>
        <form
          onSubmit={handleTaskSubmit}
          className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#141416] p-2 pl-3.5"
        >
          <input
            aria-label="New task title"
            type="text"
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
            placeholder="Add a task to Master Task List..."
            className="flex-1 bg-transparent text-xs text-white placeholder-zinc-400 focus:outline-none"
          />
          <button
            type="submit"
            className="rounded-lg bg-white hover:bg-[#E8925A] text-[#0B0B0D] font-semibold text-xs px-3 py-1.5 flex items-center gap-1 transition cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Add
          </button>
        </form>
        {tasks.length === 0 ? (
          <EmptyState
            title="Master Task List is empty"
            description="Add a task above or type in any chat:"
            codeHint="ira add task ..."
          />
        ) : (
          <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
            {tasks.map((t) => (
              <div key={t.id} className="px-4 py-3.5 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => void onToggleTask(t.id)}
                  className="flex items-start gap-3 text-left flex-1 cursor-pointer"
                >
                  <span
                    className={`mt-0.5 h-4 w-4 rounded border flex items-center justify-center shrink-0 ${
                      t.status === "done"
                        ? "bg-[#E8925A] border-[#E8925A] text-[#0B0B0D]"
                        : "border-white/25"
                    }`}
                  >
                    {t.status === "done" ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                  </span>
                  <div>
                    <p
                      className={`text-sm ${
                        t.status === "done" ? "line-through text-zinc-400" : "text-white"
                      }`}
                    >
                      {t.title}
                    </p>
                    {t.assigneeName || t.chatName ? (
                      <div className="text-[11px] font-mono text-zinc-400 mt-0.5">
                        {t.assigneeName ? (
                          <span className="text-[#E8925A] mr-2">@{t.assigneeName}</span>
                        ) : null}
                        {t.chatName}
                      </div>
                    ) : null}
                  </div>
                </button>
                <button
                  type="button"
                  aria-label={`Delete task ${t.title}`}
                  onClick={() => void onDeleteTask(t.id)}
                  className="p-2 text-zinc-400 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-mono text-xs uppercase tracking-wider tabular-nums text-zinc-400">
          Open Splits &amp; Expenses ({openExpenses.length} open)
        </h2>
        {openExpenses.length === 0 ? (
          <EmptyState
            title="No open splits"
            description="Track group bills directly on WhatsApp:"
            codeHint="ira note 335 printing bill split with @Name"
          />
        ) : (
          <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
            {openExpenses.map((e) => (
              <div key={e.id} className="px-4 py-3.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold tabular-nums text-white">
                    ₹{e.amount.toLocaleString("en-IN")} · {e.personName}
                  </div>
                  <div className="text-xs text-zinc-400">
                    {e.description} ({e.direction.replace(/_/g, " ")})
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void onSettleExpense(e.id)}
                  className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25 text-xs font-medium px-3 py-1.5 cursor-pointer"
                >
                  Settle
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
