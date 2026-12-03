"use client";

import React from "react";

interface EmptyStateProps {
  title: string;
  description: string;
  codeHint?: string;
  action?: React.ReactNode;
}

export function EmptyState({ title, description, codeHint, action }: EmptyStateProps) {
  return (
    <div className="py-12 px-6 text-center space-y-1.5">
      <p className="text-sm font-medium text-ink">{title}</p>
      <p className="text-xs text-ink-muted leading-relaxed">
        {description} {codeHint ? <code className="font-mono text-accent">{codeHint}</code> : null}
      </p>
      {action ? <div className="pt-2.5 flex justify-center">{action}</div> : null}
    </div>
  );
}
