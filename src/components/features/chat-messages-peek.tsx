import { DrawerMessage } from "@/hooks/use-dashboard";

/** Read-only view of the last 15 synced messages of the expanded chat. */
export function ChatMessagesPeek({
  messages,
  loading,
}: {
  messages: DrawerMessage[];
  loading: boolean;
}) {
  return (
    <div className="rounded-md border border-white/[0.08] bg-[#09090B] p-3 sm:p-3.5 space-y-2">
      <div className="font-mono text-[10px] uppercase tracking-wider text-[#8B8A84]">
        Last {Math.min(messages.length, 15)} synced messages (read-only debug)
      </div>
      {loading ? (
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
  );
}
