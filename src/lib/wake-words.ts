/**
 * Shared vocative prefixes that may precede the assistant's name in a direct invocation
 * ("Hey Ira", "Arre Ira", "Haan Ira …"). Single source of truth for wake detection and
 * bare-wake filtering so the two can never drift apart.
 */
export const WAKE_PREFIX_WORDS = [
  "hey",
  "hi",
  "hello",
  "yo",
  "oi",
  "oye",
  "oy",
  "ok",
  "okay",
  "sun",
  "suno",
  "bro",
  "bhai",
  "arey",
  "arre",
  "are",
  "abey",
  "haan",
  "han",
  "acha",
  "accha",
  "achha",
] as const;

/** Regex alternation of the prefixes, for embedding in wake regexes. */
export const WAKE_PREFIX_PATTERN = WAKE_PREFIX_WORDS.join("|");
