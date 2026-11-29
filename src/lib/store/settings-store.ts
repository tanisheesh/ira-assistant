import { AssistantSettings, FocusModeState, MissedPing, MorningBriefConfig } from "../types";
import { KEEP, updateJsonKey } from "./cas";
import { DEFAULT_FOCUS_MODE, DEFAULT_MORNING_BRIEF, DEFAULT_SETTINGS } from "./defaults";
import { readKey, STORE_KEYS, writeKey } from "./redis-core";

const MAX_MISSED_PINGS = 60;

export async function getAssistantSettings(forceRefresh = false): Promise<AssistantSettings> {
  return readKey<AssistantSettings>(STORE_KEYS.settings, DEFAULT_SETTINGS, forceRefresh, 3000);
}

export async function setAssistantPaused(paused: boolean): Promise<AssistantSettings> {
  const next: AssistantSettings = { paused, updatedAt: new Date().toISOString() };
  await writeKey(STORE_KEYS.settings, next);
  return next;
}

/** Raw stored Focus Mode state (may still say `active` after its timer expired). */
export async function getRawFocusMode(forceRefresh = false): Promise<FocusModeState> {
  return readKey<FocusModeState>(STORE_KEYS.focusMode, DEFAULT_FOCUS_MODE, forceRefresh, 3000);
}

/**
 * Effective Focus Mode state. Pure read: an expired timer is reported as inactive but is NOT
 * written back, so the worker's expiry digest (which owns the transition) still fires.
 */
export async function getFocusMode(forceRefresh = false): Promise<FocusModeState> {
  const state = await getRawFocusMode(forceRefresh);
  if (state.active && state.untilISO && new Date(state.untilISO).getTime() <= Date.now()) {
    return { ...state, active: false };
  }
  return state;
}

export async function setFocusMode(patch: Partial<FocusModeState>): Promise<FocusModeState> {
  return updateJsonKey<FocusModeState>(STORE_KEYS.focusMode, DEFAULT_FOCUS_MODE, (cur) => ({
    ...cur,
    ...patch,
  }));
}

export async function listMissedPings(): Promise<MissedPing[]> {
  return readKey<MissedPing[]>(STORE_KEYS.missedPings, [], true);
}

export async function addMissedPing(ping: Omit<MissedPing, "id">): Promise<void> {
  const id = `ping_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  await updateJsonKey<MissedPing[]>(STORE_KEYS.missedPings, [], (all) =>
    [{ id, ...ping }, ...all].slice(0, MAX_MISSED_PINGS)
  );
}

export async function clearMissedPings(): Promise<void> {
  await writeKey(STORE_KEYS.missedPings, []);
}

/** Atomically removes and returns every missed ping (used by Focus Mode digests). */
export async function takeAllMissedPings(): Promise<MissedPing[]> {
  let taken: MissedPing[] = [];
  await updateJsonKey<MissedPing[]>(STORE_KEYS.missedPings, [], (all) => {
    taken = all;
    return all.length > 0 ? [] : KEEP;
  });
  return taken;
}

export async function deleteMissedPingsByChatIds(chatIds: string[]): Promise<number> {
  if (chatIds.length === 0) return 0;
  const targetSet = new Set(chatIds);
  let removed = 0;
  await updateJsonKey<MissedPing[]>(STORE_KEYS.missedPings, [], (all) => {
    const next = all.filter((p) => !targetSet.has(p.chatId));
    removed = all.length - next.length;
    return removed > 0 ? next : KEEP;
  });
  return removed;
}

export async function getMorningBriefConfig(forceRefresh = false): Promise<MorningBriefConfig> {
  return readKey<MorningBriefConfig>(
    STORE_KEYS.morningBrief,
    DEFAULT_MORNING_BRIEF,
    forceRefresh,
    10_000
  );
}

export async function updateMorningBriefConfig(
  patch: Partial<MorningBriefConfig>
): Promise<MorningBriefConfig> {
  return updateJsonKey<MorningBriefConfig>(
    STORE_KEYS.morningBrief,
    DEFAULT_MORNING_BRIEF,
    (cur) => ({ ...cur, ...patch })
  );
}

export async function getLastMemoryCompactAt(forceRefresh = false): Promise<number> {
  const raw = await readKey<{ timestamp: number }>(
    STORE_KEYS.lastMemoryCompactAt,
    { timestamp: 0 },
    forceRefresh,
    60_000
  );
  return typeof raw.timestamp === "number" ? raw.timestamp : 0;
}

export async function setLastMemoryCompactAt(timestamp = Date.now()): Promise<void> {
  await writeKey(STORE_KEYS.lastMemoryCompactAt, { timestamp });
}
