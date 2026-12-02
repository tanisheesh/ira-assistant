import { logger } from "../logger";
import { readKey, writeKey } from "../store/redis-core";
import { githubGetAll } from "./client";
import { getGitHubOrg } from "./config";
import { GitHubRepo } from "./types";

const REPO_CACHE_TTL_MS = 6 * 3600_000;

interface RepoCache {
  fetchedAt: number;
  repos: Array<{ name: string; fullName: string; pushedAt?: string }>;
}

function cacheKey(org: string): string {
  return `ira:github:repos:v1:${org.toLowerCase()}`;
}

/** Org repositories (cached 6h in Redis) — the only repos Ira may read (owner scope rule). */
export async function listOrgRepos(force = false): Promise<RepoCache["repos"]> {
  const org = getGitHubOrg();
  const cached = await readKey<RepoCache | null>(cacheKey(org), null, true);
  if (!force && cached && Date.now() - cached.fetchedAt < REPO_CACHE_TTL_MS) return cached.repos;

  const repos = await githubGetAll<GitHubRepo>(
    `/orgs/${encodeURIComponent(org)}/repos?per_page=100&sort=pushed`
  );
  const clean = repos
    .filter(
      (r) => r && typeof r.name === "string" && typeof r.full_name === "string" && !r.archived
    )
    .map((r) => ({ name: r.name, fullName: r.full_name, pushedAt: r.pushed_at }));
  try {
    await writeKey<RepoCache>(cacheKey(org), { fetchedAt: Date.now(), repos: clean });
  } catch (err) {
    logger.warn("GitHubRepos", "Could not cache org repo list", { err: String(err).slice(0, 80) });
  }
  return clean;
}

function normalize(name: string): string {
  return name.toLowerCase().replace(/[\s_.-]+/g, "");
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[a.length][b.length];
}

export interface RepoResolution {
  repoFull?: string;
  candidates: string[];
  /** Out-of-scope repo explicitly asked for (another owner) — must be refused. */
  outOfScope?: string;
}

/**
 * Resolves a loose repo mention ("blitz", "cluster admin", "clster-admin",
 * "introbotai/blitz") to an org repo: exact → normalized → prefix → edit distance ≤2.
 * When the repo list is unavailable it falls back to `<org>/<name>` (GitHub decides).
 */
export async function resolveRepo(query?: string | null): Promise<RepoResolution> {
  const org = getGitHubOrg();
  const raw = (query || "")
    .trim()
    .replace(/\s+repo(?:sitory)?$/i, "")
    .trim();
  if (!raw) return { candidates: [] };

  if (raw.includes("/")) {
    const [owner, name] = raw.split("/");
    if (owner.toLowerCase() !== org.toLowerCase()) return { candidates: [], outOfScope: raw };
    return { repoFull: `${org}/${name}`, candidates: [] };
  }

  let repos: RepoCache["repos"] = [];
  try {
    repos = await listOrgRepos();
  } catch (err) {
    logger.warn("GitHubRepos", "Repo list unavailable; using literal repo name", {
      err: String(err).slice(0, 80),
    });
  }
  if (repos.length === 0) return { repoFull: `${org}/${raw.replace(/\s+/g, "-")}`, candidates: [] };

  const q = normalize(raw);
  const exact = repos.find((r) => r.name.toLowerCase() === raw.toLowerCase());
  if (exact) return { repoFull: exact.fullName, candidates: [] };
  const norm = repos.filter((r) => normalize(r.name) === q);
  if (norm.length === 1) return { repoFull: norm[0].fullName, candidates: [] };
  const prefix = repos.filter(
    (r) => normalize(r.name).startsWith(q) || q.startsWith(normalize(r.name))
  );
  if (prefix.length === 1) return { repoFull: prefix[0].fullName, candidates: [] };
  const close = repos
    .map((r) => ({ r, d: editDistance(normalize(r.name), q) }))
    .filter((x) => x.d <= 2)
    .sort((a, b) => a.d - b.d);
  if (close.length > 0 && (close.length === 1 || close[0].d < close[1].d)) {
    return { repoFull: close[0].r.fullName, candidates: [] };
  }
  const candidates = [...prefix, ...close.map((x) => x.r)].map((r) => r.name);
  return { candidates: Array.from(new Set(candidates)).slice(0, 5) };
}
