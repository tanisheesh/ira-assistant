import { sleep } from "../lib/anti-ban";
import { flushContactBook } from "../lib/contacts";
import { logger as appLogger } from "../lib/logger";
import { flushDirtyChatHistories, releaseWorkerLock } from "../lib/store";
import { clearScheduledReconnect } from "./reconnect";
import { ws } from "./worker-state";

/**
 * Closes the socket first (so no Signal ratchet update is truncated), drains auth writes and the
 * chat outbox, releases the worker lock, then exits. A non-zero code makes Render restart us.
 */
export async function shutdownWorker(reason: string, exitCode = 0) {
  if (ws.isShuttingDown) return;
  ws.isShuttingDown = true;
  clearScheduledReconnect();
  console.log(`\n🛑 ${reason}. Closing socket, settling keys & releasing lock...`);
  try {
    if (ws.activeSocket) {
      ws.activeSocket.end(new Error(`Shutdown (${reason})`));
      ws.activeSocket = null;
    }
    ws.connectionOpen = false;
    await sleep(350);
    if (ws.auth) await ws.auth.flushAuthWrites();
    await flushDirtyChatHistories();
    await flushContactBook();
    await releaseWorkerLock(ws.instanceId);
  } catch (err) {
    appLogger.error("IraWorker", "Shutdown cleanup failed", err);
  }
  process.exit(exitCode);
}
