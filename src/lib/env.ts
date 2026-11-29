import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  ASSISTANT_NAME: z.string().trim().min(1).default("Ira"),
  OWNER_NAME: z.string().trim().min(1).default("Tanish"),
  TIMEZONE: z.string().trim().min(1).default("Asia/Kolkata"),
  DEFAULT_TONE: z.enum(["casual", "professional"]).default("casual"),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_MODEL: z.string().trim().default("gemini-3.8-flash"),
  OPENROUTER_API_KEY: z.string().trim().optional(),
  OPENROUTER_CHAT_MODEL: z.string().trim().default("anthropic/claude-haiku-4.5"),
  AI_DAILY_PAID_LIMIT: z.coerce.number().int().nonnegative().default(45),
  GROQ_API_KEY: z.string().trim().optional(),
  AI_BASE_URL: z.string().trim().url().default("https://api.groq.com/openai/v1"),
  GROQ_MODEL: z.string().trim().default("openai/gpt-oss-120b"),
  GROQ_CHAT_MODEL: z.string().trim().default("openai/gpt-oss-120b"),
  GROQ_FAST_MODEL: z.string().trim().default("openai/gpt-oss-20b"),
  AUTH_SECRET: z.string().trim().optional(),
  BRIDGE_SECRET: z.string().trim().optional(),
  DASHBOARD_ALLOWED_EMAILS: z.string().trim().optional(),
  SMTP_USER: z.string().trim().optional(),
  SMTP_PASS: z.string().trim().optional(),
  UPSTASH_REDIS_REST_URL: z.string().trim().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().trim().optional(),
  QSTASH_URL: z.string().trim().default("https://qstash.upstash.io"),
  QSTASH_TOKEN: z.string().trim().optional(),
  GITHUB_TOKEN: z.string().trim().optional(),
  GITHUB_ORG: z.string().trim().default("introbotai"),
  GITHUB_USERNAME: z.string().trim().default("tanisheesh"),
  GITHUB_AUTO_PR_WATCHER: z.string().trim().default("true"),
  TECH_TEAM_CHAT_ID: z.string().trim().default(""),
  GITHUB_REVIEWER_MAP_JSON: z.string().trim().optional(),
  NEXT_PUBLIC_APP_URL: z.string().trim().optional(),
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: z.string().trim().optional(),
  VAPID_PRIVATE_KEY: z.string().trim().optional(),
  VAPID_SUBJECT: z.string().trim().default("mailto:hi@tanisheesh.in"),
  WA_WORKER_URL: z.string().trim().optional(),
  PORT: z.coerce.number().int().positive().default(4000),
});

export type ServerEnv = z.infer<typeof envSchema>;

export function getServerEnv(): ServerEnv {
  return envSchema.parse(process.env);
}

export function validateProductionEnv(): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!process.env.AUTH_SECRET?.trim() && !process.env.BRIDGE_SECRET?.trim()) {
    missing.push("AUTH_SECRET or BRIDGE_SECRET");
  }
  if (!process.env.BRIDGE_SECRET?.trim()) {
    missing.push("BRIDGE_SECRET");
  }
  if (
    !process.env.UPSTASH_REDIS_REST_URL?.trim() ||
    !process.env.UPSTASH_REDIS_REST_TOKEN?.trim()
  ) {
    missing.push("UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN");
  }
  if (
    !process.env.OPENROUTER_API_KEY?.trim() &&
    !process.env.GROQ_API_KEY?.trim() &&
    !process.env.GEMINI_API_KEY?.trim()
  ) {
    missing.push("OPENROUTER_API_KEY or GROQ_API_KEY");
  }
  return { ok: missing.length === 0, missing };
}
