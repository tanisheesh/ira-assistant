"use client";

import React, { useMemo, useState } from "react";
import { Plus, RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { EmptyState } from "../ui/empty-state";
import { DashboardState } from "./dashboard-types";

interface MemoryTabProps {
  memories: DashboardState["memories"];
  historySync?: DashboardState["historySync"];
  syncBusy: boolean;
  compacting: boolean;
  txtUploading: boolean;
  syncNotice: string | null;
  onCompactMemories: () => void;
  onStartFullHistorySync: () => void;
  onUploadTxt: (file: File) => void;
  onAddMemory: (payload: {
    category: "owner_profile" | "people" | "chat_specific" | "general_notes";
    key: string;
    content: string;
  }) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
}

export function MemoryTab({
  memories,
  historySync,
  syncBusy,
  compacting,
  txtUploading,
  syncNotice,
  onCompactMemories,
  onStartFullHistorySync,
  onUploadTxt,
  onAddMemory,
  onDeleteMemory,
}: MemoryTabProps) {
  const [memKey, setMemKey] = useState("");
  const [memContent, setMemContent] = useState("");
  const [memCategory, setMemCategory] = useState<
    "owner_profile" | "people" | "chat_specific" | "general_notes"
  >("people");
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
    if (!memKey.trim() || !memContent.trim()) return;
    await onAddMemory({
      category: memCategory,
      key: memKey.trim(),
      content: memContent.trim(),
    });
    setMemKey("");
    setMemContent("");
  };

  return (
    <div className="flex flex-col min-h-full">
      {/* Top Toolbar: History Sync + Add Memory + Search */}
      <div className="p-4 sm:px-6 border-b border-white/[0.08] bg-[#0B0B0E] space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A]">
              A-to-Z Sync · {historySync?.phase || "ready"}
            </div>
            <p className="text-xs tabular-nums text-[#B4B2AC]">
              {historySync?.totalMessagesReceived
                ? `${historySync.totalMessagesReceived.toLocaleString()} historical msgs · ${historySync.chatsDigested} chats digested · ${historySync.memoriesExtracted} memories`
                : "Sync WhatsApp chat history or import a .txt export."}
            </p>
          </div>
          <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
            <button
              type="button"
              disabled={compacting}
              onClick={onCompactMemories}
              className="h-9 sm:h-8 rounded-md border border-white/[0.1] bg-[#141417] hover:border-[#E8925A]/50 text-[#F5F4F0] text-xs px-2 sm:px-3 transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap truncate"
            >
              {compacting ? (
                "Working..."
              ) : (
                <>
                  <span className="sm:hidden">Compact</span>
                  <span className="hidden sm:inline">Compact Duplicates</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={syncBusy}
              onClick={onStartFullHistorySync}
              className="h-9 sm:h-8 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] disabled:opacity-40 text-[#09090B] font-semibold text-xs px-2 sm:px-3 flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3 w-3 shrink-0 ${syncBusy ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span className="sm:hidden">Re-sync</span>
              <span className="hidden sm:inline">Re-sync A-to-Z</span>
            </button>
            <label className="h-9 sm:h-8 rounded-md border border-white/[0.1] bg-[#141417] text-[#F5F4F0] text-xs px-2 sm:px-3 flex items-center justify-center gap-1.5 cursor-pointer hover:bg-[#1C1C20] whitespace-nowrap">
              <Upload className="h-3 w-3 text-[#E8925A] shrink-0" aria-hidden="true" />
              <span>{txtUploading ? "..." : "Import .txt"}</span>
              <input
                type="file"
                accept=".txt"
                disabled={txtUploading}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) onUploadTxt(file);
                  e.target.value = "";
                }}
                className="hidden"
              />
            </label>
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
            onChange={(e) =>
              setMemCategory(
                e.target.value as "owner_profile" | "people" | "chat_specific" | "general_notes"
              )
            }
            className="col-span-5 sm:col-span-2 h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] px-2.5 text-base sm:text-xs text-[#F5F4F0]"
          >
            <option value="owner_profile">Owner</option>
            <option value="people">People</option>
            <option value="chat_specific">Chat</option>
            <option value="general_notes">Note</option>
          </select>
          <input
            aria-label="Memory label"
            type="text"
            value={memKey}
            onChange={(e) => setMemKey(e.target.value)}
            placeholder="Label"
            className="col-span-7 sm:col-span-3 h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] px-3 text-base sm:text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] focus:border-[#E8925A]"
          />
          <input
            aria-label="Fact to remember"
            type="text"
            value={memContent}
            onChange={(e) => setMemContent(e.target.value)}
            placeholder="Fact to remember..."
            className="col-span-8 sm:col-span-5 h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] px-3 text-base sm:text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] focus:border-[#E8925A]"
          />
          <button
            type="submit"
            className="col-span-4 sm:col-span-2 h-10 sm:h-9 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] font-semibold text-xs px-3 flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Save
          </button>
        </form>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex-1 flex items-center gap-2 rounded-md bg-[#141417] border border-white/[0.09] focus-within:border-[#E8925A] focus-within:ring-1 focus-within:ring-[#E8925A]/25 px-3 py-1.5 transition-all">
            <Search className="h-3.5 w-3.5 text-[#8B8A84] shrink-0" aria-hidden="true" />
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
              className="flex-1 min-w-0 bg-transparent text-base sm:text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] py-0.5 focus:outline-none"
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
                onClick={() => {
                  setMemFilter(val);
                  setMemLimit(35);
                }}
                className={`h-8 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                  memFilter === val
                    ? "bg-[#F5F4F0] text-[#09090B]"
                    : "text-[#8B8A84] hover:text-[#F5F4F0] border border-white/[0.07]"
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
            title="No memories match your filter"
            description="Save a fact above or tell Ira on WhatsApp:"
            codeHint="ira yaad rakhna ..."
          />
        ) : (
          filteredMemories.slice(0, memLimit).map((m) => (
            <div
              key={m.id}
              className="px-4 sm:px-6 py-3 flex items-start justify-between gap-4 hover:bg-white/[0.02] transition-colors"
            >
              <div className="space-y-0.5 min-w-0">
                <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider">
                  <span className="text-[#E8925A]">{m.category.replace("_", " ")}</span>
                  <span className="text-white/20">·</span>
                  <span className="text-[#8B8A84]">{m.source === "auto" ? "Auto" : "Saved"}</span>
                </div>
                <div className="text-sm font-medium text-[#F5F4F0] break-words">
                  {m.key}
                  {m.personName ? ` — ${m.personName}` : ""}
                </div>
                <p className="text-xs text-[#B4B2AC] leading-relaxed break-words">{m.content}</p>
              </div>
              <button
                type="button"
                aria-label={`Delete memory ${m.key}`}
                onClick={() => void onDeleteMemory(m.id)}
                className="p-2 -mr-1 text-[#8B8A84] hover:text-rose-400 shrink-0 cursor-pointer"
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
            className="w-full py-2 rounded-md border border-white/[0.08] bg-[#141417] hover:border-[#E8925A]/50 text-xs font-mono tabular-nums text-[#B4B2AC] cursor-pointer"
          >
            Load more ({filteredMemories.length - memLimit} remaining)
          </button>
        </div>
      ) : null}
    </div>
  );
}
