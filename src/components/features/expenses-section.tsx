import { EmptyState } from "../ui/empty-state";
import { DashboardState } from "@/lib/dashboard-state";
import { ExpenseRow } from "./expense-row";

interface ExpensesSectionProps {
  expenses: NonNullable<DashboardState["expenses"]>;
  onSettleExpense: (id: string) => Promise<unknown>;
}

/** Open group splits tracked from WhatsApp (`ira note 335 split with @Name`). */
export function ExpensesSection({ expenses, onSettleExpense }: ExpensesSectionProps) {
  const openExpenses = expenses.filter((e) => e.status === "open");
  return (
    <section className="p-4 sm:p-5 space-y-3">
      <h2 className="font-mono text-[11px] uppercase tracking-wider tabular-nums text-ink-muted">
        Open Splits &amp; Expenses ({openExpenses.length})
      </h2>
      {openExpenses.length === 0 ? (
        <EmptyState
          title="No open splits"
          description="Track group bills on WhatsApp:"
          codeHint="ira note 335 split with @Name"
        />
      ) : (
        <div className="divide-y divide-white/[0.06]">
          {openExpenses.map((e) => (
            <ExpenseRow key={e.id} expense={e} onSettle={onSettleExpense} />
          ))}
        </div>
      )}
    </section>
  );
}
