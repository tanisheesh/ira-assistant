/** Escapes every RegExp metacharacter, so arbitrary text (names, tokens) matches literally. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
