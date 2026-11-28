import { logger } from "./logger";
import { isRedisConfigured, redisCommand } from "./store";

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

// 15-minute cooldown after 402/403 billing exhaustion so we don't hammer dead keys every 60s
const PROVIDER_COOLDOWN_MS = 15 * 60_000;
let geminiCooldownUntil = 0;
let openRouterCooldownUntil = 0;

// In-memory daily paid call counter fallback when Redis is unconfigured (tests / local dev)
const memoryPaidCounts = new Map<string, number>();

function getTodayDateKey(): string {
  const tz = process.env.TIMEZONE || "Asia/Kolkata";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function getDailyPaidCallLimit(): number {
  const raw = process.env.AI_DAILY_PAID_LIMIT;
  if (raw === undefined || raw === "") return 45;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 45;
}

export async function getPaidAiUsageToday(): Promise<{ used: number; limit: number }> {
  const limit = getDailyPaidCallLimit();
  const dateKey = getTodayDateKey();
  const redisKey = `ira:ai:paid:count:${dateKey}`;

  if (isRedisConfigured()) {
    const raw = await redisCommand<string | number>(["GET", redisKey]);
    const used = raw !== null ? Number(raw) || 0 : 0;
    return { used, limit };
  }

  return { used: memoryPaidCounts.get(dateKey) || 0, limit };
}

/**
 * Atomically checks and reserves 1 daily paid LLM call slot.
 * Once `AI_DAILY_PAID_LIMIT` is reached, returns `false` so Ira seamlessly
 * falls back to free Groq with zero surprise bills.
 */
export async function reservePaidCallSlot(): Promise<boolean> {
  const limit = getDailyPaidCallLimit();
  if (limit <= 0) return false;

  const dateKey = getTodayDateKey();
  const redisKey = `ira:ai:paid:count:${dateKey}`;

  if (isRedisConfigured()) {
    const count = await redisCommand<number>(["INCR", redisKey]);
    if (typeof count === "number") {
      if (count === 1) {
        await redisCommand(["EXPIRE", redisKey, 36 * 3600]);
      }
      if (count > limit) {
        logger.warn("IraAI", "Daily paid AI call cap reached; falling back to free Groq", {
          count,
          limit,
        });
        return false;
      }
      return true;
    }
  }

  const next = (memoryPaidCounts.get(dateKey) || 0) + 1;
  memoryPaidCounts.set(dateKey, next);
  return next <= limit;
}

export function resetPaidCallCounterForTest() {
  memoryPaidCounts.clear();
}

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

/**
 * OpenRouter Chat Client (Primary Stage-2 Conversational Writer: Claude Haiku 4.5).
 * Strictly gated by `reservePaidCallSlot()` so daily spend stays hard-capped.
 */
async function callOpenRouterRaw(
  options: AICallOptions
): Promise<{ text: string; modelUsed: string } | null> {
  if (!isOpenRouterConfigured() || Date.now() < openRouterCooldownUntil) {
    return null;
  }

  const budgetAllowed = await reservePaidCallSlot();
  if (!budgetAllowed) return null;

  const apiKey = process.env.OPENROUTER_API_KEY!.trim();
  const models = getOpenRouterModelChain();

  for (const model of models) {
    try {
      const isReasoningHaiku = model.includes("5.5");
      const bodyPayload: Record<string, unknown> = {
        model,
        temperature: options.temperature ?? 0.8,
        max_tokens: isReasoningHaiku
          ? Math.max(options.maxTokens ?? 450, 450)
          : Math.min(options.maxTokens ?? 350, 600),
        messages: options.messages,
      };

      const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "https://ira.tanisheesh.in",
          "X-Title": "Ira Personal Assistant",
        },
        body: JSON.stringify(bodyPayload),
        signal: AbortSignal.timeout(14_000),
      });

      if (res.status === 402 || res.status === 403) {
        openRouterCooldownUntil = Date.now() + PROVIDER_COOLDOWN_MS;
        logger.warn("IraAI", "OpenRouter billing/credit limit hit; pausing 15m", {
          status: res.status,
          model,
        });
        return null;
      }

      if (!res.ok) {
        logger.warn("IraAI", "OpenRouter non-OK response", { status: res.status, model });
        continue;
      }

      const payload = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawContent = payload.choices?.[0]?.message?.content;
      const cleaned = rawContent ? stripThinkBlocks(rawContent) : "";
      if (cleaned) {
        return { text: cleaned, modelUsed: model };
      }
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
  if (!isGeminiConfigured() || Date.now() < geminiCooldownUntil) {
    return null;
  }

  const budgetAllowed = await reservePaidCallSlot();
  if (!budgetAllowed) return null;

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

  const models = getGeminiModelChain();

  for (const model of models) {
    try {
      const body: Record<string, unknown> = {
        contents,
        generationConfig: {
          temperature: options.temperature ?? (jsonMode ? 0.2 : 0.8),
          maxOutputTokens: options.maxTokens ?? 600,
          ...(jsonMode ? { responseMimeType: "application/json" } : {}),
        },
      };
      if (systemText) {
        body.systemInstruction = { parts: [{ text: systemText }] };
      }

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-goog-api-key": apiKey,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(14_000),
        }
      );

      if (res.status === 402 || res.status === 403) {
        geminiCooldownUntil = Date.now() + PROVIDER_COOLDOWN_MS;
        logger.warn("IraAI", "Gemini billing/credits depleted; pausing 15m", {
          status: res.status,
          model,
        });
        return null;
      }

      if (!res.ok) {
        logger.warn("IraAI", "Gemini non-OK response", { status: res.status, model });
        continue;
      }

      const payload = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const text = payload.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || "")
        .join("")
        .trim();

      if (text) {
        return { text, modelUsed: model };
      }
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
  if (!apiKey || apiKey.includes("your_groq_api_key")) {
    return null;
  }

  const baseUrl = (process.env.AI_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, "");
  const models = getGroqModelChain(options.mode || "primary");

  for (const model of models) {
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
        bodyPayload.max_completion_tokens = Math.max(options.maxTokens ?? 1200, 1200);
      } else if (isQwen) {
        bodyPayload.max_completion_tokens = Math.max(options.maxTokens ?? 900, 900);
      } else {
        bodyPayload.max_tokens = options.maxTokens ?? 700;
      }

      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(bodyPayload),
        signal: AbortSignal.timeout(14_000),
      });

      if (!res.ok) {
        logger.warn("IraAI", "Groq non-OK response", { status: res.status, model });
        continue;
      }

      const payload = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawContent = payload.choices?.[0]?.message?.content;
      if (!rawContent) continue;

      const cleaned = stripThinkBlocks(rawContent);
      if (cleaned) {
        return { text: cleaned, modelUsed: model };
      }
    } catch (err) {
      logger.warn("IraAI", "Groq call error", { model, err: String(err) });
    }
  }

  return null;
}

/**
 * Structured JSON call (Stage-1 Action Router, Reminders, Background Memory, Dossiers, Voice DNA).
 * STRICT SPLIT-BRAIN COST OPTIMIZATION: Runs 100% on FREE Groq (`gpt-oss-20b` -> `gpt-oss-120b`),
 * preserving paid Claude Haiku budget exclusively for human-facing replies!
 */
export async function callAIJson<T>(
  options: AICallOptions
): Promise<{ data: T; modelUsed: string } | null> {
  const groq = await callGroqRaw({ ...options, mode: options.mode || "fast" }, true);
  if (groq) {
    const parsed = parseJsonResilient<T>(groq.text);
    if (parsed) return { data: parsed, modelUsed: groq.modelUsed };
  }

  // Only fall back to paid Gemini if Groq is completely unavailable
  const gem = await callGeminiRaw(options, true);
  if (gem) {
    const parsed = parseJsonResilient<T>(gem.text);
    if (parsed) return { data: parsed, modelUsed: gem.modelUsed };
  }

  return null;
}

/**
 * Unchained Free-Form Natural Text Call (Stage-2 Witty Conversational Writer).
 * Priority: OpenRouter (`anthropic/claude-haiku-4.5`, hard-capped daily) -> Gemini -> Free Groq (`gpt-oss-120b`).
 */
export async function callAIText(
  options: AICallOptions
): Promise<{ text: string; modelUsed: string } | null> {
  const or = await callOpenRouterRaw({ ...options, mode: "chat" });
  if (or?.text) {
    return or;
  }

  const gem = await callGeminiRaw({ ...options, mode: "chat" }, false);
  if (gem?.text) {
    return gem;
  }

  const groq = await callGroqRaw({ ...options, mode: "chat" }, false);
  if (groq?.text) {
    return groq;
  }

  return null;
}

/**
 * FREE Voice Note Transcription via Groq `whisper-large-v3-turbo` (~300ms).
 */
export async function transcribeAudioWithGroqWhisper(
  audioBuffer: Buffer,
  mimeType = "audio/ogg"
): Promise<string | null> {
  const apiKey = process.env.GROQ_API_KEY || process.env.AI_API_KEY;
  if (!apiKey || apiKey.includes("your_groq_api_key")) return null;

  const baseUrl = (process.env.AI_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, "");

  try {
    const ext =
      mimeType.includes("mp4") || mimeType.includes("m4a")
        ? "m4a"
        : mimeType.includes("mpeg") || mimeType.includes("mp3")
          ? "mp3"
          : mimeType.includes("wav")
            ? "wav"
            : "ogg";

    const form = new FormData();
    const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType });
    form.append("file", blob, `voice.${ext}`);
    form.append("model", "whisper-large-v3-turbo");
    form.append("response_format", "json");
    form.append("temperature", "0");

    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(20_000),
    });

    if (!res.ok) {
      logger.warn("IraWhisper", "Groq Whisper transcription failed", { status: res.status });
      return null;
    }

    const data = (await res.json()) as { text?: string };
    return data.text?.trim() || null;
  } catch (err) {
    logger.warn("IraWhisper", "Groq Whisper error", { err: String(err) });
    return null;
  }
}

/**
 * Multimodal Vision Analysis for WhatsApp Images & Screenshots.
 * Priority: OpenRouter (`anthropic/claude-haiku-4.5` vision) -> Gemini Vision -> Groq Vision.
 */
export async function analyzeImageWithVision(params: {
  imageBase64: string;
  mimeType: string;
  systemPrompt: string;
  userPrompt: string;
}): Promise<{ text: string; modelUsed: string } | null> {
  // 1. OpenRouter Claude Haiku Vision (under daily paid cap)
  if (isOpenRouterConfigured() && Date.now() >= openRouterCooldownUntil) {
    const allowed = await reservePaidCallSlot();
    if (allowed) {
      const apiKey = process.env.OPENROUTER_API_KEY!.trim();
      const model = process.env.OPENROUTER_CHAT_MODEL || "anthropic/claude-haiku-4.5";
      try {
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
            temperature: 0.4,
            max_tokens: 500,
            messages: [
              { role: "system", content: params.systemPrompt },
              {
                role: "user",
                content: [
                  { type: "text", text: params.userPrompt },
                  {
                    type: "image_url",
                    image_url: {
                      url: `data:${params.mimeType};base64,${params.imageBase64}`,
                    },
                  },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(20_000),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const text = data.choices?.[0]?.message?.content?.trim();
          if (text) return { text, modelUsed: model };
        }
      } catch (err) {
        logger.warn("IraVision", "OpenRouter vision failed", { err: String(err) });
      }
    }
  }

  // 2. Gemini Vision
  if (isGeminiConfigured() && Date.now() >= geminiCooldownUntil) {
    const allowed = await reservePaidCallSlot();
    if (allowed) {
      const apiKey = process.env.GEMINI_API_KEY!.trim();
      for (const model of getGeminiModelChain()) {
        try {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-goog-api-key": apiKey,
              },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: params.systemPrompt }] },
                contents: [
                  {
                    role: "user",
                    parts: [
                      { text: params.userPrompt },
                      {
                        inlineData: {
                          mimeType: params.mimeType,
                          data: params.imageBase64,
                        },
                      },
                    ],
                  },
                ],
                generationConfig: { temperature: 0.4, maxOutputTokens: 500 },
              }),
              signal: AbortSignal.timeout(18_000),
            }
          );
          if (res.status === 402 || res.status === 403) {
            geminiCooldownUntil = Date.now() + PROVIDER_COOLDOWN_MS;
            break;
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
          logger.warn("IraVision", "Gemini vision failed", { model, err: String(err) });
        }
      }
    }
  }

  // 3. Free Groq Vision fallback
  const groqKey = process.env.GROQ_API_KEY || process.env.AI_API_KEY;
  if (groqKey && !groqKey.includes("your_groq_api_key")) {
    const baseUrl = (process.env.AI_BASE_URL || "https://api.groq.com/openai/v1").replace(
      /\/$/,
      ""
    );
    for (const vModel of [
      "meta-llama/llama-4-scout-17b-16e-instruct",
      "meta-llama/llama-4-maverick-17b-128e-instruct",
    ]) {
      try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${groqKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: vModel,
            temperature: 0.4,
            max_tokens: 500,
            messages: [
              { role: "system", content: params.systemPrompt },
              {
                role: "user",
                content: [
                  { type: "text", text: params.userPrompt },
                  {
                    type: "image_url",
                    image_url: {
                      url: `data:${params.mimeType};base64,${params.imageBase64}`,
                    },
                  },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(18_000),
        });
        if (!res.ok) continue;
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) return { text, modelUsed: vModel };
      } catch (err) {
        logger.warn("IraVision", "Groq vision failed", { vModel, err: String(err) });
      }
    }
  }

  return null;
}
