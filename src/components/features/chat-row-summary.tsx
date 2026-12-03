import { ChevronDown, ChevronUp, Pencil } from "lucide-react";
import { DashboardState } from "./dashboard-types";

type ChatMetaEntry = DashboardState["chatsMeta"][string];

interface ChatRowSummaryProps {
  chat: ChatMetaEntry;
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
              onClick={() => onRename(chat.chatId, chat.name)}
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
          {chat.historySummary ? <span className="text-emerald-400">Dossier</span> : null}
          {chat.relationshipHint ? <span className="text-[#E8925A]">Context</span> : null}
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
  );
}
