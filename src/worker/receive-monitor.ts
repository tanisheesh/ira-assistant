/**
 * Inbound-receive health tracking for the WhatsApp socket. A socket can stay "open" and keep
 * sending while WhatsApp stops delivering (or we stop decrypting) incoming messages — this
 * module makes that state observable and decides when the socket is "deaf".
 * Pure state + functions (no I/O) so every rule is unit-testable.
 */

export type DeafReason = "decrypt_failures" | "pending_sync_stuck" | "silence";

interface ReceiveEvent {
  at: number;
  kind: "decoded" | "stub";
}

export interface ReceiveMonitorState {
  connectedAt: number;
  pendingNotificationsAt: number | null;
  lastUpsertAt: number | null;
  lastDecodedAt: number | null;
  decodedSinceConnect: number;
  lastStubReason: string | null;
  events: ReceiveEvent[];
  totals: {
    upsertBatches: number;
    decoded: number;
    stubs: number;
    stubReasons: Record<string, number>;
    drops: Record<string, number>;
  };
}

export interface ReceiveHealthConfig {
  silenceMs: number;
  failureWindowMs: number;
  failureThreshold: number;
  pendingTimeoutMs: number;
  activeStartHour: number;
  activeEndHour: number;
  timezone: string;
}

const EVENT_RETENTION_MS = 60 * 60_000;
const MAX_EVENTS = 5000;

export function defaultReceiveHealthConfig(): ReceiveHealthConfig {
  const silenceMinutes = Number(process.env.RECEIVE_SILENCE_MINUTES || 45);
  return {
    silenceMs: Math.max(1, Number.isFinite(silenceMinutes) ? silenceMinutes : 45) * 60_000,
    failureWindowMs: 10 * 60_000,
    failureThreshold: 5,
    pendingTimeoutMs: 10 * 60_000,
    activeStartHour: 8,
    activeEndHour: 1,
    timezone: process.env.TIMEZONE || "Asia/Kolkata",
  };
}

export function createReceiveMonitor(now = Date.now()): ReceiveMonitorState {
  return {
    connectedAt: now,
    pendingNotificationsAt: null,
    lastUpsertAt: null,
    lastDecodedAt: null,
    decodedSinceConnect: 0,
    lastStubReason: null,
    events: [],
    totals: { upsertBatches: 0, decoded: 0, stubs: 0, stubReasons: {}, drops: {} },
  };
}

function pushEvent(m: ReceiveMonitorState, ev: ReceiveEvent) {
  m.events.push(ev);
  const cutoff = ev.at - EVENT_RETENTION_MS;
  while (m.events.length > 0 && (m.events[0].at < cutoff || m.events.length > MAX_EVENTS)) {
    m.events.shift();
  }
}

/**
 * A new socket was created: per-connection state restarts (lifetime totals are kept). Called at
 * socket creation, NOT on `open`, because WhatsApp can confirm the offline queue before `open`.
 */
export function resetForNewSocket(m: ReceiveMonitorState, now = Date.now()) {
  m.connectedAt = now;
  m.pendingNotificationsAt = null;
  m.decodedSinceConnect = 0;
}

/** The socket opened: connection-relative windows start now; a pending marker is preserved. */
export function markConnected(m: ReceiveMonitorState, now = Date.now()) {
  m.connectedAt = now;
}

export function markPendingNotificationsReceived(m: ReceiveMonitorState, now = Date.now()) {
  if (m.pendingNotificationsAt === null) m.pendingNotificationsAt = now;
}

export function recordUpsertBatch(m: ReceiveMonitorState, now = Date.now()) {
  m.lastUpsertAt = now;
  m.totals.upsertBatches++;
}

export function recordDecoded(m: ReceiveMonitorState, now = Date.now()) {
  m.lastDecodedAt = now;
  m.decodedSinceConnect++;
  m.totals.decoded++;
  pushEvent(m, { at: now, kind: "decoded" });
}

export function recordStub(m: ReceiveMonitorState, reason: string, now = Date.now()) {
  const clean = reason.slice(0, 60) || "unknown";
  m.lastStubReason = clean;
  m.totals.stubs++;
  m.totals.stubReasons[clean] = (m.totals.stubReasons[clean] || 0) + 1;
  pushEvent(m, { at: now, kind: "stub" });
}

export function recordDrop(m: ReceiveMonitorState, reason: string) {
  m.totals.drops[reason] = (m.totals.drops[reason] || 0) + 1;
}

function countSince(m: ReceiveMonitorState, kind: ReceiveEvent["kind"], since: number): number {
  return m.events.filter((e) => e.kind === kind && e.at >= since).length;
}

/** Whether `now` falls inside the owner's active hours (handles windows that wrap midnight). */
export function isWithinActiveHours(now: number, cfg: ReceiveHealthConfig): boolean {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: cfg.timezone, hour: "2-digit", hour12: false })
      .format(new Date(now))
      .slice(0, 2)
  );
  const { activeStartHour: start, activeEndHour: end } = cfg;
  return start <= end ? hour >= start && hour < end : hour >= start || hour < end;
}

/**
 * Decides whether the socket is deaf:
 * - decrypt_failures: ≥N undecryptable stubs and zero decoded messages in the failure window
 *   (counted only since the current connection opened)
 * - pending_sync_stuck: no offline-queue confirmation AND nothing decoded since connect
 * - silence: nothing decoded for the silence window during active hours (a fresh connection
 *   that has decoded nothing yet gets twice the window before being judged)
 */
export function evaluateReceiveHealth(
  m: ReceiveMonitorState,
  now: number,
  cfg: ReceiveHealthConfig
): { healthy: boolean; reason?: DeafReason } {
  // Only this connection's events count: a fresh socket must not inherit the old one's failures.
  const windowStart = Math.max(now - cfg.failureWindowMs, m.connectedAt);
  if (
    countSince(m, "stub", windowStart) >= cfg.failureThreshold &&
    countSince(m, "decoded", windowStart) === 0
  ) {
    return { healthy: false, reason: "decrypt_failures" };
  }

  // Some sessions never get the "offline queue done" marker; a socket that decodes messages is
  // not deaf, so the marker only matters while nothing at all has been decoded.
  if (
    m.pendingNotificationsAt === null &&
    m.decodedSinceConnect === 0 &&
    now - m.connectedAt > cfg.pendingTimeoutMs
  ) {
    return { healthy: false, reason: "pending_sync_stuck" };
  }

  if (isWithinActiveHours(now, cfg)) {
    const reference = Math.max(m.lastDecodedAt ?? 0, m.connectedAt);
    const window = m.decodedSinceConnect > 0 ? cfg.silenceMs : cfg.silenceMs * 2;
    if (now - reference > window) return { healthy: false, reason: "silence" };
  }
  return { healthy: true };
}

export function summarizeReceiveHealth(m: ReceiveMonitorState, now = Date.now()) {
  const hourAgo = now - 60 * 60_000;
  const topStub = Object.entries(m.totals.stubReasons).sort((a, b) => b[1] - a[1])[0];
  return {
    lastUpsertAt: m.lastUpsertAt ? new Date(m.lastUpsertAt).toISOString() : null,
    lastDecodedAt: m.lastDecodedAt ? new Date(m.lastDecodedAt).toISOString() : null,
    decodedLastHour: countSince(m, "decoded", hourAgo),
    stubsLastHour: countSince(m, "stub", hourAgo),
    topStubReason: topStub ? topStub[0] : null,
    pendingNotificationsReceived: m.pendingNotificationsAt !== null,
    totals: m.totals,
  };
}
