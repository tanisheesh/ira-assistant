import { DashboardState } from "@/lib/dashboard-state";

type ExpenseItem = NonNullable<DashboardState["expenses"]>[number];

interface ExpenseRowProps {
  expense: ExpenseItem;
  onSettle: (id: string) => Promise<void>;
  /** Overview card variant: smaller settle chip and no direction label. */
  compact?: boolean;
}

/** One open expense split with its Settle action. */
export function ExpenseRow({ expense: e, onSettle, compact = false }: ExpenseRowProps) {
  return (
    <div
      className={
        compact
          ? "flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.06]"
          : "py-2.5 flex items-center justify-between gap-3"
      }
    >
      <div className="min-w-0">
        <div
          className={`text-xs tabular-nums text-[#F5F4F0] truncate ${
            compact ? "font-medium" : "font-semibold"
          }`}
        >
          ₹{e.amount.toLocaleString("en-IN")} · {e.personName}
        </div>
        <div className="text-[11px] text-[#8B8A84] truncate">
          {compact ? e.description : `${e.description} (${e.direction.replace(/_/g, " ")})`}
        </div>
      </div>
      <button
        type="button"
        onClick={() => void onSettle(e.id)}
        className={
          compact
            ? "font-mono text-[10px] text-emerald-300 hover:text-emerald-200 border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 rounded cursor-pointer shrink-0"
            : "h-8 rounded-md bg-emerald-500/12 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20 text-[11px] font-medium px-3 cursor-pointer shrink-0 whitespace-nowrap"
        }
      >
        Settle
      </button>
    </div>
  );
}
