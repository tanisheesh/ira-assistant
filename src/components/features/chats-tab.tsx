"use client";

import React, { useMemo, useState } from "react";
import { Pencil, RefreshCw, Search } from "lucide-react";
import { EmptyState } from "../ui/empty-state";
import { DashboardState } from "./dashboard-types";

type ChatMetaEntry = DashboardState["chatsMeta"][string];

interface ChatsTabProps {
  allChats: ChatMetaEntry[];
  contactsSyncing: boolean;
  contactsNotice: string | null;
  onSyncContacts: () => void;
  onOpenDrawer: (chatId: string, dossier?: string) => void;
  onRenameChat: (chatId: string, currentName: string) => void;
  onSetTone: (chatId: string, tone: string) => void;
}

export function ChatsTab({
  allChats,
  contactsSyncing,
  contactsNotice,
  onSyncContacts,
  onOpenDrawer,
  onRenameChat,
  onSetTone,
}: ChatsTabProps) {
  const [chatQuery, setChatQuery] = useState("");
  const [chatTypeFilter, setChatTypeFilter] = useState<"all" | "groups" | "dms">("all");
  const [chatLimit, setChatLimit] = useState(25);

  const filteredChats = useMemo(() => {
    const q = chatQuery.trim().toLowerCase();
    return allChats.filter((c) => {
      if (chatTypeFilter === "groups" && !c.isGroup) return false;
      if (chatTypeFilter === "dms" && c.isGroup) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.historySummary || "").toLowerCase().includes(q) ||
        (c.lastMessagePreview || "").toLowerCase().includes(q)
      );
    });
  }, [allChats, chatQuery, chatTypeFilter]);

  return (
    <div className="space-y-5">
      <h1 className="sr-only">Synced WhatsApp Chats</h1>

      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="flex-1 flex items-center gap-2 rounded-xl bg-[#141416] border border-white/[0.08] px-3.5 py-2.5">
          <Search className="h-4 w-4 text-zinc-400 shrink-0" aria-hidden="true" />
          <label htmlFor="chat-search-input" className="sr-only">
            Search synced chats
          </label>
          <input
            id="chat-search-input"
            type="text"
            value={chatQuery}
            onChange={(e) => {
              setChatQuery(e.target.value);
              setChatLimit(25);
            }}
            placeholder="Search chats, saved contacts, or history..."
            className="flex-1 bg-transparent text-sm text-white placeholder-zinc-400 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {(["all", "groups", "dms"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => {
                setChatTypeFilter(f);
                setChatLimit(25);
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium capitalize cursor-pointer transition ${
                chatTypeFilter === f
                  ? "bg-white text-[#0B0B0D]"
                  : "bg-[#141416] text-zinc-300 border border-white/[0.07]"
              }`}
            >
              {f}
            </button>
          ))}
          <button
            type="button"
            disabled={contactsSyncing}
            onClick={onSyncContacts}
            className="px-3 py-2 rounded-xl text-xs font-mono border border-[#E8925A]/40 bg-[#E8925A]/10 text-[#E8925A] hover:bg-[#E8925A]/20 flex items-center gap-1.5 cursor-pointer transition disabled:opacity-40"
          >
            <RefreshCw
              className={`h-3 w-3 ${contactsSyncing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>{contactsSyncing ? "Syncing..." : "Sync Contacts"}</span>
          </button>
        </div>
      </div>

      {contactsNotice ? (
        <p role="status" className="text-xs text-emerald-300 font-mono">
          {contactsNotice}
        </p>
      ) : null}

      {filteredChats.length === 0 ? (
        <EmptyState
          title="No matching chats found"
          description="Try clearing your search filter or syncing contacts from WhatsApp."
        />
      ) : (
        <div className="rounded-xl border border-white/[0.07] bg-[#141416] divide-y divide-white/[0.06]">
          {filteredChats.slice(0, chatLimit).map((chat) => (
            <div
              key={chat.chatId}
              className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
            >
              <div className="min-w-0 space-y-1 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => onOpenDrawer(chat.chatId, chat.historySummary)}
                    className="text-sm font-semibold text-white hover:text-[#E8925A] truncate transition cursor-pointer text-left"
                  >
                    {chat.name}
                  </button>
                  {!chat.isGroup ? (
                    <button
                      type="button"
                      aria-label={`Rename ${chat.name}`}
                      title="Rename contact"
                      onClick={() => onRenameChat(chat.chatId, chat.name)}
                      className="p-1 rounded text-zinc-400 hover:text-[#E8925A] transition cursor-pointer"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ) : null}
                  <span className="font-mono text-[10px] text-zinc-400">
                    {chat.isGroup ? "Group" : "DM"}
                  </span>
                  {chat.messageCount ? (
                    <span className="font-mono text-[10px] tabular-nums text-[#E8925A]">
                      · {chat.messageCount} msgs
                    </span>
                  ) : null}
                  {chat.historySummary ? (
                    <span className="font-mono text-[10px] text-emerald-400">· Dossier</span>
                  ) : null}
                </div>
                {chat.historySummary ? (
                  <p className="text-xs text-zinc-300 leading-relaxed">{chat.historySummary}</p>
                ) : chat.lastMessagePreview ? (
                  <p className="text-xs text-zinc-400 truncate">
                    {chat.lastSenderName ? `${chat.lastSenderName}: ` : ""}
                    {chat.lastMessagePreview}
                  </p>
                ) : null}
              </div>

              <select
                aria-label={`Tone for ${chat.name}`}
                value={chat.tone}
                onChange={(e) => onSetTone(chat.chatId, e.target.value)}
                className="rounded-lg bg-[#0B0B0D] border border-white/10 px-2.5 py-1.5 text-xs text-zinc-200 shrink-0 self-start"
              >
                <option value="auto">Auto tone</option>
                <option value="casual">Casual Hinglish</option>
                <option value="professional">Professional</option>
              </select>
            </div>
          ))}
        </div>
      )}

      {filteredChats.length > chatLimit ? (
        <button
          type="button"
          onClick={() => setChatLimit((n) => n + 30)}
          className="w-full py-2.5 rounded-xl border border-white/[0.08] bg-[#141416] hover:border-[#E8925A]/50 text-xs font-mono tabular-nums text-zinc-200 transition cursor-pointer"
        >
          Load more ({filteredChats.length - chatLimit} remaining)
        </button>
      ) : null}
    </div>
  );
}
