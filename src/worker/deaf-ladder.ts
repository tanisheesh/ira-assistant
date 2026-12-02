import { DeafReason } from "./receive-monitor";

/**
 * Escalation ladder for a deaf WhatsApp socket (pure; persisted in Redis by deaf-guard):
 * 1. first detection      → recreate the socket in-process
 * 2. still deaf afterwards → alert owner + exit the process (Render restarts it); this is the
 *                            only recovery that reliably works for "deaf" Baileys sessions
 * 3. crash-loop guard      → after MAX_EXITS restarts in EXIT_WINDOW, alert only (needs relink)
 */

export const MAX_EXITS = 3;
export const EXIT_WINDOW_MS = 6 * 3600_000;
export const ALERT_ONLY_COOLDOWN_MS = 2 * 3600_000;

export interface DeafLadderState {
  stage: "ok" | "recreated";
  stageAt: number;
  exits: number[];
  lastAlertAt: number;
  lastReason: DeafReason | null;
}

export type DeafAction = "none" | "reset" | "recreate" | "restart" | "alert_only";

export function emptyDeafLadderState(): DeafLadderState {
  return { stage: "ok", stageAt: 0, exits: [], lastAlertAt: 0, lastReason: null };
}

/**
 * `lastDecodedAt` is the positive-evidence signal: after a recreate the ladder only resets once a
 * message is actually decoded again — a fresh socket merely "not yet judged deaf" is not enough.
 */
export function decideDeafAction(
  state: DeafLadderState,
  health: { healthy: boolean; reason?: DeafReason },
  now: number,
  lastDecodedAt: number | null
): { action: DeafAction; next: DeafLadderState } {
  const exits = state.exits.filter((t) => now - t < EXIT_WINDOW_MS);
  const recoveredSinceStage = lastDecodedAt !== null && lastDecodedAt > state.stageAt;

  if (state.stage === "recreated" && recoveredSinceStage) {
    return { action: "reset", next: { ...state, stage: "ok", stageAt: now, exits } };
  }
  if (health.healthy) return { action: "none", next: { ...state, exits } };

  const reason = health.reason ?? null;
  if (state.stage === "ok") {
    return {
      action: "recreate",
      next: { ...state, stage: "recreated", stageAt: now, exits, lastReason: reason },
    };
  }

  if (exits.length < MAX_EXITS) {
    return {
      action: "restart",
      next: { ...state, exits: [...exits, now], lastAlertAt: now, lastReason: reason },
    };
  }

  if (now - state.lastAlertAt >= ALERT_ONLY_COOLDOWN_MS) {
    return {
      action: "alert_only",
      next: { ...state, exits, lastAlertAt: now, lastReason: reason },
    };
  }
  return { action: "none", next: { ...state, exits, lastReason: reason } };
}
