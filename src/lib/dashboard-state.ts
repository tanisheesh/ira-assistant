import type { loadDashboardSnapshot } from "./store/snapshot";
import type { AntiBanMetrics } from "./types";

type DashboardSnapshot = Awaited<ReturnType<typeof loadDashboardSnapshot>>;

/**
 * `GET /api/dashboard` payload: the store snapshot (derived from `loadDashboardSnapshot`, so it
 * cannot drift) plus the route's config, anti-ban and paid-AI fields. All dates are ISO strings.
 */
export interface DashboardState extends DashboardSnapshot {
  ownerEmail?: string;
  config: {
    assistantName: string;
    ownerName: string;
    timezone: string;
    groqConfigured: boolean;
    groqModel: string;
    groqFastModel: string;
    githubConfigured?: boolean;
    redisConfigured: boolean;
    qstashConfigured: boolean;
  };
  antiBan: AntiBanMetrics;
  paidAiUsage: {
    used: number;
    limit: number;
  };
}

export type NavSection = "overview" | "ira" | "chats" | "reminders" | "memory" | "setup";
