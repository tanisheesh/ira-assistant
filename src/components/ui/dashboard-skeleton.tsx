"use client";

import React from "react";

export function DashboardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading Ira Command Center"
      className="min-h-screen bg-[#0B0B0D] text-[#F4F4F5] flex flex-col lg:flex-row"
    >
      <aside className="hidden lg:flex lg:flex-col lg:w-[260px] lg:h-screen lg:shrink-0 border-r border-white/[0.07] bg-[#0E0E11] p-4 justify-between">
        <div className="space-y-4">
          <div className="h-44 rounded-2xl bg-white/[0.05] animate-pulse" />
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-9 rounded-xl bg-white/[0.05] animate-pulse" />
            ))}
          </div>
        </div>
        <div className="h-10 rounded-xl bg-white/[0.05] animate-pulse" />
      </aside>

      <div className="flex-1 flex flex-col">
        <div className="h-14 border-b border-white/[0.07] px-6 flex items-center justify-between">
          <div className="h-4 w-36 rounded bg-white/[0.06] animate-pulse" />
          <div className="h-8 w-20 rounded-lg bg-white/[0.06] animate-pulse" />
        </div>
        <div className="max-w-4xl w-full mx-auto px-4 sm:px-8 py-8 space-y-6">
          <div className="space-y-2">
            <div className="h-3 w-32 rounded bg-white/[0.05] animate-pulse" />
            <div className="h-8 w-3/4 rounded bg-white/[0.06] animate-pulse" />
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-20 rounded-xl border border-white/[0.06] bg-[#141416] animate-pulse"
              />
            ))}
          </div>
          <div className="h-12 rounded-xl bg-[#141416] border border-white/[0.06] animate-pulse" />
          <div className="h-64 rounded-xl bg-[#141416] border border-white/[0.06] animate-pulse" />
        </div>
      </div>
    </div>
  );
}
