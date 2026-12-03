/** Anti-ban layer 4: bounded id sets that stop Ira from answering herself or a message twice. */

const sentMessageIds = new Set<string>();
const processedMessageIds = new Set<string>();

/**
 * Layer 4: Loop Deduplication trackers
 */
export function markMessageSentByIra(messageId?: string | null) {
  if (!messageId) return;
  sentMessageIds.add(messageId);
  if (sentMessageIds.size > 1000) {
    const first = sentMessageIds.values().next().value;
    if (first) sentMessageIds.delete(first);
  }
}

export function wasMessageSentByIra(messageId?: string | null): boolean {
  if (!messageId) return false;
  return sentMessageIds.has(messageId);
}

export function markMessageProcessed(messageId?: string | null): boolean {
  if (!messageId) return true;
  if (processedMessageIds.has(messageId)) {
    return false;
  }
  processedMessageIds.add(messageId);
  if (processedMessageIds.size > 1500) {
    const first = processedMessageIds.values().next().value;
    if (first) processedMessageIds.delete(first);
  }
  return true;
}
