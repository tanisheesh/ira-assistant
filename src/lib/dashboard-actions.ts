import { runWithAiDeadline } from "./ai/deadline";
import { contentActionHandlers } from "./dashboard-actions-content";
import { systemActionHandlers } from "./dashboard-actions-system";
import type {
  DashboardAction,
  DashboardActionHandlerMap,
  DashboardActionResult,
} from "./dashboard-action-schemas";

export type {
  DashboardAction,
  DashboardActionResult,
  DashboardPatchType,
} from "./dashboard-action-schemas";

/** Lookup map of every dashboard PATCH action (TypeScript enforces that each type has a handler). */
const ACTION_HANDLERS: DashboardActionHandlerMap = {
  ...contentActionHandlers,
  ...systemActionHandlers,
};

/**
 * LLM budget for one dashboard action (re-analyze, import, compact). `/api/**` functions get 30s on
 * Vercel, so provider calls stop starting new requests with headroom left to respond.
 */
const DASHBOARD_AI_BUDGET_MS = 25_000;

/** Runs one Zod-validated dashboard action (`dashboardActionSchema`). */
export async function executeDashboardAction(
  input: DashboardAction
): Promise<DashboardActionResult> {
  // TS cannot correlate the union member with its handler, so widen the handler's parameter.
  const handler = ACTION_HANDLERS[input.type] as (
    action: DashboardAction
  ) => Promise<DashboardActionResult>;
  return runWithAiDeadline(Date.now() + DASHBOARD_AI_BUDGET_MS, () => handler(input));
}
