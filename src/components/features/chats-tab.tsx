"use client";

import React, { useEffect, useMemo, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { DrawerMessage } from "@/hooks/use-dashboard";
import { EmptyState } from "../ui/empty-state";
import { ChatContextEditor } from "./chat-context-editor";
import { ChatRowSummary } from "./chat-row-summary";
import type { ChatMeta } from "@/lib/types";

interface ChatsTabProps {
  allChats: ChatMeta[];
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
  onSaveChatContext: () => Promise<unknown>;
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

  const handleToggleRow = (chat: ChatMeta) => {
    if (expandedChatId === chat.chatId) {
      onCloseExpanded();
    } else {
      onExpandChat(chat.chatId, chat.historySummary, chat.relationshipHint);
    }
  };

  return (
    <div className="flex flex-col">
      {/* Top Toolbar */}
      <div className="p-4 sm:px-6 border-b border-white/[0.08] bg-panel space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="flex-1 flex items-center gap-2 rounded-md bg-surface border border-white/[0.1] focus-within:border-accent focus-within:ring-1 focus-within:ring-accent/25 px-3 py-1.5 transition-all">
            <Search className="h-3.5 w-3.5 text-ink-muted shrink-0" aria-hidden="true" />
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
              className="flex-1 min-w-0 bg-transparent text-base sm:text-xs text-ink placeholder:text-ink-muted py-0.5 focus:outline-none"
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
                  aria-pressed={chatTypeFilter === id}
                  onClick={() => {
                    setChatTypeFilter(id);
                    setChatLimit(35);
                  }}
                  className={`h-10 sm:h-8 px-3 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                    chatTypeFilter === id
                      ? "bg-ink text-canvas"
                      : "text-ink-muted hover:text-ink border border-white/[0.08]"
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
              className="h-10 sm:h-8 px-3 rounded-md text-xs font-mono border border-accent/35 bg-accent/10 text-accent hover:bg-accent/20 flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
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
            action={
              <button
                type="button"
                onClick={() => {
                  setChatQuery("");
                  setChatTypeFilter("all");
                }}
                className="h-10 sm:h-8 px-3.5 rounded-md border border-white/[0.12] bg-surface hover:bg-surface-hover text-ink text-xs font-medium cursor-pointer"
              >
                Clear filters
              </button>
            }
          />
        ) : (
          filteredChats.slice(0, chatLimit).map((chat) => {
            const isExpanded = expandedChatId === chat.chatId;
            return (
              <div key={chat.chatId} className={isExpanded ? "bg-rail" : ""}>
                <ChatRowSummary
                  chat={chat}
                  isExpanded={isExpanded}
                  onToggle={() => handleToggleRow(chat)}
                  onRename={onRenameChat}
                  onSetTone={onSetTone}
                />
                {isExpanded ? (
                  <ChatContextEditor
                    chat={chat}
                    messages={messages}
                    loadingThread={loadingThread}
                    dossierDraft={dossierDraft}
                    relationshipDraft={relationshipDraft}
                    onChangeDossier={onChangeDossier}
                    onChangeRelationship={onChangeRelationship}
                    onSave={onSaveChatContext}
                    onPurge={onPurgeChat}
                    onClose={onCloseExpanded}
                  />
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
            className="w-full py-2 rounded-md border border-white/[0.08] bg-surface hover:border-accent/50 text-xs font-mono tabular-nums text-ink-secondary cursor-pointer"
          >
            Load more ({filteredChats.length - chatLimit} remaining)
          </button>
        </div>
      ) : null}
    </div>
  );
}
