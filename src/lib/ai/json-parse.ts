/** Tolerant JSON extraction from LLM output (think blocks, code fences, leading prose). */

export function stripThinkBlocks(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

export function parseJsonResilient<T>(raw: string): T | null {
  const noThink = stripThinkBlocks(raw);
  try {
    return JSON.parse(noThink) as T;
  } catch {
    const cleaned = noThink
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    try {
      return JSON.parse(cleaned) as T;
    } catch {
      const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");
      if (start !== -1 && end > start) {
        try {
          return JSON.parse(cleaned.slice(start, end + 1)) as T;
        } catch {
          return null;
        }
      }
      return null;
    }
  }
}
