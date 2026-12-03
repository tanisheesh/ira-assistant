"use client";

import React, { useState } from "react";
import { Check, Plus, Trash2 } from "lucide-react";
import { EmptyState } from "../ui/empty-state";
import { DashboardState } from "@/lib/dashboard-state";

interface TasksSectionProps {
  tasks: DashboardState["tasks"];
  onCreateTask: (title: string) => Promise<void>;
  onToggleTask: (id: string) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
}

/** Master task list with quick add, toggle and delete. */
export function TasksSection({
  tasks,
  onCreateTask,
  onToggleTask,
  onDeleteTask,
}: TasksSectionProps) {
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const pendingTasks = tasks.filter((t) => t.status === "pending");

  const handleTaskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    await onCreateTask(newTaskTitle.trim());
    setNewTaskTitle("");
  };

  return (
    <section className="p-4 sm:p-5 space-y-3">
      <h2 className="font-mono text-[11px] uppercase tracking-wider tabular-nums text-[#8B8A84]">
        Master Task List ({pendingTasks.length} open)
      </h2>

      <form
        onSubmit={handleTaskSubmit}
        className="flex items-center gap-2 rounded-md border border-white/[0.1] focus-within:border-[#E8925A] focus-within:ring-1 focus-within:ring-[#E8925A]/25 bg-[#141417] p-1.5 pl-3 transition-all"
      >
        <input
          aria-label="New task title"
          data-no-focus-ring="true"
          type="text"
          value={newTaskTitle}
          onChange={(e) => setNewTaskTitle(e.target.value)}
          placeholder="Add task..."
          className="flex-1 min-w-0 bg-transparent text-base sm:text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] py-0.5 focus:outline-none"
        />
        <button
          type="submit"
          className="h-8 rounded bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] font-semibold text-xs px-3 flex items-center gap-1 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Plus className="h-3 w-3" aria-hidden="true" /> Add
        </button>
      </form>

      {tasks.length === 0 ? (
        <EmptyState
          title="Task list is empty"
          description="Add above or type"
          codeHint="ira add task ..."
        />
      ) : (
        <div className="divide-y divide-white/[0.06]">
          {tasks.map((t) => (
            <div key={t.id} className="py-2.5 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => void onToggleTask(t.id)}
                className="flex items-start gap-2.5 text-left flex-1 cursor-pointer min-w-0"
              >
                <span
                  className={`mt-0.5 h-4 w-4 rounded border flex items-center justify-center shrink-0 ${
                    t.status === "done"
                      ? "bg-[#E8925A] border-[#E8925A] text-[#09090B]"
                      : "border-white/25"
                  }`}
                >
                  {t.status === "done" ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                </span>
                <div className="min-w-0">
                  <p
                    className={`text-xs break-words ${
                      t.status === "done" ? "line-through text-[#8B8A84]" : "text-[#F5F4F0]"
                    }`}
                  >
                    {t.title}
                  </p>
                  {t.assigneeName || t.chatName ? (
                    <div className="text-[10px] font-mono text-[#8B8A84] mt-0.5 truncate">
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
                className="p-2 -mr-1 text-[#8B8A84] hover:text-rose-400 cursor-pointer shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
