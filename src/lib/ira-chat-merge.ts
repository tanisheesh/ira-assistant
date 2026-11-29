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

/**
 * Merges a fresh server snapshot with local state:
 * - every server message is kept (server wins on content)
 * - local `pending` bubbles stay until the server has their id or the grace period passes
 * - local `failed` bubbles always stay (so the owner can retry)
 * - previously confirmed local messages missing from the server are dropped (server purge)
 */
export function mergeIraChat(
  local: IraChatMessage[],
  server: IraChatMessage[],
  nowMs = Date.now()
): IraChatMessage[] {
  const serverIds = new Set(server.map((m) => m.id));
  const localById = new Map(local.map((m) => [m.id, m]));
  const merged: IraChatMessage[] = server.map((m) => {
    const prev = localById.get(m.id);
    return prev?.latencyMs ? { ...m, latencyMs: prev.latencyMs } : m;
  });

  for (const m of local) {
    if (serverIds.has(m.id)) continue;
    if (m.status === "failed") merged.push(m);
    else if (m.status === "pending" && nowMs - (m.createdAtMs || 0) < PENDING_GRACE_MS) {
      merged.push(m);
    }
  }

  return merged.sort((a, b) => {
    const diff = Date.parse(a.timestamp) - Date.parse(b.timestamp);
    if (diff !== 0) return diff;
    return a.isAssistantReply === b.isAssistantReply ? 0 : a.isAssistantReply ? 1 : -1;
  });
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
