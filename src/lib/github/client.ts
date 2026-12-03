import { getAiRequestTimeoutMs } from "../ai/deadline";

const API_BASE = "https://api.github.com";
const DEFAULT_TIMEOUT_MS = 8000;
const MAX_PAGES = 5;

export type GitHubErrorKind =
  | "not_configured"
  | "unauthorized"
  | "sso_required"
  | "forbidden"
  | "rate_limited"
  | "not_found"
  | "server"
  | "timeout"
  | "network";

/** Typed GitHub failure so replies can say WHY a lookup failed instead of "couldn't find". */
export class GitHubError extends Error {
  constructor(
    readonly kind: GitHubErrorKind,
    message: string,
    readonly status?: number,
    readonly resetAt?: number
  ) {
    super(message);
    this.name = "GitHubError";
  }
}

export function isGitHubConfigured(): boolean {
  return Boolean(process.env.GITHUB_TOKEN?.trim());
}

export function getGitHubHeaders(): Record<string, string> | null {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) return null;
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ira-whatsapp-assistant",
  };
}

function classify(res: Response): GitHubError {
  const reset = Number(res.headers.get("x-ratelimit-reset") || 0) * 1000 || undefined;
  if (res.status === 401)
    return new GitHubError("unauthorized", "GitHub token is invalid or expired", 401);
  if (res.status === 403 && res.headers.get("x-github-sso")) {
    return new GitHubError(
      "sso_required",
      "GitHub token needs SSO authorization for this org",
      403
    );
  }
  if (
    (res.status === 403 || res.status === 429) &&
    res.headers.get("x-ratelimit-remaining") === "0"
  ) {
    return new GitHubError("rate_limited", "GitHub API rate limit reached", res.status, reset);
  }
  if (res.status === 429)
    return new GitHubError("rate_limited", "GitHub API rate limited", 429, reset);
  if (res.status === 403)
    return new GitHubError("forbidden", "GitHub token lacks access to this resource", 403);
  if (res.status === 404)
    return new GitHubError("not_found", "Not found on GitHub (or no access)", 404);
  return new GitHubError("server", `GitHub API returned HTTP ${res.status}`, res.status);
}

async function rawFetch(url: string): Promise<Response> {
  const headers = getGitHubHeaders();
  if (!headers) throw new GitHubError("not_configured", "GITHUB_TOKEN is not configured");
  const timeoutMs = getAiRequestTimeoutMs(DEFAULT_TIMEOUT_MS) ?? 1000;
  try {
    return await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const isTimeout = err instanceof Error && /abort|timeout/i.test(`${err.name} ${err.message}`);
    throw new GitHubError(
      isTimeout ? "timeout" : "network",
      `GitHub request failed: ${String(err)}`
    );
  }
}

function toUrl(path: string): string {
  return path.startsWith("http") ? path : `${API_BASE}${path}`;
}

/** GET a single GitHub API resource; throws `GitHubError` on any non-2xx. */
export async function githubGet<T>(path: string): Promise<T> {
  const res = await rawFetch(toUrl(path));
  if (!res.ok) throw classify(res);
  return (await res.json()) as T;
}

/** Like `githubGet` but returns `null` for 404 (optional resources such as commit statuses). */
export async function githubGetOptional<T>(path: string): Promise<T | null> {
  try {
    return await githubGet<T>(path);
  } catch (err) {
    if (err instanceof GitHubError && err.kind === "not_found") return null;
    throw err;
  }
}

/**
 * Next-page URL from the `Link` header, only when it stays on the GitHub API host. The token is
 * attached to every request, so a redirected page URL must never point anywhere else.
 */
export function nextLink(res: Response): string | null {
  const link = res.headers.get("link");
  if (!link) return null;
  const match = link.split(",").find((part) => /rel="next"/.test(part));
  if (!match) return null;
  const candidate = match.slice(match.indexOf("<") + 1, match.indexOf(">"));
  try {
    const url = new URL(candidate);
    return url.protocol === "https:" && url.host === new URL(API_BASE).host ? url.toString() : null;
  } catch {
    return null; // a malformed Link header just ends pagination
  }
}

/** GET every page of a list endpoint (follows `Link: rel="next"`, max 5 pages). */
export async function githubGetAll<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  let url: string | null = toUrl(path);
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res = await rawFetch(url);
    if (!res.ok) throw classify(res);
    const data = (await res.json()) as T[];
    if (Array.isArray(data)) out.push(...data);
    url = nextLink(res);
  }
  return out;
}

let cachedLogin: { login: string; at: number } | null = null;

/** Authenticated GitHub login (cached 1h), falling back to `GITHUB_USERNAME`. */
export async function whoAmI(): Promise<string> {
  const fallback = process.env.GITHUB_USERNAME?.trim() || "tanisheesh";
  if (cachedLogin && Date.now() - cachedLogin.at < 3600_000) return cachedLogin.login;
  try {
    const me = await githubGet<{ login?: string }>("/user");
    const login = typeof me.login === "string" && me.login ? me.login : fallback;
    cachedLogin = { login, at: Date.now() };
    return login;
  } catch (err) {
    // Token problems affect every call — surface them; only soft failures fall back.
    if (
      err instanceof GitHubError &&
      ["not_configured", "unauthorized", "sso_required", "rate_limited"].includes(err.kind)
    ) {
      throw err;
    }
    return fallback;
  }
}

/** Owner-facing one-liner explaining a GitHub failure (never leaks the token). */
export function describeGitHubError(err: unknown): string {
  if (!(err instanceof GitHubError)) return `GitHub check failed: ${String(err).slice(0, 120)}`;
  const hints: Record<GitHubErrorKind, string> = {
    not_configured: "GitHub integration abhi configured nahi hai (`GITHUB_TOKEN` missing).",
    unauthorized:
      "GitHub token invalid/expired hai — naya PAT generate karke `GITHUB_TOKEN` update karo.",
    sso_required:
      "GitHub token ko org ke liye SSO authorize karna padega (GitHub → Settings → Tokens → Configure SSO).",
    forbidden:
      "GitHub token ke paas is repo/org ka access nahi hai (fine-grained PAT ho toh org + repo permissions check karo).",
    rate_limited: `GitHub rate limit hit ho gaya${err.resetAt ? ` — ${new Date(err.resetAt).toLocaleTimeString("en-IN", { timeZone: process.env.TIMEZONE || "Asia/Kolkata", hour: "numeric", minute: "2-digit" })} ke baad try karo` : ""}.`,
    not_found: "GitHub pe ye nahi mila (ya token ke paas access nahi hai).",
    server: `GitHub API error (HTTP ${err.status ?? "?"}) — thodi der mein try karo.`,
    timeout: "GitHub ne time pe respond nahi kiya — thodi der mein try karo.",
    network: "GitHub tak connection nahi ho paya — thodi der mein try karo.",
  };
  return hints[err.kind];
}

export function resetGitHubClientCacheForTest() {
  cachedLogin = null;
}
