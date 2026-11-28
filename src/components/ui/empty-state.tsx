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
    <div className="rounded-xl border border-white/[0.07] bg-[#141416] p-6 text-center space-y-2">
      <p className="text-sm font-semibold text-white">{title}</p>
      <p className="text-xs text-zinc-400 leading-relaxed">
        {description}{" "}
        {codeHint ? <code className="font-mono text-[#E8925A]">{codeHint}</code> : null}
      </p>
      {action ? <div className="pt-2 flex justify-center">{action}</div> : null}
    </div>
  );
}
