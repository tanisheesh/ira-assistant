/** Anti-ban layer 2: human-like reading/typing pauses and reminder staggering. */

export function randomBetween(minMs: number, maxMs: number): number {
  return Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Layer 2a: Realistic reading pause before typing starts (550ms - 1150ms)
 */
export function calculateReadingDelayMs(): number {
  return randomBetween(550, 1150);
}

/**
 * Layer 2b: Proportional typing simulation duration based on reply length (600ms - 2200ms)
 */
export function calculateTypingDelayMs(text: string): number {
  const base = Math.min(Math.max(text.length * 16, 700), 2100);
  const jitter = randomBetween(-120, 220);
  return Math.max(600, base + jitter);
}

/**
 * Layer 2c: Stagger delay when multiple scheduled reminders fire at the exact same minute
 */
export function calculateReminderStaggerMs(index: number): number {
  if (index <= 0) return 0;
  return randomBetween(4000, 7500);
}
