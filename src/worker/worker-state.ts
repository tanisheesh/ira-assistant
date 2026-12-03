import os from "os";
import makeWASocket from "@whiskeysockets/baileys";
import { createBoundedCacheStore } from "../lib/bounded-cache-store";
import type { HybridAuthHandle } from "../lib/redis-auth";
import { createReceiveMonitor, DeafReason } from "./receive-monitor";

export type WorkerSocket = ReturnType<typeof makeWASocket>;

/**
 * Process-wide mutable worker state shared by the split worker modules (connection,
 * live reader, timers, bridge). One object instead of scattered module-level `let`s.
 */
export const ws = {
  instanceId: `${os.hostname()}-${process.pid}-${Math.random().toString(36).slice(2, 6)}`,
  workerStartTime: Date.now(),
  activeSocket: null as WorkerSocket | null,
  auth: null as HybridAuthHandle | null,
  reconnectTimer: null as ReturnType<typeof setTimeout> | null,
  isStartingWorker: false,
  isRelinkingFullSync: false,
  isManuallyDisconnected: false,
  pendingPostPairingHistorySync: false,
  /** History messages are ingested only for the pairing / fresh-relink socket (anti-ban + state). */
  historyIngestAllowed: false,
  reconnectAttempts: 0,
  totalReconnects: 0,
  hasWorkerLock: false,
  isShuttingDown: false,
  lastSocketEventAt: Date.now(),
  connectedAtMs: 0,
  /** True between `connection: "open"` and the next close (receive-health is judged only then). */
  connectionOpen: false,
  totalMessagesRead: 0,
  lastMessageReadAt: null as string | null,
  statusMetricsDirty: false,
  lastOnDemandBackfillAt: 0,
  /** Set after a 405 close: retry with the live WhatsApp Web version instead of the bundled one. */
  preferLiveWaVersion: false,
  backfilledThisSession: new Set<string>(),
  focusAutoRepliedChats: new Map<string, number>(),
  msgRetryCounterCache: createBoundedCacheStore(2000, 60 * 60_000),
  receive: createReceiveMonitor(),
  deafReason: null as DeafReason | null,
  needsRelink: false,
};

export function uptimeSeconds(): number {
  return Math.floor((Date.now() - ws.workerStartTime) / 1000);
}
