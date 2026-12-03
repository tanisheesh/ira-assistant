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
  QSTASH_CURRENT_SIGNING_KEY: z.string().trim().optional(),
  QSTASH_NEXT_SIGNING_KEY: z.string().trim().optional(),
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
  WA_AUTH_ENC_KEY: z
    .string()
    .trim()
    .refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 bytes, base64-encoded")
    .optional(),
  PORT: z.coerce.number().int().positive().default(4000),
});

export type ServerEnv = z.infer<typeof envSchema>;

export function getServerEnv(): ServerEnv {
  return envSchema.parse(process.env);
}

export type EnvTarget = "web" | "worker";

export interface EnvCheck {
  ok: boolean;
  missing: string[];
  invalid: string[];
}

const has = (name: string) => Boolean(process.env[name]?.trim());

/**
 * Production env contract. `web` (Vercel) signs owner sessions and verifies QStash callbacks;
 * `worker` (Render) only needs the bridge, Redis and an AI provider.
 */
export function validateProductionEnv(target: EnvTarget = "worker"): EnvCheck {
  const missing: string[] = [];
  if (!has("BRIDGE_SECRET")) missing.push("BRIDGE_SECRET");
  if (!has("UPSTASH_REDIS_REST_URL") || !has("UPSTASH_REDIS_REST_TOKEN")) {
    missing.push("UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN");
  }
  if (!has("OPENROUTER_API_KEY") && !has("GROQ_API_KEY") && !has("GEMINI_API_KEY")) {
    missing.push("OPENROUTER_API_KEY or GROQ_API_KEY or GEMINI_API_KEY");
  }
  if (target === "worker" && !has("WA_AUTH_ENC_KEY")) {
    missing.push("WA_AUTH_ENC_KEY (WhatsApp auth state is stored unencrypted)");
  }
  if (target === "web") {
    if (!has("AUTH_SECRET")) missing.push("AUTH_SECRET");
    if (has("QSTASH_TOKEN") && !has("QSTASH_CURRENT_SIGNING_KEY")) {
      missing.push("QSTASH_CURRENT_SIGNING_KEY (required when QSTASH_TOKEN is set)");
    }
  }

  const parsed = envSchema.safeParse(process.env);
  const invalid = parsed.success
    ? []
    : parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);

  return { ok: missing.length === 0 && invalid.length === 0, missing, invalid };
}
