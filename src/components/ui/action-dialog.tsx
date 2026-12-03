"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";
import { FOCUSABLE_SELECTOR, wrapFocusIndex } from "@/lib/focus-trap";

export interface ActionDialogConfig {
  mode: "confirm" | "prompt";
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  initialValue?: string;
  placeholder?: string;
  danger?: boolean;
  onConfirm: (value?: string) => void | Promise<void>;
}

interface ActionDialogProps {
  config: ActionDialogConfig | null;
  onClose: () => void;
}

function ActionDialogInner({
  config,
  onClose,
}: {
  config: ActionDialogConfig;
  onClose: () => void;
}) {
  const [value, setValue] = useState(config.initialValue ?? "");
  const [submitting, setSubmitting] = useState(false);
  const titleId = useId();
  const descriptionId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      );
      const current = focusable.indexOf(document.activeElement as HTMLElement);
      const next = wrapFocusIndex(current, focusable.length, e.shiftKey);
      if (next === null) return;
      e.preventDefault();
      focusable[next]?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    const frame = requestAnimationFrame(() =>
      (config.mode === "prompt" ? inputRef.current : cancelRef.current)?.focus()
    );
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      opener?.focus();
    };
  }, [config.mode, onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (config.mode === "prompt" && !value.trim()) return;
    setSubmitting(true);
    try {
      await config.onConfirm(config.mode === "prompt" ? value.trim() : undefined);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={config.description ? descriptionId : undefined}
        className="w-full max-w-md rounded-xl border border-white/10 bg-[#141416] p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-sm font-bold text-white">
            {config.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-2.5 sm:p-2 text-zinc-400 hover:bg-white/[0.06] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {config.description ? (
          <p
            id={descriptionId}
            className="text-xs text-zinc-300 leading-relaxed whitespace-pre-line"
          >
            {config.description}
          </p>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4">
          {config.mode === "prompt" ? (
            <input
              ref={inputRef}
              type="text"
              aria-labelledby={titleId}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={config.placeholder || "Enter value..."}
              className="w-full rounded-lg bg-[#0B0B0D] border border-white/15 px-3 py-2.5 text-base sm:text-sm text-white placeholder-zinc-400 focus:outline-none focus:border-accent"
            />
          ) : null}

          <div className="flex items-center justify-end gap-2">
            <button
              ref={cancelRef}
              type="button"
              onClick={onClose}
              className="min-h-10 sm:min-h-0 rounded-lg border border-white/10 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] hover:text-white cursor-pointer"
            >
              {config.cancelLabel || "Cancel"}
            </button>
            <button
              type="submit"
              disabled={submitting || (config.mode === "prompt" && !value.trim())}
              className={`min-h-10 sm:min-h-0 rounded-lg px-4 py-2 text-xs font-semibold transition cursor-pointer disabled:opacity-40 ${
                config.danger
                  ? "bg-rose-500 text-white hover:bg-rose-400"
                  : "bg-white text-[#0B0B0D] hover:bg-accent"
              }`}
            >
              {submitting ? "Working..." : config.confirmLabel || "Confirm"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ActionDialog({ config, onClose }: ActionDialogProps) {
  if (!config) return null;
  const dialogKey = `${config.mode}:${config.title}:${config.initialValue ?? ""}`;
  return <ActionDialogInner key={dialogKey} config={config} onClose={onClose} />;
}
