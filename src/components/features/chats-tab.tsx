"use client";

import React, { useMemo, useState } from "react";
import { ArrowLeft, ChevronDown, ChevronUp, Pencil, RefreshCw, Search } from "lucide-react";
import { DrawerMessage } from "@/hooks/use-dashboard";
import { EmptyState } from "../ui/empty-state";
import { DashboardState } from "./dashboard-types";

type ChatMetaEntry = DashboardState["chatsMeta"][string];

interface ChatsTabProps {
  allChats: ChatMetaEntry[];
  selectedChatId: string | null;
  messages: DrawerMessage[];
  dossierDraft: string;
  loadingThread: boolean;
  contactsSyncing: boolean;
  contactsNotice: string | null;
  onSyncContacts: () => void;
  onSelectChat: (chatId: string, dossier?: string) => void;
  onClearSelection: () => void;
  onChangeDossier: (value: string) => void;
  onSaveDossier: () => void;
  onRenameChat: (chatId: string, currentName: string) => void;
  onSetTone: (chatId: string, tone: string) => void;
}

export function ChatsTab({
  allChats,
  selectedChatId,
  messages,
  dossierDraft,
  loadingThread,
  contactsSyncing,
  contactsNotice,
  onSyncContacts,
  onSelectChat,
  onClearSelection,
  onChangeDossier,
  onSaveDossier,
  onRenameChat,
  onSetTone,
}: ChatsTabProps) {
  const [chatQuery, setChatQuery] = useState("");
  const [chatTypeFilter, setChatTypeFilter] = useState<"all" | "groups" | "dms">("all");
  const [chatLimit, setChatLimit] = useState(40);
  const [dossierOpen, setDossierOpen] = useState(true);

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

  const selectedMeta = selectedChatId
    ? allChats.find((c) => c.chatId === selectedChatId) || null
    : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 h-full min-h-[600px]">
      {/* Left Pane: Searchable Chat List */}
      <div
        className={`lg:col-span-5 xl:col-span-4 border-r border-white/[0.08] bg-[#0B0B0E] flex flex-col min-h-0 ${
          selectedChatId ? "hidden lg:flex" : "flex"
        }`}
      >
        <div className="p-3 border-b border-white/[0.08] space-y-2.5 shrink-0">
          <div className="flex items-center gap-2 rounded-md bg-[#141417] border border-white/[0.09] px-3 py-1.5">
            <Search className="h-3.5 w-3.5 text-[#8B8A84] shrink-0" aria-hidden="true" />
            <label htmlFor="inbox-search-input" className="sr-only">
              Search synced chats
            </label>
            <input
              id="inbox-search-input"
              type="text"
              value={chatQuery}
              onChange={(e) => {
                setChatQuery(e.target.value);
                setChatLimit(40);
              }}
              placeholder="Search chats or dossiers..."
              className="flex-1 bg-transparent text-xs text-[#F5F4F0] placeholder:text-[#8B8A84]"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {(
                [
                  ["all", "All"],
                  ["groups", "Groups"],
                  ["dms", "DMs"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setChatTypeFilter(id);
                    setChatLimit(40);
                  }}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer transition-colors ${
                    chatTypeFilter === id
                      ? "bg-[#F5F4F0] text-[#09090B]"
                      : "text-[#8B8A84] hover:text-[#F5F4F0]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={contactsSyncing}
              onClick={onSyncContacts}
              className="px-2 py-1 rounded text-[10px] font-mono border border-[#E8925A]/35 bg-[#E8925A]/10 text-[#E8925A] hover:bg-[#E8925A]/20 flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-40"
            >
              <RefreshCw
                className={`h-2.5 w-2.5 ${contactsSyncing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{contactsSyncing ? "Syncing" : "Sync"}</span>
            </button>
          </div>

          {contactsNotice ? (
            <p role="status" className="text-[11px] text-emerald-300 font-mono">
              {contactsNotice}
            </p>
          ) : null}
        </div>

        <div className="flex-1 lg:overflow-y-auto divide-y divide-white/[0.06]">
          {filteredChats.length === 0 ? (
            <EmptyState
              title="No matching chats"
              description="Clear your search filter or sync contacts."
            />
          ) : (
            filteredChats.slice(0, chatLimit).map((chat) => {
              const active = chat.chatId === selectedChatId;
              return (
                <button
                  key={chat.chatId}
                  type="button"
                  onClick={() => onSelectChat(chat.chatId, chat.historySummary)}
                  className={`w-full text-left px-4 py-3 transition-colors cursor-pointer space-y-1 ${
                    active ? "bg-white/[0.07]" : "hover:bg-white/[0.03]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-xs font-medium truncate ${
                        active ? "text-[#E8925A]" : "text-[#F5F4F0]"
                      }`}
                    >
                      {chat.name}
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-[#8B8A84] shrink-0">
                      {chat.messageCount ? `${chat.messageCount}` : chat.isGroup ? "Grp" : "DM"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] text-[#8B8A84] truncate">
                      {chat.lastMessagePreview
                        ? `${chat.lastSenderName ? `${chat.lastSenderName}: ` : ""}${chat.lastMessagePreview}`
                        : chat.historySummary || (chat.isGroup ? "WhatsApp Group" : "Direct Chat")}
                    </p>
                    {chat.historySummary ? (
                      <span
                        title="Dossier indexed"
                        className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0"
                      />
                    ) : null}
                  </div>
                </button>
              );
            })
          )}

          {filteredChats.length > chatLimit ? (
            <div className="p-3">
              <button
                type="button"
                onClick={() => setChatLimit((n) => n + 40)}
                className="w-full py-2 rounded-md border border-white/[0.08] bg-[#141417] hover:border-[#E8925A]/50 text-[11px] font-mono tabular-nums text-[#B4B2AC] cursor-pointer"
              >
                Load more ({filteredChats.length - chatLimit} remaining)
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Right Pane: Selected Chat Thread + Inline Editable Dossier */}
      <div
        className={`lg:col-span-7 xl:col-span-8 flex-col min-h-0 bg-[#09090B] ${
          selectedChatId ? "flex" : "hidden lg:flex"
        }`}
      >
        {!selectedChatId ? (
          <div className="flex-1 flex items-center justify-center p-8">
            <EmptyState
              title="Select a conversation"
              description="Click any synced WhatsApp group or DM on the left to inspect its last 60 messages, tone, and A-to-Z dossier."
            />
          </div>
        ) : (
          <>
            <div className="h-13 px-4 sm:px-5 border-b border-white/[0.08] bg-[#0D0D10] flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  aria-label="Back to chat list"
                  onClick={onClearSelection}
                  className="lg:hidden p-1.5 rounded-md text-[#B4B2AC] hover:text-white hover:bg-white/[0.06] cursor-pointer"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h2 className="text-sm font-semibold text-[#F5F4F0] truncate">
                      {selectedMeta?.name || selectedChatId}
                    </h2>
                    {selectedMeta && !selectedMeta.isGroup ? (
                      <button
                        type="button"
                        aria-label={`Rename ${selectedMeta.name}`}
                        title="Rename contact"
                        onClick={() => onRenameChat(selectedMeta.chatId, selectedMeta.name)}
                        className="p-1 rounded text-[#8B8A84] hover:text-[#E8925A] cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                  <div className="font-mono text-[10px] tabular-nums text-[#8B8A84]">
                    {selectedMeta?.isGroup ? "Group" : "DM"} · {messages.length} synced messages
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <select
                  aria-label="Chat tone"
                  value={selectedMeta?.tone || "auto"}
                  onChange={(e) => onSetTone(selectedChatId, e.target.value)}
                  className="rounded-md bg-[#141417] border border-white/10 px-2.5 py-1 text-xs text-[#F5F4F0]"
                >
                  <option value="auto">Auto tone</option>
                  <option value="casual">Casual Hinglish</option>
                  <option value="professional">Professional</option>
                </select>
                <button
                  type="button"
                  onClick={() => setDossierOpen((v) => !v)}
                  className="h-7 px-2.5 rounded-md border border-white/[0.08] bg-[#141417] text-[11px] font-mono text-[#B4B2AC] hover:text-white inline-flex items-center gap-1 cursor-pointer"
                >
                  Dossier
                  {dossierOpen ? (
                    <ChevronUp className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-3 w-3" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {dossierOpen ? (
              <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08] bg-[#0E0E11] space-y-2 shrink-0">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="inline-dossier-textarea"
                    className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A]"
                  >
                    A-to-Z Chat Dossier
                  </label>
                  <button
                    type="button"
                    onClick={onSaveDossier}
                    className="text-[11px] font-semibold bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] px-2.5 py-1 rounded cursor-pointer transition-colors"
                  >
                    Save
                  </button>
                </div>
                <textarea
                  id="inline-dossier-textarea"
                  rows={2}
                  value={dossierDraft}
                  onChange={(e) => onChangeDossier(e.target.value)}
                  placeholder="Ira builds this dossier automatically from chat history, or add custom notes here..."
                  className="w-full rounded-md bg-[#141417] border border-white/[0.09] p-2.5 text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] leading-relaxed focus:border-[#E8925A]"
                />
              </div>
            ) : null}

            <div className="flex-1 lg:overflow-y-auto p-4 sm:p-5 space-y-2.5">
              {loadingThread ? (
                <div className="space-y-3 py-4">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-12 rounded-md bg-white/[0.04] animate-pulse max-w-md"
                    />
                  ))}
                </div>
              ) : messages.length === 0 ? (
                <EmptyState
                  title="No cached messages yet"
                  description="New live messages in this chat will appear here automatically."
                />
              ) : (
                messages.map((m, idx) => (
                  <div
                    key={idx}
                    className={`flex flex-col ${m.fromMe ? "items-end" : "items-start"}`}
                  >
                    <div
                      className={`max-w-[82%] rounded-lg px-3.5 py-2 text-xs space-y-0.5 ${
                        m.fromMe
                          ? "bg-[#E8925A]/14 border border-[#E8925A]/25 text-[#F5F4F0]"
                          : "bg-[#141417] border border-white/[0.07] text-[#F5F4F0]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-4 text-[10px] font-mono tabular-nums text-[#8B8A84]">
                        <span className={m.fromMe ? "text-[#E8925A]" : "text-emerald-400"}>
                          {m.fromMe ? "You" : m.senderName}
                        </span>
                        <span>
                          {new Date(m.timestamp).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      <p className="leading-relaxed break-words">{m.text}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
