import { afterEach, beforeEach, vi } from "vitest";
import { resetPrWatcherMemoryForTest } from "@/lib/github";

export const OWNER_JID = "919000000001@s.whatsapp.net";
export const TECH_TEAM_JID = "120363000000000001@g.us";

/** Isolates GitHub PR tests: in-memory store, test Tech Team chat and reviewer map, real fetch restored. */
export function useGitHubPrTestEnv() {
  const prevToken = process.env.GITHUB_TOKEN;
  const prevTechChat = process.env.TECH_TEAM_CHAT_ID;
  const prevReviewerMap = process.env.GITHUB_REVIEWER_MAP_JSON;
  const prevRedis = process.env.UPSTASH_REDIS_REST_URL;
  const prevFetch = global.fetch;

  beforeEach(() => {
    delete process.env.UPSTASH_REDIS_REST_URL;
    process.env.TECH_TEAM_CHAT_ID = TECH_TEAM_JID;
    process.env.GITHUB_REVIEWER_MAP_JSON = JSON.stringify({
      reviewer1: { jid: "100000000000004@lid", displayName: "Arjun Bhaiya" },
      reviewer2: { jid: "100000000000005@lid", displayName: "Sam" },
    });
    resetPrWatcherMemoryForTest();
  });

  afterEach(() => {
    if (prevTechChat === undefined) delete process.env.TECH_TEAM_CHAT_ID;
    else process.env.TECH_TEAM_CHAT_ID = prevTechChat;
    if (prevReviewerMap === undefined) delete process.env.GITHUB_REVIEWER_MAP_JSON;
    else process.env.GITHUB_REVIEWER_MAP_JSON = prevReviewerMap;
    if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevToken;
    if (prevRedis === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = prevRedis;
    global.fetch = prevFetch;
    vi.restoreAllMocks();
  });
}
