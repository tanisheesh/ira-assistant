import { MemoryCategory, MemoryNote } from "../types";
import { KEEP, updateJsonKey } from "./cas";
import { readKey, STORE_KEYS } from "./redis-core";

const MAX_MEMORIES = 500;

export async function listAllMemories(category?: MemoryCategory): Promise<MemoryNote[]> {
  const all = await readKey<MemoryNote[]>(STORE_KEYS.memories, [], true);
  if (!category) return all;
  return all.filter((m) => m.category === category);
}

/** Atomically rewrites the whole memory list (compactor) using a pure transform. */
export async function transformAllMemories(
  transform: (all: MemoryNote[]) => MemoryNote[] | typeof KEEP
): Promise<MemoryNote[]> {
  return updateJsonKey<MemoryNote[]>(STORE_KEYS.memories, [], (all) => {
    const next = transform(all);
    return next === KEEP ? KEEP : next.slice(0, MAX_MEMORIES);
  });
}

export async function upsertMemoryNote(note: MemoryNote): Promise<MemoryNote> {
  const normalizedKey = note.key.trim().toLowerCase();
  let saved: MemoryNote = note;
  await updateJsonKey<MemoryNote[]>(STORE_KEYS.memories, [], (all) => {
    const idx = all.findIndex(
      (m) =>
        m.key.trim().toLowerCase() === normalizedKey && (m.chatId || "") === (note.chatId || "")
    );
    if (idx === -1) {
      saved = note;
      return [note, ...all].slice(0, MAX_MEMORIES);
    }
    const next = all.slice();
    next[idx] = {
      ...next[idx],
      ...note,
      id: next[idx].id,
      createdAt: next[idx].createdAt,
      updatedAt: new Date().toISOString(),
    };
    saved = next[idx];
    return next;
  });
  return saved;
}

export async function deleteMemoryNote(idOrQuery: string): Promise<MemoryNote | null> {
  const q = idOrQuery.trim().toLowerCase();
  if (!q) return null;
  let deleted: MemoryNote | null = null;
  await updateJsonKey<MemoryNote[]>(STORE_KEYS.memories, [], (all) => {
    const target =
      all.find((m) => m.id.toLowerCase() === q || m.key.toLowerCase() === q) ||
      all.find((m) => m.key.toLowerCase().includes(q) || m.content.toLowerCase().includes(q));
    if (!target) {
      deleted = null;
      return KEEP;
    }
    deleted = target;
    return all.filter((m) => m.id !== target.id);
  });
  return deleted;
}
