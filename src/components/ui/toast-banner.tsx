"use client";

import { AlertCircle, Check, RotateCw, X } from "lucide-react";

interface ToastBannerProps {
  toast: {
    message: string;
    tone: "success" | "error";
    retry?: () => void;
  } | null;
  onClose: () => void;
}

export function ToastBanner({ toast, onClose }: ToastBannerProps) {
  if (!toast) return null;
  const isError = toast.tone === "error";

  return (
    <div
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      className={`fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-14 left-4 right-4 sm:left-auto sm:right-6 z-50 sm:max-w-sm rounded-md border px-3.5 py-2.5 text-xs shadow-lg flex items-center justify-between gap-2.5 ${
        isError
          ? "border-rose-500/35 bg-[#1A1012] text-rose-100"
          : "border-white/[0.14] bg-surface text-ink"
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {isError ? (
          <AlertCircle className="h-3.5 w-3.5 text-rose-400 shrink-0" aria-hidden="true" />
        ) : (
          <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
        )}
        <span className="break-words">{toast.message}</span>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {toast.retry ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              toast.retry?.();
            }}
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-rose-400/30 bg-rose-500/15 hover:bg-rose-500/25 font-medium cursor-pointer"
          >
            <RotateCw className="h-3 w-3" aria-hidden="true" />
            Retry
          </button>
        ) : null}
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={onClose}
          className="p-2.5 sm:p-2 rounded text-ink-muted hover:text-white cursor-pointer"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
