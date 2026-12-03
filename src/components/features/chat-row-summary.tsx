import { ChevronDown, ChevronUp, Pencil } from "lucide-react";
import type { ChatMeta } from "@/lib/types";

interface ChatRowSummaryProps {
  chat: ChatMeta;
  isExpanded: boolean;
  onToggle: () => void;
  onRename: (chatId: string, currentName: string) => void;
  onSetTone: (chatId: string, tone: string) => void;
}

/** One chat in the directory: name, type, dossier/context badges, preview and reply tone. */
export function ChatRowSummary({
  chat,
  isExpanded,
  onToggle,
  onRename,
  onSetTone,
}: ChatRowSummaryProps) {
  return (
    <div className="px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 hover:bg-white/[0.02] transition-colors">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={onToggle}
            className="text-sm font-medium text-ink hover:text-accent inline-flex items-center gap-1.5 transition-colors cursor-pointer text-left min-w-0 max-w-full"
          >
            <span className="truncate">{chat.name}</span>
            {isExpanded ? (
              <ChevronUp className="h-3.5 w-3.5 text-accent shrink-0" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-ink-muted shrink-0" />
            )}
          </button>

          {!chat.isGroup ? (
            <button
              type="button"
              aria-label={`Rename ${chat.name}`}
              title="Rename contact"
              onClick={() => onRename(chat.chatId, chat.name)}
              className="p-2.5 sm:p-1.5 -m-1 sm:-m-0.5 rounded text-ink-muted hover:text-accent cursor-pointer shrink-0"
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-x-2 gap-y-0.5 flex-wrap font-mono text-[10px]">
          <span className="text-ink-muted">{chat.isGroup ? "Group" : "DM"}</span>
          {chat.messageCount ? (
            <span className="tabular-nums text-ink-muted">
              {chat.messageCount.toLocaleString()} msgs
            </span>
          ) : null}
          {chat.historySummary ? <span className="text-emerald-400">Dossier</span> : null}
          {chat.relationshipHint ? <span className="text-accent">Context</span> : null}
        </div>

        {chat.relationshipHint ? (
          <p className="text-xs text-ink-secondary truncate">{chat.relationshipHint}</p>
        ) : chat.historySummary ? (
          <p className="text-xs text-ink-muted line-clamp-1">{chat.historySummary}</p>
        ) : chat.lastMessagePreview ? (
          <p className="text-xs text-ink-muted truncate">
            {chat.lastSenderName ? `${chat.lastSenderName}: ` : ""}
            {chat.lastMessagePreview}
          </p>
        ) : null}
      </div>

      <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 w-full sm:w-auto pt-1 sm:pt-0">
        <span className="sm:hidden font-mono text-[10px] uppercase tracking-wider text-ink-muted">
          Reply Tone
        </span>
        <select
          aria-label={`Tone for ${chat.name}`}
          value={chat.tone}
          onChange={(e) => onSetTone(chat.chatId, e.target.value)}
          className="h-10 sm:h-8 rounded-md bg-surface border border-white/[0.1] px-2.5 text-sm sm:text-xs text-ink"
        >
          <option value="auto">Auto tone</option>
          <option value="casual">Casual Hinglish</option>
          <option value="professional">Professional</option>
        </select>
      </div>
    </div>
  );
}
