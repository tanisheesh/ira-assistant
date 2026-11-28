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
  const [memLimit, setMemLimit] = useState(25);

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
    <div className="space-y-5">
      <h1 className="sr-only">Long-Term Memory Vault</h1>

      <div className="rounded-xl border border-white/[0.08] bg-[#141416] p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="font-mono text-[11px] uppercase tracking-wider text-[#E8925A]">
              A-to-Z History Sync · {historySync?.phase || "ready"}
            </div>
            <p className="text-xs tabular-nums text-zinc-300">
              {historySync?.totalMessagesReceived
                ? `${historySync.totalMessagesReceived.toLocaleString()} historical msgs · ${historySync.chatsDigested} chats digested · ${historySync.memoriesExtracted} memories`
                : "Sync all past WhatsApp chats & phonebook names or import a .txt export."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={compacting}
              onClick={onCompactMemories}
              className="rounded-lg border border-white/10 bg-[#0B0B0D] hover:border-[#E8925A]/50 text-zinc-200 text-xs px-3 py-2 transition cursor-pointer disabled:opacity-40"
            >
              {compacting ? "Compacting..." : "Compact Duplicates"}
            </button>
            <button
              type="button"
              disabled={syncBusy}
              onClick={onStartFullHistorySync}
              className="rounded-lg bg-white hover:bg-[#E8925A] disabled:opacity-40 text-[#0B0B0D] font-semibold text-xs px-3 py-2 flex items-center gap-1.5 transition cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${syncBusy ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Re-sync A-to-Z</span>
            </button>
            <label className="rounded-lg border border-white/10 bg-[#0B0B0D] text-zinc-200 text-xs px-3 py-2 flex items-center gap-1.5 cursor-pointer">
              <Upload className="h-3.5 w-3.5 text-[#E8925A]" aria-hidden="true" />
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
          <p role="status" className="text-xs text-emerald-300">
            {syncNotice}
          </p>
        ) : null}
      </div>

      <form
        onSubmit={handleSubmit}
        className="rounded-xl border border-white/[0.08] bg-[#141416] p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2.5"
      >
        <select
          aria-label="Memory category"
          value={memCategory}
          onChange={(e) =>
            setMemCategory(
              e.target.value as "owner_profile" | "people" | "chat_specific" | "general_notes"
            )
          }
          className="sm:col-span-3 rounded-lg bg-[#0B0B0D] border border-white/10 px-2.5 py-2 text-xs text-white"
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
          className="sm:col-span-3 rounded-lg bg-[#0B0B0D] border border-white/10 px-3 py-2 text-xs text-white placeholder-zinc-400 focus:outline-none focus:border-[#E8925A]"
        />
        <input
          aria-label="Fact to remember"
          type="text"
          value={memContent}
          onChange={(e) => setMemContent(e.target.value)}
          placeholder="Fact to remember..."
          className="sm:col-span-4 rounded-lg bg-[#0B0B0D] border border-white/10 px-3 py-2 text-xs text-white placeholder-zinc-400 focus:outline-none focus:border-[#E8925A]"
        />
        <button
          type="submit"
          className="sm:col-span-2 rounded-lg bg-white hover:bg-[#E8925A] text-[#0B0B0D] font-semibold text-xs py-2 px-3 flex items-center justify-center gap-1 transition cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Save
        </button>
      </form>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="flex-1 flex items-center gap-2 rounded-xl bg-[#141416] border border-white/[0.08] px-3.5 py-2.5">
          <Search className="h-4 w-4 text-zinc-400 shrink-0" aria-hidden="true" />
          <label htmlFor="memory-search-input" className="sr-only">
            Search saved memories
          </label>
          <input
            id="memory-search-input"
            type="text"
            value={memQuery}
            onChange={(e) => {
              setMemQuery(e.target.value);
              setMemLimit(25);
            }}
            placeholder={`Search ${memories.length} memories...`}
            className="flex-1 bg-transparent text-sm text-white placeholder-zinc-400 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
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
                setMemLimit(25);
              }}
              className={`px-3 py-2 rounded-xl text-xs font-medium transition cursor-pointer ${
                memFilter === val
                  ? "bg-white text-[#0B0B0D]"
                  : "bg-[#141416] text-zinc-300 border border-white/[0.07]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {filteredMemories.length === 0 ? (
        <EmptyState
          title="No memories match your filter"
          description="Save a memory above or tell Ira on WhatsApp:"
          codeHint="ira yaad rakhna ..."
        />
      ) : (
        <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
          {filteredMemories.slice(0, memLimit).map((m) => (
            <div key={m.id} className="px-4 py-3.5 flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider">
                  <span className="text-[#E8925A]">{m.category.replace("_", " ")}</span>
                  <span className="text-zinc-500">·</span>
                  <span className="text-zinc-400">{m.source === "auto" ? "Auto" : "Saved"}</span>
                </div>
                <div className="text-sm font-semibold text-white break-words">
                  {m.key}
                  {m.personName ? ` — ${m.personName}` : ""}
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed break-words">{m.content}</p>
              </div>
              <button
                type="button"
                aria-label={`Delete memory ${m.key}`}
                onClick={() => void onDeleteMemory(m.id)}
                className="p-2 text-zinc-400 hover:text-rose-400 shrink-0 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      {filteredMemories.length > memLimit ? (
        <button
          type="button"
          onClick={() => setMemLimit((n) => n + 35)}
          className="w-full py-2.5 rounded-xl border border-white/[0.08] bg-[#141416] hover:border-[#E8925A]/50 text-xs font-mono tabular-nums text-zinc-200 transition cursor-pointer"
        >
          Load more ({filteredMemories.length - memLimit} remaining)
        </button>
      ) : null}
    </div>
  );
}
