import { escapeRegExp } from "./regex";
import { WAKE_PREFIX_PATTERN } from "./wake-words";
import { getAssistantName } from "./assistant-identity";
import { isAssistantOwnOutput } from "./whatsapp-format";

export interface WakeDetectionResult {
  mode: "direct" | "inline";
  /** Cleaned command text (empty string when bare "ira" was sent!) */
  command: string;
  bareInvocation: boolean;
}

/**
 * Smart wake-word detector:
 * 1. `mode: "direct"`: Starts with `Ira`, `Hey Ira`, `Sun Ira`, `Bhai Ira`, `@Ira`, `/ira`
 *    OR contains `@Ira` anywhere -> instant 0ms trigger!
 *    NOTE: Bare `"ira"` returns `bareInvocation: true, command: ""` (NEVER fake "Hello!" so quoted messages work!)
 * 2. `mode: "inline"`: Standalone word `\bira\b` appears in the middle or end of a sentence
 *    (e.g. "Nice, aapke Tara ke tarah meri Ira bhi ban ke ready hai", "kal 2 baje yaad dilana ira")
 *    -> routed to fast ~180ms AI Intent Gate!
 */
export function detectWakeInvocation(
  text: string,
  assistantName = getAssistantName()
): WakeDetectionResult | null {
  if (!text) return null;
  const trimmed = text.trim();

  if (isAssistantOwnOutput(trimmed, assistantName)) {
    return null;
  }

  const escaped = escapeRegExp(assistantName);

  // 1. Direct prefix invocation ("Ira ...", "Hey Ira ...", "@Ira ...", "Sun Ira ...")
  const prefixRegex = new RegExp(
    `^(?:(?:${WAKE_PREFIX_PATTERN})\\s+)?[@/]?${escaped}(?:\\b|[,:!\\-])[,:!\\-\\s]*(.*)$`,
    "is"
  );
  const prefixMatch = trimmed.match(prefixRegex);
  if (prefixMatch) {
    const rest = (prefixMatch[1] || "").trim();
    return {
      mode: "direct",
      command: rest,
      bareInvocation: rest.length === 0,
    };
  }

  // 2. Explicit @Ira anywhere in message -> direct trigger
  const atTagRegex = new RegExp(`@${escaped}\\b`, "i");
  if (atTagRegex.test(trimmed)) {
    return {
      mode: "direct",
      command: trimmed.replace(atTagRegex, "").trim(),
      bareInvocation: false,
    };
  }

  // 3. Standalone word "Ira" anywhere in middle or end (strict word boundaries: never matches "viral", "iran", "pirate")
  const inlineRegex = new RegExp(`\\b${escaped}\\b`, "i");
  if (inlineRegex.test(trimmed)) {
    return {
      mode: "inline",
      command: trimmed,
      bareInvocation: false,
    };
  }

  return null;
}

/**
 * Backward-compatible helper for tests/callers expecting string | null
 */
export function extractWakeCommand(
  text: string,
  assistantName = getAssistantName()
): string | null {
  const res = detectWakeInvocation(text, assistantName);
  if (!res || res.mode !== "direct") return null;
  return res.command || "Hello!";
}
