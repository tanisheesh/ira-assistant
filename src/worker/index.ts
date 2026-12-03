import "dotenv/config";
import { validateProductionEnv } from "../lib/env";
import { logger as appLogger } from "../lib/logger";
import { setStoreProcessRole } from "../lib/store";
import { startBackgroundTimers } from "./background-timers";
import { createBridgeHandlers } from "./bridge-handlers";
import { createWorkerHttpServer } from "./http-bridge";
import { setWorkerStarter } from "./reconnect";
import { createSafeSender } from "./send-dispatcher";
import { shutdownWorker } from "./shutdown";
import { startWhatsAppWorker } from "./worker-runner";
import { ws } from "./worker-state";

// Worker owns the passive-write outbox; every read still goes to Redis.
setStoreProcessRole("worker");

const sendSafeWhatsAppMessage = createSafeSender(() => ws.activeSocket);
const start = () => startWhatsAppWorker(sendSafeWhatsAppMessage);
setWorkerStarter(start);

startBackgroundTimers({
  send: sendSafeWhatsAppMessage,
  // Exit non-zero so Render restarts the process: the only reliable cure for a deaf session.
  restartProcess: (reason) => shutdownWorker(`Deaf-socket restart (${reason})`, 1),
});

const server = createWorkerHttpServer(createBridgeHandlers(sendSafeWhatsAppMessage));

process.on("unhandledRejection", (reason) => {
  appLogger.error("IraWorker", "Unhandled rejection", reason);
});
process.on("uncaughtException", (err) => {
  appLogger.error("IraWorker", "Uncaught exception", err);
});
process.on("SIGINT", () => void shutdownWorker("Received SIGINT"));
process.on("SIGTERM", () => void shutdownWorker("Received SIGTERM"));

const port = Number(process.env.PORT || 4000);
server.listen(port, "0.0.0.0", () => {
  const envCheck = validateProductionEnv("worker");
  if (!envCheck.ok) {
    appLogger.warn("IraWorker", "Worker env incomplete", {
      missing: envCheck.missing.join(", "),
      invalid: envCheck.invalid.join("; "),
    });
  }
  appLogger.info("IraWorker", "HTTP health and bridge listening", { port });
  start().catch((err: unknown) => appLogger.error("IraWorker", "Initial worker start failed", err));
});
