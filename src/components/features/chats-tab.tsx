"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { DrawerMessage } from "@/hooks/use-dashboard";
import { EmptyState } from "../ui/empty-state";
import { DashboardState } from "./dashboard-types";

type ChatMetaEntry = DashboardState["chatsMeta"][string];

interface ChatsTabProps {
  allChats: ChatMetaEntry[];
  expandedChatId: string | null;
  messages: DrawerMessage[];
  dossierDraft: string;
  relationshipDraft: string;
  loadingThread: boolean;
  contactsSyncing: boolean;
  contactsNotice: string | null;
  onSyncContacts: () => void;
  onExpandChat: (chatId: string, dossier?: string, relationshipHint?: string) => void;
  onCloseExpanded: () => void;
  onChangeDossier: (value: string) => void;
  onChangeRelationship: (value: string) => void;
  onSaveChatContext: () => Promise<void>;
  onRenameChat: (chatId: string, currentName: string) => void;
  onSetTone: (chatId: string, tone: string) => void;
  onPurgeChat: (chatId: string, chatName: string) => void;
}

export function ChatsTab({
  allChats,
  expandedChatId,
  messages,
  dossierDraft,
  relationshipDraft,
  loadingThread,
  contactsSyncing,
  contactsNotice,
  onSyncContacts,
  onExpandChat,
  onCloseExpanded,
  onChangeDossier,
  onChangeRelationship,
  onSaveChatContext,
  onRenameChat,
  onSetTone,
  onPurgeChat,
}: ChatsTabProps) {
  const [chatQuery, setChatQuery] = useState("");
  const [chatTypeFilter, setChatTypeFilter] = useState<"all" | "groups" | "dms">("all");
  const [chatLimit, setChatLimit] = useState(35);
  const [showMessagesPeek, setShowMessagesPeek] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!expandedChatId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseExpanded();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expandedChatId, onCloseExpanded]);

  const filteredChats = useMemo(() => {
    const q = chatQuery.trim().toLowerCase();
    return allChats.filter((c) => {
      if (chatTypeFilter === "groups" && !c.isGroup) return false;
      if (chatTypeFilter === "dms" && c.isGroup) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.historySummary || "").toLowerCase().includes(q) ||
        (c.relationshipHint || "").toLowerCase().includes(q) ||
        (c.lastMessagePreview || "").toLowerCase().includes(q)
      );
    });
  }, [allChats, chatQuery, chatTypeFilter]);

  const handleToggleRow = (chat: ChatMetaEntry) => {
    if (expandedChatId === chat.chatId) {
      setShowMessagesPeek(false);
      onCloseExpanded();
    } else {
      setShowMessagesPeek(false);
      onExpandChat(chat.chatId, chat.historySummary, chat.relationshipHint);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveChatContext();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col">
      {/* Top Toolbar */}
      <div className="p-4 sm:px-6 border-b border-white/[0.08] bg-[#0B0B0E] space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="flex-1 flex items-center gap-2 rounded-md bg-[#141417] border border-white/[0.1] focus-within:border-[#E8925A] focus-within:ring-1 focus-within:ring-[#E8925A]/25 px-3 py-1.5 transition-all">
            <Search className="h-3.5 w-3.5 text-[#8B8A84] shrink-0" aria-hidden="true" />
            <label htmlFor="chats-search-input" className="sr-only">
              Search synced chats
            </label>
            <input
              id="chats-search-input"
              data-no-focus-ring="true"
              type="text"
              value={chatQuery}
              onChange={(e) => {
                setChatQuery(e.target.value);
                setChatLimit(35);
              }}
              placeholder="Search contacts, groups, or dossiers..."
              className="flex-1 min-w-0 bg-transparent text-base sm:text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] py-0.5 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between sm:justify-start gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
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
                    setChatLimit(35);
                  }}
                  className={`h-9 sm:h-8 px-3 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    chatTypeFilter === id
                      ? "bg-[#F5F4F0] text-[#09090B]"
                      : "text-[#8B8A84] hover:text-[#F5F4F0] border border-white/[0.08]"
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
              className="h-9 sm:h-8 px-3 rounded-md text-xs font-mono border border-[#E8925A]/35 bg-[#E8925A]/10 text-[#E8925A] hover:bg-[#E8925A]/20 flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`h-3 w-3 shrink-0 ${contactsSyncing ? "animate-spin" : ""}`}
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
      </div>

      {/* Single Clean Directory List (Zero Nested Scrollbars!) */}
      <div className="divide-y divide-white/[0.06]">
        {filteredChats.length === 0 ? (
          <EmptyState
            title="No matching chats found"
            description="Try clearing your search filter or clicking Sync Contacts."
          />
        ) : (
          filteredChats.slice(0, chatLimit).map((chat) => {
            const isExpanded = expandedChatId === chat.chatId;
            return (
              <div key={chat.chatId} className={isExpanded ? "bg-[#0E0E11]" : ""}>
                {/* Row Summary */}
                <div className="px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 hover:bg-white/[0.02] transition-colors">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => handleToggleRow(chat)}
                        className="text-sm font-medium text-[#F5F4F0] hover:text-[#E8925A] inline-flex items-center gap-1.5 transition-colors cursor-pointer text-left min-w-0 max-w-full"
                      >
                        <span className="truncate">{chat.name}</span>
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5 text-[#E8925A] shrink-0" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 text-[#8B8A84] shrink-0" />
                        )}
                      </button>

                      {!chat.isGroup ? (
                        <button
                          type="button"
                          aria-label={`Rename ${chat.name}`}
                          title="Rename contact"
                          onClick={() => onRenameChat(chat.chatId, chat.name)}
                          className="p-1.5 -m-0.5 rounded text-[#8B8A84] hover:text-[#E8925A] cursor-pointer shrink-0"
                        >
                          <Pencil className="h-3 w-3" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap font-mono text-[10px]">
                      <span className="text-[#8B8A84]">{chat.isGroup ? "Group" : "DM"}</span>
                      {chat.messageCount ? (
                        <span className="tabular-nums text-[#8B8A84]">
                          {chat.messageCount.toLocaleString()} msgs
                        </span>
                      ) : null}
                      {chat.historySummary ? (
                        <span className="text-emerald-400">Dossier</span>
                      ) : null}
                      {chat.relationshipHint ? (
                        <span className="text-[#E8925A]">Context</span>
                      ) : null}
                    </div>

                    {chat.relationshipHint ? (
                      <p className="text-xs text-[#B4B2AC] truncate">{chat.relationshipHint}</p>
                    ) : chat.historySummary ? (
                      <p className="text-xs text-[#8B8A84] line-clamp-1">{chat.historySummary}</p>
                    ) : chat.lastMessagePreview ? (
                      <p className="text-xs text-[#8B8A84] truncate">
                        {chat.lastSenderName ? `${chat.lastSenderName}: ` : ""}
                        {chat.lastMessagePreview}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 w-full sm:w-auto pt-1 sm:pt-0">
                    <span className="sm:hidden font-mono text-[10px] uppercase tracking-wider text-[#8B8A84]">
                      Reply Tone
                    </span>
                    <select
                      aria-label={`Tone for ${chat.name}`}
                      value={chat.tone}
                      onChange={(e) => onSetTone(chat.chatId, e.target.value)}
                      className="h-9 sm:h-8 rounded-md bg-[#141417] border border-white/[0.1] px-2.5 text-sm sm:text-xs text-[#F5F4F0]"
                    >
                      <option value="auto">Auto tone</option>
                      <option value="casual">Casual Hinglish</option>
                      <option value="professional">Professional</option>
                    </select>
                  </div>
                </div>

                {/* Inline Expandable Context Editor (Closeable with ×, clicking row, or Esc!) */}
                {isExpanded ? (
                  <div className="px-4 sm:px-6 pb-5 pt-2.5 border-t border-white/[0.06] space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A] whitespace-nowrap">
                          Ira Context &amp; Dossier
                        </span>
                        <button
                          type="button"
                          aria-label="Close chat details"
                          title="Close (Esc)"
                          onClick={() => {
                            setShowMessagesPeek(false);
                            onCloseExpanded();
                          }}
                          className="sm:hidden h-8 w-8 rounded-md border border-white/[0.1] text-[#8B8A84] hover:text-white hover:bg-white/[0.06] inline-flex items-center justify-center cursor-pointer shrink-0"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowMessagesPeek((v) => !v)}
                          className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-md border border-white/[0.1] bg-[#141417] hover:bg-[#1C1C20] text-[11px] font-mono text-[#B4B2AC] hover:text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <MessageSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>
                            {showMessagesPeek ? "Hide msgs" : `Peek msgs (${messages.length})`}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onPurgeChat(chat.chatId, chat.name)}
                          className="h-9 sm:h-7 px-3 sm:px-2.5 rounded-md border border-rose-500/25 bg-rose-500/[0.08] hover:bg-rose-500/20 text-[11px] font-mono text-rose-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                        >
                          <Trash2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>Wipe trace</span>
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleSave()}
                          className="h-9 sm:h-7 px-3.5 sm:px-3 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] text-xs font-semibold cursor-pointer transition-colors disabled:opacity-40 whitespace-nowrap"
                        >
                          {saving ? "Saving..." : "Save"}
                        </button>
                        <button
                          type="button"
                          aria-label="Close chat details"
                          title="Close (Esc)"
                          onClick={() => {
                            setShowMessagesPeek(false);
                            onCloseExpanded();
                          }}
                          className="hidden sm:inline-flex h-7 w-7 rounded-md border border-white/[0.1] text-[#8B8A84] hover:text-white hover:bg-white/[0.06] items-center justify-center cursor-pointer shrink-0"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                      <div className="space-y-1.5">
                        <label
                          htmlFor={`rel-${chat.chatId}`}
                          className="block font-mono text-[10px] uppercase tracking-wider text-[#8B8A84]"
                        >
                          Relationship &amp; Pronoun Register
                        </label>
                        <input
                          id={`rel-${chat.chatId}`}
                          type="text"
                          value={relationshipDraft}
                          onChange={(e) => onChangeRelationship(e.target.value)}
                          placeholder="e.g. Younger brother (use tu/chhote) or Senior founder (call Arjun Bhaiya)"
                          className="w-full h-10 sm:h-9 rounded-md bg-[#141417] border border-white/[0.1] px-3 text-base sm:text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] focus:border-[#E8925A]"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor={`dossier-${chat.chatId}`}
                          className="block font-mono text-[10px] uppercase tracking-wider text-[#8B8A84]"
                        >
                          A-to-Z Chat Dossier
                        </label>
                        <textarea
                          id={`dossier-${chat.chatId}`}
                          rows={4}
                          value={dossierDraft}
                          onChange={(e) => onChangeDossier(e.target.value)}
                          placeholder="Background context Ira remembers about this chat..."
                          className="w-full rounded-md bg-[#141417] border border-white/[0.1] p-2.5 text-base sm:text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] leading-relaxed focus:border-[#E8925A]"
                        />
                      </div>
                    </div>

                    {showMessagesPeek ? (
                      <div className="rounded-md border border-white/[0.08] bg-[#09090B] p-3 sm:p-3.5 space-y-2">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-[#8B8A84]">
                          Last {Math.min(messages.length, 15)} synced messages (read-only debug)
                        </div>
                        {loadingThread ? (
                          <p className="text-xs font-mono text-[#8B8A84] py-2">Loading...</p>
                        ) : messages.length === 0 ? (
                          <p className="text-xs text-[#8B8A84] py-2">No cached messages yet.</p>
                        ) : (
                          <div className="divide-y divide-white/[0.05] sm:divide-y-0 sm:space-y-1.5">
                            {messages.slice(-15).map((m, idx) => (
                              <div
                                key={idx}
                                className="py-1.5 sm:py-0 text-xs flex flex-col sm:flex-row sm:items-baseline gap-0.5 sm:gap-2"
                              >
                                <div className="flex items-baseline gap-2 min-w-0 shrink-0">
                                  <span className="font-mono text-[10px] tabular-nums text-[#8B8A84] shrink-0">
                                    {new Date(m.timestamp).toLocaleTimeString([], {
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}
                                  </span>
                                  <span
                                    className={`font-medium truncate max-w-[200px] ${
                                      m.fromMe ? "text-[#E8925A]" : "text-emerald-400"
                                    }`}
                                  >
                                    {m.fromMe ? "You" : m.senderName}:
                                  </span>
                                </div>
                                <span className="text-[#B4B2AC] break-words min-w-0 flex-1 leading-relaxed">
                                  {m.text}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {filteredChats.length > chatLimit ? (
        <div className="p-4 border-t border-white/[0.08]">
          <button
            type="button"
            onClick={() => setChatLimit((n) => n + 40)}
            className="w-full py-2 rounded-md border border-white/[0.08] bg-[#141417] hover:border-[#E8925A]/50 text-xs font-mono tabular-nums text-[#B4B2AC] cursor-pointer"
          >
            Load more ({filteredChats.length - chatLimit} remaining)
          </button>
        </div>
      ) : null}
    </div>
  );
}
