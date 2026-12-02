import { fetchLatestBaileysVersion, fetchLatestWaWebVersion } from "@whiskeysockets/baileys";
import { logger as appLogger } from "../lib/logger";
import { ws } from "./worker-state";

let starter: (() => Promise<void>) | null = null;

/** Registers the function that (re)creates the WhatsApp socket (avoids an import cycle). */
export function setWorkerStarter(fn: () => Promise<void>) {
  starter = fn;
}

export function clearScheduledReconnect() {
  if (ws.reconnectTimer) {
    clearTimeout(ws.reconnectTimer);
    ws.reconnectTimer = null;
  }
}

/** Single reconnect timer: never lets two sockets race for the same session. */
export function scheduleWorkerReconnect(delayMs: number) {
  clearScheduledReconnect();
  if (ws.isShuttingDown || ws.isManuallyDisconnected || !starter) return;
  const start = starter;
  ws.reconnectTimer = setTimeout(() => {
    ws.reconnectTimer = null;
    start().catch((err: unknown) => appLogger.error("IraWorker", "Worker restart failed", err));
  }, delayMs);
}

/**
 * WhatsApp Web version for the socket. Baileys 7 ships a version it is tested against, so that
 * is the default; only after WhatsApp rejects it (405) do we try the live web version.
 */
export async function resolveWhatsAppWebVersion(): Promise<[number, number, number]> {
  if (ws.preferLiveWaVersion) {
    try {
      const live = await fetchLatestWaWebVersion({});
      if (live?.version && Array.isArray(live.version) && live.version.length === 3) {
        return live.version;
      }
    } catch (err) {
      appLogger.warn("IraWorker", "fetchLatestWaWebVersion failed; using Baileys version", {
        err: String(err).slice(0, 120),
      });
    }
  }
  const bundled = await fetchLatestBaileysVersion();
  return bundled.version;
}
