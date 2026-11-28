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
      <p className="text-sm font-medium text-[#F5F4F0]">{title}</p>
      <p className="text-xs text-[#8B8A84] leading-relaxed">
        {description}{" "}
        {codeHint ? <code className="font-mono text-[#E8925A]">{codeHint}</code> : null}
      </p>
      {action ? <div className="pt-2.5 flex justify-center">{action}</div> : null}
    </div>
  );
}
