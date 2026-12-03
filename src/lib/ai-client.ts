import {
  getDailyPaidCallLimit,
  getPaidAiUsageToday,
  reservePaidCallSlot,
  resetPaidCallCounterForTest,
} from "./ai/budget";
import { getAiRequestTimeoutMs } from "./ai/deadline";
import { clampOutputTokens } from "./ai/tokens";
import { analyzeImageWithVision, transcribeAudioWithGroqWhisper } from "./ai/multimodal";
import { logger } from "./logger";

export {
  analyzeImageWithVision,
  getDailyPaidCallLimit,
  getPaidAiUsageToday,
  reservePaidCallSlot,
  resetPaidCallCounterForTest,
  transcribeAudioWithGroqWhisper,
};

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AICallOptions {
  messages: ChatMessage[];
  mode?: "primary" | "fast" | "chat";
  temperature?: number;
  maxTokens?: number;
}

const PROVIDER_COOLDOWN_MS = 15 * 60_000;
let geminiCooldownUntil = 0;
let openRouterCooldownUntil = 0;

export function isOpenRouterConfigured(): boolean {
  const key = process.env.OPENROUTER_API_KEY;
  return Boolean(key && key.trim().length > 10 && !key.includes("your_"));
}

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key.trim().length > 10 && !key.includes("your_"));
}

export function isGroqConfigured(): boolean {
  const key = process.env.GROQ_API_KEY || process.env.AI_API_KEY;
  return Boolean(key && !key.includes("your_groq_api_key"));
}

export function isAIConfigured(): boolean {
  return isOpenRouterConfigured() || isGeminiConfigured() || isGroqConfigured();
}

export function getPrimaryModelName(): string {
  if (isOpenRouterConfigured() && Date.now() >= openRouterCooldownUntil) {
    return process.env.OPENROUTER_CHAT_MODEL || "anthropic/claude-haiku-4.5";
  }
  if (isGeminiConfigured() && Date.now() >= geminiCooldownUntil) {
    return process.env.GEMINI_MODEL || "gemini-3.8-flash";
  }
  return process.env.GROQ_CHAT_MODEL || "openai/gpt-oss-120b";
}

export function getFastModelName(): string {
  return process.env.GROQ_FAST_MODEL || "openai/gpt-oss-20b";
}

function getOpenRouterModelChain(): string[] {
  const configured = process.env.OPENROUTER_CHAT_MODEL || "anthropic/claude-haiku-4.5";
  return Array.from(
    new Set([configured, "anthropic/claude-haiku-4.5", "anthropic/claude-haiku-5.5"])
  );
}

function getGeminiModelChain(): string[] {
  const configured = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  return Array.from(
    new Set([configured, "gemini-3.8-flash", "gemini-2.5-flash", "gemini-flash-latest"])
  );
}

function getGroqModelChain(mode: "primary" | "fast" | "chat"): string[] {
  const primary = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
  const fast = getFastModelName();
  const chat = process.env.GROQ_CHAT_MODEL || "openai/gpt-oss-120b";

  if (mode === "fast") {
    return Array.from(new Set([fast, "openai/gpt-oss-20b", primary]));
  }
  if (mode === "chat") {
    return Array.from(
      new Set([chat, "openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"])
    );
  }
  return Array.from(
    new Set([primary, "openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"])
  );
}

function stripThinkBlocks(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

function parseJsonResilient<T>(raw: string): T | null {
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

async function callOpenRouterRaw(
  options: AICallOptions
): Promise<{ text: string; modelUsed: string } | null> {
  if (!isOpenRouterConfigured() || Date.now() < openRouterCooldownUntil) return null;
  const apiKey = process.env.OPENROUTER_API_KEY!.trim();
  for (const model of getOpenRouterModelChain()) {
    if (getAiRequestTimeoutMs(14_000) === null) break;
    // Every model attempt is a separately billed request, so each one reserves its own slot.
    if (!(await reservePaidCallSlot())) return null;
    // Re-read after the reservation, so its round-trip is not added on top of the deadline.
    const timeoutMs = getAiRequestTimeoutMs(14_000);
    if (timeoutMs === null) break;
    try {
      const isReasoningHaiku = model.includes("5.5");
      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "https://ira.tanisheesh.in",
          "X-Title": "Ira Personal Assistant",
        },
        body: JSON.stringify({
          model,
          temperature: options.temperature ?? 0.8,
          max_tokens: isReasoningHaiku
            ? clampOutputTokens(options.maxTokens, { fallback: 450, min: 450, max: 1200 })
            : clampOutputTokens(options.maxTokens, { fallback: 350, min: 64, max: 600 }),
          messages: options.messages,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (res.status === 402 || res.status === 403) {
        openRouterCooldownUntil = Date.now() + PROVIDER_COOLDOWN_MS;
        logger.warn("IraAI", "OpenRouter credit limit hit; pausing 15m", { status: res.status });
        return null;
      }
      if (!res.ok) {
        logger.warn("IraAI", "OpenRouter non-OK response", { status: res.status, model });
        continue;
      }

      const payload = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const cleaned = payload.choices?.[0]?.message?.content
        ? stripThinkBlocks(payload.choices[0].message.content)
        : "";
      if (cleaned) return { text: cleaned, modelUsed: model };
    } catch (err) {
      logger.warn("IraAI", "OpenRouter call error", { model, err: String(err) });
    }
  }
  return null;
}

async function callGeminiRaw(
  options: AICallOptions,
  jsonMode: boolean
): Promise<{ text: string; modelUsed: string } | null> {
  if (!isGeminiConfigured() || Date.now() < geminiCooldownUntil) return null;
  const apiKey = process.env.GEMINI_API_KEY!.trim();
  const systemText = options.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const contents = options.messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

  for (const model of getGeminiModelChain()) {
    if (getAiRequestTimeoutMs(14_000) === null) break;
    if (!(await reservePaidCallSlot())) return null;
    // Re-read after the reservation, so its round-trip is not added on top of the deadline.
    const timeoutMs = getAiRequestTimeoutMs(14_000);
    if (timeoutMs === null) break;
    try {
      const body: Record<string, unknown> = {
        contents,
        generationConfig: {
          temperature: options.temperature ?? (jsonMode ? 0.2 : 0.8),
          maxOutputTokens: clampOutputTokens(options.maxTokens, {
            fallback: 600,
            min: 64,
            max: 2000,
          }),
          ...(jsonMode ? { responseMimeType: "application/json" } : {}),
        },
      };
      if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-goog-api-key": apiKey },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        }
      );

      if (res.status === 402 || res.status === 403) {
        geminiCooldownUntil = Date.now() + PROVIDER_COOLDOWN_MS;
        logger.warn("IraAI", "Gemini credits depleted; pausing 15m", { status: res.status });
        return null;
      }
      if (!res.ok) continue;

      const payload = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = payload.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || "")
        .join("")
        .trim();
      if (text) return { text, modelUsed: model };
    } catch (err) {
      logger.warn("IraAI", "Gemini call error", { model, err: String(err) });
    }
  }
  return null;
}

async function callGroqRaw(
  options: AICallOptions,
  jsonMode: boolean
): Promise<{ text: string; modelUsed: string } | null> {
  const apiKey = process.env.GROQ_API_KEY || process.env.AI_API_KEY;
  if (!apiKey || apiKey.includes("your_groq_api_key")) return null;

  const baseUrl = (process.env.AI_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, "");
  for (const model of getGroqModelChain(options.mode || "primary")) {
    const timeoutMs = getAiRequestTimeoutMs(14_000);
    if (timeoutMs === null) break;
    try {
      const isReasoningGptOss = model.includes("gpt-oss");
      const isQwen = model.includes("qwen");
      const isChatMode = options.mode === "chat" && !jsonMode;

      const bodyPayload: Record<string, unknown> = {
        model,
        temperature: options.temperature ?? (jsonMode ? 0.15 : 0.82),
        messages: options.messages,
      };
      if (jsonMode) {
        bodyPayload.response_format = { type: "json_object" };
      } else if (isChatMode) {
        bodyPayload.presence_penalty = 0.55;
        bodyPayload.frequency_penalty = 0.45;
      }

      if (isReasoningGptOss) {
        bodyPayload.reasoning_effort = isChatMode ? "medium" : "low";
        bodyPayload.max_completion_tokens = clampOutputTokens(options.maxTokens, {
          fallback: 1200,
          min: 1200,
          max: 4000,
        });
      } else if (isQwen) {
        bodyPayload.max_completion_tokens = clampOutputTokens(options.maxTokens, {
          fallback: 900,
          min: 900,
          max: 3000,
        });
      } else {
        bodyPayload.max_tokens = clampOutputTokens(options.maxTokens, {
          fallback: 700,
          min: 64,
          max: 2000,
        });
      }

      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) continue;

      const payload = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const cleaned = payload.choices?.[0]?.message?.content
        ? stripThinkBlocks(payload.choices[0].message.content)
        : "";
      if (cleaned) return { text: cleaned, modelUsed: model };
    } catch (err) {
      logger.warn("IraAI", "Groq call error", { model, err: String(err) });
    }
  }
  return null;
}

/**
 * Structured JSON call (Stage-1 Router, Memory, Dossiers, Voice DNA).
 * Strictly runs on FREE Groq first (`gpt-oss-20b` -> `gpt-oss-120b`), saving paid budget for replies!
 */
export async function callAIJson<T>(
  options: AICallOptions
): Promise<{ data: T; modelUsed: string } | null> {
  const groq = await callGroqRaw({ ...options, mode: options.mode || "fast" }, true);
  if (groq) {
    const parsed = parseJsonResilient<T>(groq.text);
    if (parsed) return { data: parsed, modelUsed: groq.modelUsed };
  }

  const gem = await callGeminiRaw(options, true);
  if (gem) {
    const parsed = parseJsonResilient<T>(gem.text);
    if (parsed) return { data: parsed, modelUsed: gem.modelUsed };
  }
  return null;
}

/**
 * Unchained Free-Form Natural Text Call (Stage-2 Witty Conversational Writer).
 * Priority: OpenRouter (`anthropic/claude-haiku-4.5`, hard-capped daily) -> Gemini -> Free Groq.
 */
export async function callAIText(
  options: AICallOptions
): Promise<{ text: string; modelUsed: string } | null> {
  const or = await callOpenRouterRaw({ ...options, mode: "chat" });
  if (or?.text) return or;

  const gem = await callGeminiRaw({ ...options, mode: "chat" }, false);
  if (gem?.text) return gem;

  const groq = await callGroqRaw({ ...options, mode: "chat" }, false);
  if (groq?.text) return groq;

  return null;
}
