"use client";

import React, { useEffect, useId } from "react";
import { X } from "lucide-react";
import { DrawerMessage } from "@/hooks/use-dashboard";

interface ChatDrawerProps {
  chatId: string | null;
  chatName: string;
  messages: DrawerMessage[];
  dossierDraft: string;
  loading: boolean;
  onChangeDossier: (value: string) => void;
  onSaveDossier: () => void;
  onClose: () => void;
}

export function ChatDrawer({
  chatId,
  chatName,
  messages,
  dossierDraft,
  loading,
  onChangeDossier,
  onSaveDossier,
  onClose,
}: ChatDrawerProps) {
  const titleId = useId();

  useEffect(() => {
    if (!chatId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [chatId, onClose]);

  if (!chatId) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-lg bg-[#0E0E11] border-l border-white/[0.08] h-full flex flex-col"
      >
        <div className="h-14 px-5 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 id={titleId} className="text-sm font-bold text-white truncate">
              {chatName}
            </h2>
            <div className="font-mono text-[10px] tabular-nums text-zinc-400">
              Last {messages.length} synced messages &amp; dossier
            </div>
          </div>
          <button
            type="button"
            aria-label="Close chat drawer"
            onClick={onClose}
            className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 border-b border-white/[0.08] space-y-2 shrink-0 bg-[#141416]">
          <div className="flex items-center justify-between">
            <label
              htmlFor="chat-dossier-textarea"
              className="font-mono text-[10px] uppercase tracking-wider text-[#E8925A]"
            >
              A-to-Z Chat Dossier (Editable)
            </label>
            <button
              type="button"
              onClick={onSaveDossier}
              className="text-[11px] font-semibold bg-white hover:bg-[#E8925A] text-[#0B0B0D] px-2.5 py-1 rounded-md cursor-pointer"
            >
              Save Dossier
            </button>
          </div>
          <textarea
            id="chat-dossier-textarea"
            rows={3}
            value={dossierDraft}
            onChange={(e) => onChangeDossier(e.target.value)}
            placeholder="No dossier yet — Ira writes this automatically as messages arrive, or add notes here..."
            className="w-full rounded-lg bg-[#0B0B0D] border border-white/10 p-2.5 text-xs text-zinc-200 leading-relaxed focus:outline-none focus:border-[#E8925A]"
          />
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {loading ? (
            <div className="space-y-3 py-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-12 rounded-xl bg-white/[0.05] animate-pulse" />
              ))}
            </div>
          ) : messages.length === 0 ? (
            <div className="text-xs text-zinc-400 py-8 text-center">
              No cached recent messages for this chat yet.
            </div>
          ) : (
            messages.map((m, idx) => (
              <div key={idx} className={`flex flex-col ${m.fromMe ? "items-end" : "items-start"}`}>
                <div
                  className={`max-w-[85%] rounded-xl px-3 py-2 text-xs space-y-0.5 ${
                    m.fromMe
                      ? "bg-[#E8925A]/15 border border-[#E8925A]/30 text-zinc-100"
                      : "bg-[#18181C] border border-white/[0.06] text-zinc-200"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 text-[10px] font-mono tabular-nums text-zinc-400">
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
      </div>
    </div>
  );
}
