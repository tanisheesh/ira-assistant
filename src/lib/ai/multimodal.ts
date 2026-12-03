import { logger } from "../logger";
import { reservePaidCallSlot } from "./budget";
import { getAiRequestTimeoutMs } from "./deadline";

const PROVIDER_COOLDOWN_MS = 15 * 60_000;
let visionGeminiCooldownUntil = 0;

function isOpenRouterAvailable(): boolean {
  const key = process.env.OPENROUTER_API_KEY;
  return Boolean(key && key.trim().length > 10 && !key.includes("your_"));
}

function isGeminiAvailable(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key.trim().length > 10 && !key.includes("your_"));
}

function getGeminiVisionModels(): string[] {
  const configured = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  return Array.from(
    new Set([configured, "gemini-3.8-flash", "gemini-2.5-flash", "gemini-flash-latest"])
  );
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
  if (isOpenRouterAvailable() && getAiRequestTimeoutMs(20_000) !== null) {
    const allowed = await reservePaidCallSlot();
    // Read after the reservation, so its round-trip is not added on top of the deadline.
    const openRouterTimeoutMs = allowed ? getAiRequestTimeoutMs(20_000) : null;
    if (openRouterTimeoutMs !== null) {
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
          signal: AbortSignal.timeout(openRouterTimeoutMs),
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

  if (isGeminiAvailable() && Date.now() >= visionGeminiCooldownUntil) {
    const apiKey = process.env.GEMINI_API_KEY!.trim();
    for (const model of getGeminiVisionModels()) {
      if (getAiRequestTimeoutMs(18_000) === null) break;
      // One paid slot per billed attempt (each fallback model is a separate request).
      if (!(await reservePaidCallSlot())) break;
      // Re-read after the reservation, so its round-trip is not added on top of the deadline.
      const timeoutMs = getAiRequestTimeoutMs(18_000);
      if (timeoutMs === null) break;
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
            signal: AbortSignal.timeout(timeoutMs),
          }
        );
        if (res.status === 402 || res.status === 403) {
          visionGeminiCooldownUntil = Date.now() + PROVIDER_COOLDOWN_MS;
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
      const timeoutMs = getAiRequestTimeoutMs(18_000);
      if (timeoutMs === null) break;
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
          signal: AbortSignal.timeout(timeoutMs),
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
