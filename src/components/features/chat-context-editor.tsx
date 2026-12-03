"use client";

import { useState } from "react";
import { MessageSquare, Trash2, X } from "lucide-react";
import { DrawerMessage } from "@/hooks/use-dashboard";
import { ChatMessagesPeek } from "./chat-messages-peek";
import { DashboardState } from "./dashboard-types";

type ChatMetaEntry = DashboardState["chatsMeta"][string];

interface ChatContextEditorProps {
  chat: ChatMetaEntry;
  messages: DrawerMessage[];
  loadingThread: boolean;
  dossierDraft: string;
  relationshipDraft: string;
  onChangeDossier: (value: string) => void;
  onChangeRelationship: (value: string) => void;
  onSave: () => Promise<void>;
  onPurge: (chatId: string, chatName: string) => void;
  onClose: () => void;
}

/** Expanded chat panel: relationship register, dossier editor, message peek and wipe. */
export function ChatContextEditor({
  chat,
  messages,
  loadingThread,
  dossierDraft,
  relationshipDraft,
  onChangeDossier,
  onChangeRelationship,
  onSave,
  onPurge,
  onClose,
}: ChatContextEditorProps) {
  const [showMessagesPeek, setShowMessagesPeek] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave();
    } finally {
      setSaving(false);
    }
  };

  return (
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
            onClick={onClose}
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
            <span>{showMessagesPeek ? "Hide msgs" : `Peek msgs (${messages.length})`}</span>
          </button>
          <button
            type="button"
            onClick={() => onPurge(chat.chatId, chat.name)}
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
            onClick={onClose}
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

      {showMessagesPeek ? <ChatMessagesPeek messages={messages} loading={loadingThread} /> : null}
    </div>
  );
}
