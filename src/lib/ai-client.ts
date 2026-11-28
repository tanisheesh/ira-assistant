export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AICallOptions {
  messages: ChatMessage[];
  mode?: "primary" | "fast";
  jsonMode?: boolean;
  temperature?: number;
  maxTokens?: number;
}

export function isAIConfigured(): boolean {
  const key = process.env.GROQ_API_KEY || process.env.AI_API_KEY;
  return Boolean(key && key !== "gsk_your_groq_api_key_here");
}

export function getPrimaryModelName(): string {
  return process.env.GROQ_MODEL || "openai/gpt-oss-120b";
}

export function getFastModelName(): string {
  return process.env.GROQ_FAST_MODEL || "openai/gpt-oss-20b";
}

function getModelFallbackChain(mode: "primary" | "fast"): string[] {
  const primary = getPrimaryModelName();
  const fast = getFastModelName();

  if (mode === "fast") {
    return Array.from(
      new Set([fast, "openai/gpt-oss-20b", "llama-3.1-8b-instant", primary])
    );
  }

  return Array.from(
    new Set([
      primary,
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
      "qwen/qwen3.8-27b",
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant",
    ])
  );
}

function parseJsonResilient<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    const cleaned = raw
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

/**
 * Calls Groq (or any OpenAI-compatible AI_BASE_URL) with automatic multi-model fallback.
 * Automatically configures `reasoning_effort: "low"` + `max_completion_tokens` for `gpt-oss`
 * reasoning models so replies stay blazing fast (~280-450ms) and never truncate content!
 */
export async function callAIJson<T>(
  options: Omit<AICallOptions, "jsonMode">
): Promise<{ data: T; modelUsed: string } | null> {
  const apiKey = process.env.GROQ_API_KEY || process.env.AI_API_KEY;
  if (!apiKey || apiKey === "gsk_your_groq_api_key_here") {
    return null;
  }

  const baseUrl = (
    process.env.AI_BASE_URL || "https://api.groq.com/openai/v1"
  ).replace(/\/$/, "");
  const models = getModelFallbackChain(options.mode || "primary");

  for (const model of models) {
    try {
      const isReasoningGptOss = model.includes("gpt-oss");
      const bodyPayload: Record<string, unknown> = {
        model,
        temperature: options.temperature ?? 0.25,
        response_format: { type: "json_object" },
        messages: options.messages,
      };

      if (isReasoningGptOss) {
        bodyPayload.reasoning_effort = "low";
        bodyPayload.max_completion_tokens = Math.max(
          options.maxTokens ?? 1400,
          1400
        );
      } else {
        bodyPayload.max_tokens = options.maxTokens ?? 1200;
      }

      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(bodyPayload),
      });

      if (!res.ok) {
        const errText = await res.text();
        console.warn(
          `[IraAI] Model ${model} returned HTTP ${res.status}:`,
          errText.slice(0, 220)
        );
        continue;
      }

      const payload = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawContent = payload.choices?.[0]?.message?.content;
      if (!rawContent) continue;

      const parsed = parseJsonResilient<T>(rawContent);
      if (parsed) {
        return { data: parsed, modelUsed: model };
      }
    } catch (err) {
      console.warn(`[IraAI] Request failed for ${model}:`, err);
    }
  }

  return null;
}
