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

// If Gemini returns 402 (prepaid credits depleted), skip Gemini for 60s so replies stay instant,
// then automatically retry so topping up credits on ai.studio/projects activates Gemini with zero redeploy!
let geminiCooldownUntil = 0;

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key.trim().length > 10 && !key.includes("your_"));
}

export function isGroqConfigured(): boolean {
  const key = process.env.GROQ_API_KEY || process.env.AI_API_KEY;
  return Boolean(key && key !== "gsk_your_groq_api_key_here");
}

export function isAIConfigured(): boolean {
  return isGeminiConfigured() || isGroqConfigured();
}

export function getPrimaryModelName(): string {
  if (isGeminiConfigured() && Date.now() >= geminiCooldownUntil) {
    return process.env.GEMINI_MODEL || "gemini-3.8-flash";
  }
  return process.env.GROQ_CHAT_MODEL || "openai/gpt-oss-120b";
}

export function getFastModelName(): string {
  return process.env.GROQ_FAST_MODEL || "openai/gpt-oss-20b";
}

function getGeminiModelChain(): string[] {
  const configured = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  return Array.from(
    new Set([
      configured,
      "gemini-3.8-flash",
      "gemini-2.5-flash",
      "gemini-flash-latest",
    ])
  );
}

function getGroqModelChain(mode: "primary" | "fast" | "chat"): string[] {
  const primary = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
  const fast = getFastModelName();
  const chat = process.env.GROQ_CHAT_MODEL || "openai/gpt-oss-120b";

  if (mode === "fast") {
    return Array.from(
      new Set([fast, "openai/gpt-oss-20b", primary])
    );
  }

  if (mode === "chat") {
    // openai/gpt-oss-120b with reasoning_effort="medium" produces vastly cleaner Hinglish & logic than qwen3.8-27b
    return Array.from(
      new Set([
        chat,
        "openai/gpt-oss-120b",
        "openai/gpt-oss-20b",
        "qwen/qwen3.8-27b",
      ])
    );
  }

  return Array.from(
    new Set([
      primary,
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
      "qwen/qwen3.8-27b",
    ])
  );
}

/**
 * Strips optional `<think>...</think>` reasoning blocks emitted by thinking models (e.g. Qwen 3.8)
 */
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
 * Calls Google Gemini REST API (`X-goog-api-key`) for ultra-sharp Hinglish/English intelligence.
 */
async function callGeminiRaw(
  options: AICallOptions,
  jsonMode: boolean
): Promise<{ text: string; modelUsed: string } | null> {
  if (!isGeminiConfigured() || Date.now() < geminiCooldownUntil) {
    return null;
  }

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
          temperature: options.temperature ?? (jsonMode ? 0.2 : 0.72),
          maxOutputTokens: options.maxTokens ?? 1024,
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
        // Billing/credits depleted — pause Gemini checks for 60s so Groq fallback fires in 0ms
        geminiCooldownUntil = Date.now() + 60_000;
        const errText = await res.text();
        console.warn(
          `[IraAI] Gemini ${model} HTTP ${res.status} (falling back to Groq for 60s):`,
          errText.slice(0, 180)
        );
        return null;
      }

      if (!res.ok) {
        const errText = await res.text();
        console.warn(
          `[IraAI] Gemini ${model} HTTP ${res.status}:`,
          errText.slice(0, 200)
        );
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
      console.warn(`[IraAI] Gemini ${model} request error:`, err);
    }
  }

  return null;
}

/**
 * Calls Groq (or any OpenAI-compatible AI_BASE_URL) with multi-model fallback.
 */
async function callGroqRaw(
  options: AICallOptions,
  jsonMode: boolean
): Promise<{ text: string; modelUsed: string } | null> {
  const apiKey = process.env.GROQ_API_KEY || process.env.AI_API_KEY;
  if (!apiKey || apiKey === "gsk_your_groq_api_key_here") {
    return null;
  }

  const baseUrl = (
    process.env.AI_BASE_URL || "https://api.groq.com/openai/v1"
  ).replace(/\/$/, "");
  const models = getGroqModelChain(options.mode || "primary");

  for (const model of models) {
    try {
      const isReasoningGptOss = model.includes("gpt-oss");
      const isQwen = model.includes("qwen");
      const bodyPayload: Record<string, unknown> = {
        model,
        temperature: options.temperature ?? (jsonMode ? 0.2 : 0.72),
        messages: options.messages,
      };

      if (jsonMode) {
        bodyPayload.response_format = { type: "json_object" };
      }

      if (isReasoningGptOss) {
        // Use "medium" reasoning for conversational chat so wit, logic & Hinglish flow stay razor-sharp (~450ms)
        bodyPayload.reasoning_effort =
          options.mode === "chat" && !jsonMode ? "medium" : "low";
        bodyPayload.max_completion_tokens = Math.max(
          options.maxTokens ?? 1400,
          1400
        );
      } else if (isQwen) {
        bodyPayload.max_completion_tokens = Math.max(
          options.maxTokens ?? 1200,
          900
        );
      } else {
        bodyPayload.max_tokens = options.maxTokens ?? 1024;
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
        const errText = await res.text();
        console.warn(
          `[IraAI] Groq ${model} HTTP ${res.status}:`,
          errText.slice(0, 220)
        );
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
      console.warn(`[IraAI] Groq ${model} error:`, err);
    }
  }

  return null;
}

/**
 * Structured JSON call (used for Stage-1 Action Routing, Reminders, Tasks, & Background Memory)
 */
export async function callAIJson<T>(
  options: AICallOptions
): Promise<{ data: T; modelUsed: string } | null> {
  // For "fast" background jobs (memory/history/intent gate), prefer ultra-fast Groq 20B (1000 t/s)!
  // For "primary" routing, try Gemini first if active, else Groq.
  if (options.mode !== "fast") {
    const gem = await callGeminiRaw(options, true);
    if (gem) {
      const parsed = parseJsonResilient<T>(gem.text);
      if (parsed) return { data: parsed, modelUsed: gem.modelUsed };
    }
  }

  const groq = await callGroqRaw(options, true);
  if (groq) {
    const parsed = parseJsonResilient<T>(groq.text);
    if (parsed) return { data: parsed, modelUsed: groq.modelUsed };
  }

  return null;
}

/**
 * Unchained Free-Form Natural Text Call (Stage-2 Witty Conversational Writer — NO JSON cage!)
 * Tries Gemini (3.8 Flash / 2.5 Flash) first, seamlessly falls back to Groq (`qwen/qwen3.8-27b` -> `llama-3.3-70b-versatile` -> `gpt-oss-120b`).
 */
export async function callAIText(
  options: AICallOptions
): Promise<{ text: string; modelUsed: string } | null> {
  const gem = await callGeminiRaw({ ...options, mode: "chat" }, false);
  if (gem && gem.text) {
    return gem;
  }

  const groq = await callGroqRaw({ ...options, mode: "chat" }, false);
  if (groq && groq.text) {
    return groq;
  }

  return null;
}

/**
 * 🎙️ FREE Voice Note Transcription via Groq `whisper-large-v3-turbo` (~300ms!)
 * Handles English, Hindi, and Hinglish seamlessly.
 */
export async function transcribeAudioWithGroqWhisper(
  audioBuffer: Buffer,
  mimeType = "audio/ogg"
): Promise<string | null> {
  const apiKey = process.env.GROQ_API_KEY || process.env.AI_API_KEY;
  if (!apiKey || apiKey === "gsk_your_groq_api_key_here") return null;

  const baseUrl = (
    process.env.AI_BASE_URL || "https://api.groq.com/openai/v1"
  ).replace(/\/$/, "");

  try {
    const ext = mimeType.includes("mp4") || mimeType.includes("m4a")
      ? "m4a"
      : mimeType.includes("mpeg") || mimeType.includes("mp3")
        ? "mp3"
        : "ogg";

    const form = new FormData();
    const blob = new Blob([new Uint8Array(audioBuffer)], { type: mimeType });
    form.append("file", blob, `voice.${ext}`);
    form.append("model", "whisper-large-v3-turbo");
    form.append("response_format", "json");
    form.append(
      "prompt",
      "Transcribe accurately in English or Roman Hinglish (Latin script, e.g. Ira, Tanish, bhai, remind)."
    );

    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
      console.warn(`[IraWhisper] HTTP ${res.status}:`, (await res.text()).slice(0, 180));
      return null;
    }

    const data = (await res.json()) as { text?: string };
    return data.text?.trim() || null;
  } catch (err) {
    console.warn("[IraWhisper] Transcription error:", err);
    return null;
  }
}

/**
 * 📸 Multimodal Image / Screenshot Vision Analysis (Gemini Flash Vision -> Groq Vision fallback)
 */
export async function analyzeImageWithVision(params: {
  imageBase64: string;
  mimeType: string;
  systemPrompt: string;
  userPrompt: string;
}): Promise<{ text: string; modelUsed: string } | null> {
  // 1. Try Gemini Vision if configured & active
  if (isGeminiConfigured() && Date.now() >= geminiCooldownUntil) {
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
                        mimeType: params.mimeType || "image/jpeg",
                        data: params.imageBase64,
                      },
                    },
                  ],
                },
              ],
              generationConfig: { temperature: 0.4, maxOutputTokens: 700 },
            }),
            signal: AbortSignal.timeout(16_000),
          }
        );
        if (res.status === 402 || res.status === 403) {
          geminiCooldownUntil = Date.now() + 60_000;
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
      } catch {
        continue;
      }
    }
  }

  // 2. Fallback: Groq OpenAI-compatible vision models (if available)
  const groqKey = process.env.GROQ_API_KEY || process.env.AI_API_KEY;
  if (groqKey && groqKey !== "gsk_your_groq_api_key_here") {
    const baseUrl = (
      process.env.AI_BASE_URL || "https://api.groq.com/openai/v1"
    ).replace(/\/$/, "");
    for (const model of ["qwen/qwen3.8-27b", "meta-llama/llama-4-scout-17b-16e-instruct"]) {
      try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${groqKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            temperature: 0.4,
            max_completion_tokens: 700,
            messages: [
              { role: "system", content: params.systemPrompt },
              {
                role: "user",
                content: [
                  { type: "text", text: params.userPrompt },
                  {
                    type: "image_url",
                    image_url: {
                      url: `data:${params.mimeType || "image/jpeg"};base64,${params.imageBase64}`,
                    },
                  },
                ],
              },
            ],
          }),
          signal: AbortSignal.timeout(16_000),
        });
        if (!res.ok) continue;
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const cleaned = stripThinkBlocks(data.choices?.[0]?.message?.content || "");
        if (cleaned) return { text: cleaned, modelUsed: model };
      } catch {
        continue;
      }
    }
  }

  return null;
}
