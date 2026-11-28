"use client";

import React from "react";

export function DashboardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading Ira Console"
      className="min-h-screen bg-[#09090B] text-[#F5F4F0] flex flex-col lg:flex-row"
    >
      <aside className="hidden lg:flex lg:flex-col lg:w-[232px] lg:h-screen lg:shrink-0 border-r border-white/[0.08] bg-[#0D0D10] p-4 justify-between">
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-white/[0.06] animate-pulse" />
            <div className="space-y-1.5 flex-1">
              <div className="h-3.5 w-16 rounded bg-white/[0.06] animate-pulse" />
              <div className="h-2.5 w-24 rounded bg-white/[0.05] animate-pulse" />
            </div>
          </div>
          <div className="space-y-1.5 pt-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-8 rounded-md bg-white/[0.04] animate-pulse" />
            ))}
          </div>
        </div>
        <div className="h-10 rounded-md bg-white/[0.04] animate-pulse" />
      </aside>

      <div className="flex-1 flex flex-col">
        <div className="h-13 border-b border-white/[0.08] px-6 flex items-center justify-between">
          <div className="h-4 w-32 rounded bg-white/[0.06] animate-pulse" />
          <div className="h-7 w-16 rounded-md bg-white/[0.06] animate-pulse" />
        </div>
        <div className="flex-1 grid grid-cols-1 xl:grid-cols-12">
          <div className="xl:col-span-8 p-6 space-y-4 border-r border-white/[0.08]">
            <div className="h-11 rounded-md bg-[#141417] border border-white/[0.06] animate-pulse" />
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="h-16 rounded-md bg-[#141417]/60 border border-white/[0.05] animate-pulse"
              />
            ))}
          </div>
          <div className="hidden xl:block xl:col-span-4 p-6 space-y-4 bg-[#0B0B0E]">
            <div className="h-28 rounded-md bg-[#141417]/70 border border-white/[0.05] animate-pulse" />
            <div className="h-44 rounded-md bg-[#141417]/70 border border-white/[0.05] animate-pulse" />
          </div>
        </div>
      </div>
    </div>
  );
}
