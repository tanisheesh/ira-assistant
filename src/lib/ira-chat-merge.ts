/**
 * Pure reconciliation for the dashboard "Ask Ira" thread. Server history is the source of
 * truth, keyed by stable message ids; optimistic local bubbles survive only until the
 * server confirms them (or a short grace period), so a refresh can never make a just-sent
 * message vanish and reappear.
 */

export interface IraChatMessage {
  id: string;
  senderName: string;
  text: string;
  timestamp: string;
  fromMe: boolean;
  isAssistantReply?: boolean;
  latencyMs?: number;
  /** Local-only lifecycle: pending until the server has it, failed if the send errored. */
  status?: "pending" | "failed";
  /** Original prompt for retrying a failed send. */
  retryPrompt?: string;
  createdAtMs?: number;
}

export interface ServerHistoryEntry {
  messageId?: string;
  senderName: string;
  text: string;
  timestamp: string;
  fromMe: boolean;
  isAssistantReply?: boolean;
}

/** Grace period an optimistic bubble may stay visible without server confirmation. */
export const PENDING_GRACE_MS = 60_000;

function hashString(value: string): string {
  let h = 5381;
  for (let i = 0; i < value.length; i++) h = ((h << 5) + h + value.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Stable id for a history entry (legacy id-less entries get a content hash, not an index). */
export function stableHistoryId(entry: ServerHistoryEntry): string {
  if (entry.messageId) return entry.messageId;
  return `legacy_${entry.timestamp}_${hashString(`${entry.senderName}|${entry.text}`)}`;
}

export function mapServerHistory(entries: ServerHistoryEntry[]): IraChatMessage[] {
  return entries.map((m) => ({
    id: stableHistoryId(m),
    senderName: m.senderName,
    text: m.text,
    timestamp: m.timestamp,
    fromMe: m.fromMe,
    isAssistantReply: Boolean(m.isAssistantReply) || /\(ira\)$/i.test(m.senderName.trim()),
  }));
}

/** Most recent messages the dashboard API returns for one chat history request. */
export const IRA_CHAT_HISTORY_WINDOW = 60;

function sameMessage(a: IraChatMessage, b: IraChatMessage): boolean {
  return (
    a.id === b.id &&
    a.text === b.text &&
    a.timestamp === b.timestamp &&
    a.status === b.status &&
    a.latencyMs === b.latencyMs &&
    a.isAssistantReply === b.isAssistantReply
  );
}

/**
 * Merges a fresh server snapshot with local state:
 * - every server message is kept (server wins on content)
 * - local `pending` bubbles stay until the server has their id or the grace period passes
 * - local `failed` bubbles always stay (so the owner can retry)
 * - confirmed messages missing from a partial snapshot are dropped (server purge), but
 *   when the snapshot is a full window, older loaded messages that merely scrolled out of
 *   it are kept, so a new reply never makes the top of the thread jump
 * - unchanged messages keep their object identity, and an unchanged thread returns `local`
 *   itself, so a quiet poll causes no re-render
 */
export function mergeIraChat(
  local: IraChatMessage[],
  server: IraChatMessage[],
  nowMs = Date.now(),
  windowLimit = IRA_CHAT_HISTORY_WINDOW
): IraChatMessage[] {
  const serverIds = new Set(server.map((m) => m.id));
  const localById = new Map(local.map((m) => [m.id, m]));
  const merged: IraChatMessage[] = server.map((m) => {
    const prev = localById.get(m.id);
    const next = prev?.latencyMs ? { ...m, latencyMs: prev.latencyMs } : m;
    return prev && sameMessage(prev, next) ? prev : next;
  });

  const windowFull = server.length >= windowLimit;
  const oldestServerMs =
    server.length > 0 ? Math.min(...server.map((m) => Date.parse(m.timestamp))) : 0;

  for (const m of local) {
    if (serverIds.has(m.id)) continue;
    if (m.status === "failed") merged.push(m);
    else if (m.status === "pending") {
      if (nowMs - (m.createdAtMs || 0) < PENDING_GRACE_MS) merged.push(m);
    } else if (windowFull && Date.parse(m.timestamp) < oldestServerMs) {
      merged.push(m);
    }
  }

  merged.sort((a, b) => {
    const diff = Date.parse(a.timestamp) - Date.parse(b.timestamp);
    if (diff !== 0) return diff;
    return a.isAssistantReply === b.isAssistantReply ? 0 : a.isAssistantReply ? 1 : -1;
  });

  const unchanged = merged.length === local.length && merged.every((m, i) => m === local[i]);
  return unchanged ? local : merged;
}

/** Safely parses a fetch response body as JSON (504/HTML error pages return null). */
export async function readJsonSafely<T>(res: Response): Promise<T | null> {
  const type = res.headers.get("content-type") || "";
  if (!type.includes("application/json")) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}
