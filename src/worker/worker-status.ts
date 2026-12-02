import { getAntiBanMetrics } from "../lib/anti-ban";
import { WorkerConnectionStatus, WorkerReceiveHealth } from "../lib/types";
import { updateWorkerStatus } from "../lib/store";
import { summarizeReceiveHealth } from "./receive-monitor";
import { uptimeSeconds, ws } from "./worker-state";

export function getReceiveHealth(): WorkerReceiveHealth {
  const s = summarizeReceiveHealth(ws.receive);
  return {
    lastDecodedAt: s.lastDecodedAt,
    decodedLastHour: s.decodedLastHour,
    stubsLastHour: s.stubsLastHour,
    topStubReason: s.topStubReason,
    pendingNotificationsReceived: s.pendingNotificationsReceived,
    deafSuspect: ws.deafReason !== null,
    deafReason: ws.deafReason,
    needsRelink: ws.needsRelink,
  };
}

/** Publishes worker status with the shared telemetry (uptime, counters, anti-ban, receive health). */
export async function publishWorkerStatus(
  patch: Partial<WorkerConnectionStatus> & Pick<WorkerConnectionStatus, "state">,
  paused?: boolean
) {
  return updateWorkerStatus({
    uptimeSeconds: uptimeSeconds(),
    reconnectCount: ws.totalReconnects,
    totalMessagesRead: ws.totalMessagesRead,
    lastMessageReadAt: ws.lastMessageReadAt,
    antiBan: getAntiBanMetrics(paused),
    receiveHealth: getReceiveHealth(),
    ...patch,
  });
}
