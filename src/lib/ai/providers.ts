/** LLM provider configuration: which keys are usable, model fallback chains and cooldowns. */

/** How long a provider is skipped after a quota/auth failure. */
export const PROVIDER_COOLDOWN_MS = 15 * 60_000;

/** Text-model cooldowns (epoch ms); set by the callers in `ai-client.ts` after a 402/429/401. */
export const providerCooldown = { openRouterUntil: 0, geminiUntil: 0 };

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
  if (isOpenRouterConfigured() && Date.now() >= providerCooldown.openRouterUntil) {
    return process.env.OPENROUTER_CHAT_MODEL || "anthropic/claude-haiku-4.5";
  }
  if (isGeminiConfigured() && Date.now() >= providerCooldown.geminiUntil) {
    return process.env.GEMINI_MODEL || "gemini-3.8-flash";
  }
  return process.env.GROQ_CHAT_MODEL || "openai/gpt-oss-120b";
}

export function getFastModelName(): string {
  return process.env.GROQ_FAST_MODEL || "openai/gpt-oss-20b";
}

export function getOpenRouterModelChain(): string[] {
  const configured = process.env.OPENROUTER_CHAT_MODEL || "anthropic/claude-haiku-4.5";
  return Array.from(
    new Set([configured, "anthropic/claude-haiku-4.5", "anthropic/claude-haiku-5.5"])
  );
}

export function getGeminiModelChain(): string[] {
  const configured = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  return Array.from(
    new Set([configured, "gemini-3.8-flash", "gemini-2.5-flash", "gemini-flash-latest"])
  );
}

export function getGroqModelChain(mode: "primary" | "fast" | "chat"): string[] {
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
