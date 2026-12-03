/**
 * Output-token budget for one provider request: the caller's request (or the default), clamped to
 * `[min, max]`. Reasoning models need a floor so hidden thinking can't consume the whole answer;
 * the ceiling keeps one prompt from asking a paid model for an unbounded completion.
 */
export function clampOutputTokens(
  requested: number | undefined,
  { fallback, min, max }: { fallback: number; min: number; max: number }
): number {
  const value = Number.isFinite(requested) ? Math.floor(requested as number) : fallback;
  return Math.min(max, Math.max(min, value));
}
