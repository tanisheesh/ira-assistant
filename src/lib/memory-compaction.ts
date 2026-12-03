import { transformAllMemories } from "./store";
import { KEEP } from "./store/cas";
import { MemoryNote } from "./types";

/** Long-term memory hygiene: de-duplication and the periodic LLM compaction pass. */

/** Pure dedup/noise filter used by the compactor (explicit memories always survive). */
export function dedupeMemories(all: MemoryNote[]): MemoryNote[] {
  const seenContent = new Set<string>();
  const seenKeys = new Map<string, MemoryNote>();
  const kept: MemoryNote[] = [];

  for (const m of all) {
    if (m.source === "explicit") {
      kept.push(m);
      continue;
    }

    const normContent = m.content
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const normKey = `${m.category}:${m.key.toLowerCase().replace(/[^a-z0-9]/g, "")}`;

    if (normContent.length < 10) continue;
    if (seenContent.has(normContent)) continue;

    const existingSameKey = seenKeys.get(normKey);
    if (existingSameKey) {
      if (m.content.length > existingSameKey.content.length) {
        const idx = kept.indexOf(existingSameKey);
        if (idx !== -1) kept[idx] = m;
        seenKeys.set(normKey, m);
      }
      continue;
    }

    seenContent.add(normContent);
    seenKeys.set(normKey, m);
    kept.push(m);
  }
  return kept;
}

/**
 * 🧠 Memory Hygiene Compactor: atomically deduplicates near-identical auto-memories and
 * removes low-value noise, keeping every explicit user-saved memory intact.
 */
export async function compactAndCleanMemories(): Promise<{
  before: number;
  after: number;
  removed: number;
}> {
  let before = 0;
  let after = 0;
  await transformAllMemories((all) => {
    before = all.length;
    if (before < 10) {
      after = before;
      return KEEP;
    }
    const kept = dedupeMemories(all);
    after = kept.length;
    return kept.length < before ? kept : KEEP;
  });
  return { before, after, removed: before - after };
}
