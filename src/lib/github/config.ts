import { logger } from "../logger";
import { normalizeJid } from "../mentions";

const DEFAULT_GITHUB_ORG = "introbotai";
const DEFAULT_GITHUB_USER = "tanisheesh";

export function getTechTeamChatId(): string {
  return process.env.TECH_TEAM_CHAT_ID?.trim() || "";
}

export function getGitHubOrg(): string {
  return process.env.GITHUB_ORG?.trim() || DEFAULT_GITHUB_ORG;
}

export function getGitHubUsername(): string {
  return process.env.GITHUB_USERNAME?.trim() || DEFAULT_GITHUB_USER;
}

/**
 * Strict privacy scope: org GitHub data is only ever read or posted inside the Tech Team
 * chat or the owner's own Self-Chat / web console — never in other DMs or groups.
 */
export function isGitHubAllowedInChat(chatId: string, isSelfChat: boolean): boolean {
  if (isSelfChat) return true;
  const techId = getTechTeamChatId();
  if (!techId) return false;
  return normalizeJid(chatId) === normalizeJid(techId);
}

/** Refusal shown outside allowed chats — deliberately does NOT name the private team group. */
export const GITHUB_SCOPE_REFUSAL =
  "GitHub details main sirf team chat aur tumhare Self-Chat mein share karti hu. 🔒";

let reviewerMapCache: {
  raw: string;
  map: Record<string, { jid: string; displayName: string }>;
} | null = null;

/** `GITHUB_REVIEWER_MAP_JSON`: github login (lowercase) → WhatsApp JID + display name. */
export function getGitHubReviewerMap(): Record<string, { jid: string; displayName: string }> {
  const raw = process.env.GITHUB_REVIEWER_MAP_JSON?.trim() || "";
  if (!raw) return {};
  if (reviewerMapCache?.raw === raw) return reviewerMapCache.map;
  const clean: Record<string, { jid: string; displayName: string }> = {};
  try {
    const parsed = JSON.parse(raw) as Record<string, { jid?: string; displayName?: string }>;
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.jid === "string" && typeof v.displayName === "string") {
        clean[k.toLowerCase()] = { jid: v.jid, displayName: v.displayName };
      }
    }
  } catch (err) {
    logger.warn("GitHubConfig", "GITHUB_REVIEWER_MAP_JSON is not valid JSON; ignoring it", {
      err: String(err).slice(0, 80),
    });
  }
  reviewerMapCache = { raw, map: clean };
  return clean;
}

export function isBotReviewer(user?: { login?: string; type?: string }): boolean {
  const login = (user?.login || "").toLowerCase();
  if (!login) return true;
  if (user?.type === "Bot" || login.endsWith("[bot]") || login.endsWith("-bot")) return true;
  return /^(coderabbitai|dependabot|renovate|github-actions|vercel|sonarcloud|introbot0101)$/i.test(
    login
  );
}

export function resolveFriendlyLoginName(
  login: string,
  participantNames: Record<string, string> = {}
): string {
  const mapped = getGitHubReviewerMap()[login.toLowerCase()];
  if (mapped) return participantNames[mapped.jid] || mapped.displayName;
  return login;
}

/** `api.github.com/repos/owner/name` → `owner/name`. */
export function repoFullFromApiUrl(repositoryUrl: string): string {
  return repositoryUrl.replace(/^https:\/\/api\.github\.com\/repos\//, "");
}

export function repoShortName(repoFull: string): string {
  return repoFull.split("/").slice(-1)[0] || repoFull;
}
