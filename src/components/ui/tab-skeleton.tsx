/** Content-area placeholder while dashboard data loads (also the body of DashboardSkeleton). */
export function TabSkeleton({ label = "Loading dashboard data" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="flex-1 grid grid-cols-1 xl:grid-cols-12"
    >
      <div className="xl:col-span-8 p-6 space-y-4 border-r border-white/[0.08]">
        <div className="h-11 rounded-md bg-surface border border-white/[0.06] animate-pulse" />
        {Array.from({ length: 6 }).map((_, i) => (
          <div
            key={i}
            className="h-16 rounded-md bg-surface/60 border border-white/[0.05] animate-pulse"
          />
        ))}
      </div>
      <div className="hidden xl:block xl:col-span-4 p-6 space-y-4 bg-panel">
        <div className="h-28 rounded-md bg-surface/70 border border-white/[0.05] animate-pulse" />
        <div className="h-44 rounded-md bg-surface/70 border border-white/[0.05] animate-pulse" />
      </div>
    </div>
  );
}
