# Deploying Ira

> **Live:** [https://ira.tanisheesh.in](https://ira.tanisheesh.in) · **Hosts:** Vercel (`bom1`) + Dedicated Render (`singapore`) · **Auto-deploy:** on push to `main`

For local development, see [SETUP.md](SETUP.md).

---

## 1. Production Topology & Resource Limits

| Component | Host / Service | Region & Runtime | Configured Limits / Quotas |
|---|---|---|---|
| Web Command Center & API | Vercel (`ira-assistant`) | `bom1` (Mumbai) · Node.js · Next.js | `30s` API maxDuration · sourcemaps protected · docs-only builds ignored |
| 24/7 WhatsApp Worker | Render (`ira-assistant-worker`) | Singapore · Node.js (`node --import tsx src/worker/index.ts`) | 1 active instance (`ira:worker:lock:v2` `25s` TTL) · kept warm by QStash |
| State, Locks & Auth Keys | Upstash Redis | `ap-south-1` (Mumbai) | 500K commands/mo · `6s` REST abort timeout |
| Keep-Alive & Reminder Cron | Upstash QStash | Managed HTTP scheduler | `*/10 * * * *` `GET https://ira-assistant-worker.onrender.com/health` |
| DNS & TLS | GoDaddy → Vercel | `ira.tanisheesh.in` | CNAME + automatic Vercel SSL + HSTS preload |

---

## 2. Production Environment Variables

Configure all secrets encrypted at rest in both Vercel and Render dashboards (full key list in [`.env.example`](../.env.example)):

| Variable | Required | Host Location | Rotation / Sensitivity |
|---|---|---|---|
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | ✅ | Vercel + Render | High — shared state & Baileys Signal keys |
| `BRIDGE_SECRET` | ✅ | Vercel + Render | High — identical 64-char hex on both hosts |
| `WA_AUTH_ENC_KEY` | ✅ | Render (worker only) | Critical — encrypts the WhatsApp creds/Signal keys in Redis; set it **before** deploying the encryption release and never change or lose it (a lost key means a fresh QR relink) |
| `AUTH_SECRET`, `DASHBOARD_ALLOWED_EMAILS`, `SMTP_USER`, `SMTP_PASS` | ✅ | Vercel | High — owner OTP auth & session signing. Production refuses to sign sessions with `BRIDGE_SECRET`; a deployment that relied on that fallback logs everyone out once when it adds a distinct `AUTH_SECRET` (sign in again) |
| `OPENROUTER_API_KEY`, `OPENROUTER_CHAT_MODEL`, `AI_DAILY_PAID_LIMIT` | ✅ | Vercel + Render | High — capped at `45/day` paid calls |
| `GROQ_API_KEY`, `GROQ_MODEL`, `GROQ_CHAT_MODEL`, `GROQ_FAST_MODEL` | ✅ | Vercel + Render | High — Stage-1 router, memory, Whisper |
| `QSTASH_URL`, `QSTASH_TOKEN` | ✅ | Vercel + Render | Medium — scheduled reminder callbacks |
| `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | ✅ (with `QSTASH_TOKEN`) | Vercel | High — `/api/remind` rejects unsigned QStash callbacks; set them **before** deploying, from Upstash console → QStash → Signing keys |
| `GITHUB_TOKEN`, `GITHUB_ORG`, `GITHUB_USERNAME`, `TECH_TEAM_CHAT_ID` | ❌ | Vercel + Render | High — private `introbotai/*` PR access |
| `WA_WORKER_URL`, `NEXT_PUBLIC_APP_URL` | ✅ | Vercel (`WA_WORKER_URL`) + both (`NEXT_PUBLIC_APP_URL`) | Low — origin URLs |
| `INDEXNOW_KEY` | ❌ | Vercel (and GitHub Repo Variable) | Low — serves `/indexnow-key.txt` for Bing/ChatGPT indexing |

> Changing an env var does **not** update running deployments — trigger a redeploy after editing env vars.

---

## 3. First-Time Deploy

### A. Vercel (Command Center & API)

1. Import `tanisheesh/ira-assistant` at [vercel.com/new](https://vercel.com/new) (Framework preset: `Next.js`, Root directory: `./`).
2. Add production environment variables from Section 2 and deploy.
3. Apply security, Mumbai region (`bom1`), and docs-only build ignore settings:
   ```powershell
   ..\setup-toolkit\scripts\setup-vercel-project.ps1 -Project "ira-assistant" -RepoPath . -Region "bom1" -IgnoreDocsOnlyBuilds
   ```

### B. Render (Dedicated 24/7 WhatsApp Worker)

1. Create a Web Service from `render.yaml` (`singapore` region, Build: `corepack enable && pnpm install --frozen-lockfile`, Start: `node --import tsx src/worker/index.ts`, Health Check Path: `/health`).
2. Add the worker environment variables from Section 2 and deploy.
3. Create an Upstash QStash schedule (`*/10 * * * *`) hitting `https://ira-assistant-worker.onrender.com/health` so Render never spins down.

### C. Docker / Self-Hosted VPS Fallback

```bash
docker build -t ira-assistant .
docker run -d --restart unless-stopped -p 4000:4000 --env-file .env ira-assistant
```

Or run `bash scripts/setup-vps.sh` on an Ubuntu VM (`ecosystem.config.cjs` configures `pm2` with strict `instances: 1`).

---

## 4. State Backups & Zero-Downtime Handoffs

- **JSON Backup Export:** Authenticated owner can download a full snapshot anytime via `Settings → Export JSON Backup` (`GET /api/dashboard?export=backup`).
- **Zero-Downtime Worker Deploy Handoff:** On `SIGTERM`, the old Render container closes the Baileys socket (`activeSocket.end()`), waits `600ms` for in-flight Signal key writes to settle in Redis, flushes dirty chat histories and contacts, and releases `ira:worker:lock:v2`. The standby container acquires the lock within `<= 5s` with zero QR rescan and zero `Bad MAC` ratchet corruption.

---

## 5. Custom Domain, Security Headers & Search Indexing

`ira.tanisheesh.in` is wired via:

```powershell
..\setup-toolkit\scripts\setup-subdomain.ps1 -Subdomain "ira" -Platform Vercel -VercelProject "ira-assistant"
```

- **Security headers (`vercel.json`):** Enforces `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Strict-Transport-Security`, and strict `Content-Security-Policy` (with Scalar CDN allowance scoped exclusively to `/api-docs`).
- **Search indexing:** `.github/workflows/seo-ping.yml` pings IndexNow and Bing Webmaster on pushes to `main` whenever `INDEXNOW_KEY` is configured, and `setup-search-indexing.ps1` submits `https://ira.tanisheesh.in/sitemap.xml`.

---

## 6. Post-Deploy Smoke Verification

Run immediately after production deploys:

```bash
# 1. Web & Worker health endpoints must return 200 ok
curl -fsS https://ira.tanisheesh.in/api/health
curl -fsS https://ira-assistant-worker.onrender.com/health
# Worker answers 200 even when degraded: read the verdict and checks
curl -fsS https://ira-assistant-worker.onrender.com/health | jq '{status, checks, connected, deaf: .receive.deafSuspect, needsRelink: .receive.needsRelink, authStore}'

# 2. Verify security headers are active
curl -sI https://ira.tanisheesh.in | grep -iE "x-frame-options|x-content-type-options|strict-transport-security|referrer-policy|content-security-policy"

# 3. Verify protected endpoints fail closed (401) without auth
curl -s -o /dev/null -w "%{http_code}\n" https://ira.tanisheesh.in/api/dashboard

# 4. Verify SEO, AI-search, and real HTTP 404 routes
curl -s https://ira.tanisheesh.in/robots.txt
curl -sI https://ira.tanisheesh.in/sitemap.xml | head -n 1
curl -s https://ira.tanisheesh.in/llms.txt | head -n 10
curl -s -o /dev/null -w "%{http_code}\n" https://ira.tanisheesh.in/definitely-not-a-page-check

# 5. Run live Playwright + WCAG AA suite against production
BASE_URL=https://ira.tanisheesh.in pnpm test:e2e
```

---

## 7. Rollback Procedure

| Layer | Rollback Action |
|---|---|
| **Vercel** | Dashboard → Deployments → last known good deploy → **Promote to Production** |
| **Render** | Service (`srv-dc58qa97lnhs73b3avgg`) → Events → last known good deploy → **Rollback** |
| **Redis State** | Restore reminders/tasks/memories/persona from latest JSON backup export if needed |
| **WhatsApp auth encryption** | Do **not** roll the worker back to a build older than the `enc:v1` auth encryption while `WA_AUTH_ENC_KEY` is set: older builds cannot read encrypted values and refuse to start (they never overwrite them). Fix forward, or keep the decrypt path when reverting. Removing the key makes the worker fail closed on encrypted values; only a QR relink (`clearSession`) recovers without the key |

> Always note any manual rollback (target SHA + reason) in a commit or PR so the next push to `main` does not silently re-deploy the broken build.

---

## 8. Incident & Quota Runbooks

| Incident | Immediate Action |
|---|---|
| **OpenRouter `402`/`429` or credit exhaustion** | Automatic 15-min cooldown + instant fallback to free Groq (`openai/gpt-oss-120b`); top up OpenRouter credit or adjust `AI_DAILY_PAID_LIMIT` |
| **WhatsApp `401` logged out** | Worker auto-clears Redis auth keys via `SCAN` and publishes a fresh QR in the Command Center — scan once in WhatsApp → Linked Devices |
| **WhatsApp `440` connection replaced** | Confirm only one worker service holds `UPSTASH_REDIS_REST_URL`; suspend any stray duplicate Render/local worker |
| **Suspected secret leak** | Rotate key immediately at provider → update Vercel & Render env vars → redeploy both → verify Gitleaks & GitHub Secret Scanning show `0` alerts |
| **Render worker sleeping / missed reminders** | Verify QStash schedule `*/10 * * * *` is active and `GET https://ira-assistant-worker.onrender.com/health` returns `connected=true` |

---

## 9. Monitoring & Automated Maintenance

- **Live Telemetry:** Footer health indicator (`/api/health`), Render `/health` JSON, and Dashboard Overview metrics (paid AI calls, anti-ban velocity, total messages read).
- **Automated Hygiene:** Renovate (`Yantra [bot]`), CodeQL, Gitleaks, Dependency Review, Search Indexing Ping, and Weekly Maintenance Report email run via `.github/workflows/`.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square&logo=linkedin&logoColor=white" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
