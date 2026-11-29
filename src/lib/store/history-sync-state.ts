import { HistorySyncState } from "../types";
import { updateJsonKey } from "./cas";
import { DEFAULT_HISTORY_SYNC } from "./defaults";
import { readKey, STORE_KEYS } from "./redis-core";

export async function getHistorySyncState(forceRefresh = false): Promise<HistorySyncState> {
  const loaded = await readKey<Partial<HistorySyncState>>(
    STORE_KEYS.historySync,
    DEFAULT_HISTORY_SYNC,
    forceRefresh,
    3000
  );
  return { ...DEFAULT_HISTORY_SYNC, ...loaded };
}

export async function updateHistorySyncState(
  patch: Partial<HistorySyncState>
): Promise<HistorySyncState> {
  return updateJsonKey<HistorySyncState>(STORE_KEYS.historySync, DEFAULT_HISTORY_SYNC, (cur) => ({
    ...DEFAULT_HISTORY_SYNC,
    ...cur,
    ...patch,
    lastUpdatedAt: new Date().toISOString(),
  }));
}
