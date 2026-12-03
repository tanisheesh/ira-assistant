"use client";

import React, { useMemo, useRef, useState } from "react";
import { Plus, Search, Trash2, Upload } from "lucide-react";
import { EmptyState } from "../ui/empty-state";
import { findOptionValue, SelectOption } from "@/lib/select-options";
import type { MemoryCategory } from "@/lib/types";
import { DashboardState } from "@/lib/dashboard-state";

const MEMORY_CATEGORY_OPTIONS: SelectOption<MemoryCategory>[] = [
  { value: "owner_profile", label: "Owner" },
  { value: "people", label: "People" },
  { value: "chat_specific", label: "Chat" },
  { value: "general_notes", label: "Note" },
];

interface MemoryTabProps {
  memories: DashboardState["memories"];
  historySync?: DashboardState["historySync"];
  compacting: boolean;
  txtUploading: boolean;
  syncNotice: string | null;
  onCompactMemories: () => void;
  onUploadTxt: (file: File) => void;
  onAddMemory: (payload: {
    category: MemoryCategory;
    key: string;
    content: string;
  }) => Promise<boolean>;
  onDeleteMemory: (id: string) => Promise<unknown>;
}

export function MemoryTab({
  memories,
  historySync,
  compacting,
  txtUploading,
  syncNotice,
  onCompactMemories,
  onUploadTxt,
  onAddMemory,
  onDeleteMemory,
}: MemoryTabProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [memKey, setMemKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [memContent, setMemContent] = useState("");
  const [memCategory, setMemCategory] = useState<MemoryCategory>("people");
  const [memQuery, setMemQuery] = useState("");
  const [memFilter, setMemFilter] = useState("all");
  const [memLimit, setMemLimit] = useState(35);

  const filteredMemories = useMemo(() => {
    const q = memQuery.trim().toLowerCase();
    return memories.filter((m) => {
      if (memFilter !== "all" && m.category !== memFilter) return false;
      if (!q) return true;
      return (
        m.key.toLowerCase().includes(q) ||
        m.content.toLowerCase().includes(q) ||
        (m.personName || "").toLowerCase().includes(q)
      );
    });
  }, [memories, memFilter, memQuery]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memKey.trim() || !memContent.trim() || saving) return;
    setSaving(true);
    try {
      const saved = await onAddMemory({
        category: memCategory,
        key: memKey.trim(),
        content: memContent.trim(),
      });
      if (!saved) return;
      setMemKey("");
      setMemContent("");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col min-h-full">
      {/* Top Toolbar: History Sync + Add Memory + Search */}
      <div className="p-4 sm:px-6 border-b border-white/[0.08] bg-panel space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="font-mono text-[10px] uppercase tracking-wider text-accent">
              A-to-Z Sync · {historySync?.phase || "ready"}
            </div>
            <p className="text-xs tabular-nums text-ink-secondary">
              {historySync?.totalMessagesReceived
                ? `${historySync.totalMessagesReceived.toLocaleString()} historical msgs · ${historySync.chatsDigested} chats digested · ${historySync.memoriesExtracted} memories`
                : "Sync WhatsApp chat history or import a .txt export."}
            </p>
          </div>
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              disabled={compacting}
              onClick={onCompactMemories}
              className="h-10 sm:h-8 rounded-md border border-white/[0.1] bg-surface hover:border-accent/50 text-ink text-xs px-3 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap truncate"
            >
              {compacting ? "Compacting..." : "Compact Duplicates"}
            </button>
            <button
              type="button"
              disabled={txtUploading}
              onClick={() => fileInputRef.current?.click()}
              className="h-10 sm:h-8 rounded-md border border-white/[0.1] bg-surface text-ink text-xs px-3 flex items-center justify-center gap-1.5 cursor-pointer hover:bg-surface-hover whitespace-nowrap disabled:opacity-40"
            >
              <Upload className="h-3 w-3 text-accent shrink-0" aria-hidden="true" />
              <span>{txtUploading ? "Importing..." : "Import .txt"}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,text/plain"
              aria-label="WhatsApp chat export (.txt)"
              tabIndex={-1}
              disabled={txtUploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onUploadTxt(file);
                e.target.value = "";
              }}
              className="hidden"
            />
          </div>
        </div>

        {syncNotice ? (
          <p role="status" className="text-xs text-emerald-300 font-mono">
            {syncNotice}
          </p>
        ) : null}

        <form onSubmit={handleSubmit} className="grid grid-cols-12 gap-2">
          <select
            aria-label="Memory category"
            value={memCategory}
            onChange={(e) => {
              const next = findOptionValue(MEMORY_CATEGORY_OPTIONS, e.target.value);
              if (next) setMemCategory(next);
            }}
            className="col-span-5 sm:col-span-2 h-10 sm:h-9 rounded-md bg-surface border border-white/[0.1] px-2.5 text-base sm:text-xs text-ink"
          >
            {MEMORY_CATEGORY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <input
            aria-label="Memory label"
            type="text"
            value={memKey}
            onChange={(e) => setMemKey(e.target.value)}
            placeholder="Label"
            className="col-span-7 sm:col-span-3 h-10 sm:h-9 rounded-md bg-surface border border-white/[0.1] px-3 text-base sm:text-xs text-ink placeholder:text-ink-muted focus:border-accent"
          />
          <input
            aria-label="Fact to remember"
            type="text"
            value={memContent}
            onChange={(e) => setMemContent(e.target.value)}
            placeholder="Fact to remember..."
            className="col-span-8 sm:col-span-5 h-10 sm:h-9 rounded-md bg-surface border border-white/[0.1] px-3 text-base sm:text-xs text-ink placeholder:text-ink-muted focus:border-accent"
          />
          <button
            type="submit"
            disabled={saving || !memKey.trim() || !memContent.trim()}
            className="col-span-4 sm:col-span-2 h-10 sm:h-9 rounded-md bg-ink hover:bg-accent text-canvas font-semibold text-xs px-3 flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{" "}
            {saving ? "Saving..." : "Save"}
          </button>
        </form>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex-1 flex items-center gap-2 rounded-md bg-surface border border-white/[0.09] focus-within:border-accent focus-within:ring-1 focus-within:ring-accent/25 px-3 py-1.5 transition-all">
            <Search className="h-3.5 w-3.5 text-ink-muted shrink-0" aria-hidden="true" />
            <label htmlFor="memory-search-input" className="sr-only">
              Search saved memories
            </label>
            <input
              id="memory-search-input"
              data-no-focus-ring="true"
              type="text"
              value={memQuery}
              onChange={(e) => {
                setMemQuery(e.target.value);
                setMemLimit(35);
              }}
              placeholder={`Search ${memories.length} memories...`}
              className="flex-1 min-w-0 bg-transparent text-base sm:text-xs text-ink placeholder:text-ink-muted py-0.5 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 py-0.5">
            {[
              ["all", "All"],
              ["owner_profile", "Owner"],
              ["people", "People"],
              ["chat_specific", "Chats"],
              ["general_notes", "Notes"],
            ].map(([val, label]) => (
              <button
                key={val}
                type="button"
                aria-pressed={memFilter === val}
                onClick={() => {
                  setMemFilter(val);
                  setMemLimit(35);
                }}
                className={`h-10 sm:h-8 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                  memFilter === val
                    ? "bg-ink text-canvas"
                    : "text-ink-muted hover:text-ink border border-white/[0.07]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Dense Edge-to-Edge Memory Rows */}
      <div className="flex-1 divide-y divide-white/[0.06]">
        {filteredMemories.length === 0 ? (
          <EmptyState
            title={memories.length === 0 ? "No memories yet" : "No memories match your filter"}
            description="Save a fact above or tell Ira on WhatsApp:"
            codeHint="ira yaad rakhna ..."
            action={
              memories.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setMemFilter("all");
                    setMemQuery("");
                  }}
                  className="h-10 sm:h-8 px-3.5 rounded-md border border-white/[0.12] bg-surface hover:bg-surface-hover text-ink text-xs font-medium cursor-pointer"
                >
                  Clear filters
                </button>
              ) : undefined
            }
          />
        ) : (
          filteredMemories.slice(0, memLimit).map((m) => (
            <div
              key={m.id}
              className="px-4 sm:px-6 py-3 flex items-start justify-between gap-4 hover:bg-white/[0.02] transition-colors"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider">
                  <span className="text-accent">{m.category.replace("_", " ")}</span>
                  <span className="text-white/20">·</span>
                  <span className="text-ink-muted">{m.source === "auto" ? "Auto" : "Saved"}</span>
                </div>
                <div className="text-sm font-medium text-ink break-words">
                  {m.key}
                  {m.personName ? ` — ${m.personName}` : ""}
                </div>
                <p className="text-xs text-ink-secondary leading-relaxed break-words">
                  {m.content}
                </p>
              </div>
              <button
                type="button"
                aria-label={`Delete memory ${m.key}`}
                onClick={() => void onDeleteMemory(m.id)}
                className="p-2.5 sm:p-2 -mr-1 text-ink-muted hover:text-rose-400 shrink-0 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ))
        )}
      </div>

      {filteredMemories.length > memLimit ? (
        <div className="p-4 border-t border-white/[0.08]">
          <button
            type="button"
            onClick={() => setMemLimit((n) => n + 40)}
            className="w-full py-2 rounded-md border border-white/[0.08] bg-surface hover:border-accent/50 text-xs font-mono tabular-nums text-ink-secondary cursor-pointer"
          >
            Load more ({filteredMemories.length - memLimit} remaining)
          </button>
        </div>
      ) : null}
    </div>
  );
}
