import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Request-scoped LLM deadline budget. The brain sets one deadline per incoming message;
 * every provider call inside it shrinks its own timeout to the time remaining, so chained
 * router → writer → rewrite calls can never exceed the serverless function limit.
 */
const deadlineStore = new AsyncLocalStorage<{ deadlineAt: number }>();

/** Minimum time worth starting another provider request with. */
export const MIN_PROVIDER_WINDOW_MS = 2000;

export function runWithAiDeadline<T>(deadlineAt: number, fn: () => Promise<T>): Promise<T> {
  return deadlineStore.run({ deadlineAt }, fn);
}

/**
 * Timeout to use for the next provider request: `min(defaultMs, remaining)`, or `null`
 * when the remaining budget is too small to start a new request.
 */
export function getAiRequestTimeoutMs(defaultMs: number): number | null {
  const ctx = deadlineStore.getStore();
  if (!ctx) return defaultMs;
  const remaining = ctx.deadlineAt - Date.now();
  if (remaining < MIN_PROVIDER_WINDOW_MS) return null;
  return Math.min(defaultMs, remaining);
}

export function getAiRemainingMs(): number | null {
  const ctx = deadlineStore.getStore();
  return ctx ? ctx.deadlineAt - Date.now() : null;
}
