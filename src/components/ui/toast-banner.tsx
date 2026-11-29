"use client";

import React from "react";
import { Check, X } from "lucide-react";

interface ToastBannerProps {
  message: string | null;
  onClose: () => void;
}

export function ToastBanner({ message, onClose }: ToastBannerProps) {
  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] lg:bottom-14 left-4 right-4 sm:left-auto sm:right-6 z-50 sm:max-w-sm rounded-md border border-white/[0.14] bg-[#141417] px-3.5 py-2.5 text-xs text-[#F5F4F0] shadow-lg flex items-center justify-between gap-2.5"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
        <span className="truncate">{message}</span>
      </div>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={onClose}
        className="ml-1 p-1 rounded text-[#8B8A84] hover:text-white cursor-pointer shrink-0"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
