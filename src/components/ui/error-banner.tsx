"use client";

import React from "react";
import { AlertCircle, RefreshCw } from "lucide-react";

interface ErrorBannerProps {
  message: string;
  onRetry?: () => void;
}

export function ErrorBanner({ message, onRetry }: ErrorBannerProps) {
  return (
    <div
      role="alert"
      className="border-b border-rose-500/25 bg-rose-500/[0.08] px-4 sm:px-6 py-2.5 flex items-start sm:items-center justify-between gap-3 text-xs text-rose-200"
    >
      <div className="flex items-start sm:items-center gap-2 min-w-0">
        <AlertCircle
          className="h-3.5 w-3.5 text-rose-400 shrink-0 mt-0.5 sm:mt-0"
          aria-hidden="true"
        />
        <span className="break-words font-medium leading-snug">{message}</span>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-md border border-rose-400/30 bg-rose-500/15 hover:bg-rose-500/25 px-2.5 py-1.5 text-[11px] font-medium text-rose-100 transition cursor-pointer shrink-0"
        >
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          Retry
        </button>
      ) : null}
    </div>
  );
}
