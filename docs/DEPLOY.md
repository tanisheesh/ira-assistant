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
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | ❌ | Vercel + Render (the worker sends deaf-socket and reminder pushes) | High (private key) — Web Push |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | ❌ | Vercel + Render | Medium — optional image/voice extraction fallback |
| `ANTIBAN_MAX_PER_MIN`, `ANTIBAN_MAX_PER_HOUR`, `ANTIBAN_MAX_PER_DAY`, `ANTIBAN_CHAT_COOLDOWN_MS` | ❌ | Render (+ Vercel so the dashboard shows the same caps) | Low — defaults `5 / 35 / 150 / 4000` |
| `ASSISTANT_NAME`, `OWNER_NAME`, `TIMEZONE`, `DEFAULT_TONE`, `GITHUB_AUTO_PR_WATCHER`, `GITHUB_REVIEWER_MAP_JSON` | ❌ | Render (declared in `render.yaml`) + Vercel | Low — persona and watcher settings |
| `RECEIVE_SILENCE_MINUTES`, `BAILEYS_LOG_LEVEL`, `NODE_VERSION` | ❌ | Render | Low — watchdog silence window (`45`), Baileys log level (`warn`), Node `22` |
| `WA_WORKER_HF_TOKEN` | ❌ | Vercel | High — only when the worker sits behind a private Hugging Face Space proxy |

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
- **Zero-Downtime Worker Deploy Handoff:** On `SIGTERM`, the old Render container closes the Baileys socket (`activeSocket.end()`), waits `350ms`, awaits `flushAuthWrites()` so in-flight Signal key writes land in Redis, flushes the chat outbox and contacts, and releases `ira:worker:lock:v2`. The standby container acquires the lock within `<= 5s` with zero QR rescan and zero `Bad MAC` ratchet corruption.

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
| **Deaf socket (connected, nothing decodes)** | The watchdog recreates the socket, then restarts the worker (Self-Chat + push alert). After 3 restarts in 6h it stops and `/health` shows `receive.needsRelink: true`: relink once via Settings → **Link / New QR**. For one broken contact use `POST /heal-session` (below) |
| **`authStore.readFailures` / `writeFailures` > 0 on worker `/health`** | Redis errors or a missing / changed `WA_AUTH_ENC_KEY`. The store fails closed (no overwrite): restore Redis or the original key, then restart the worker. Never "fix" it by clearing keys |
| **Worker crash loop on boot** | Check Render logs for env validation errors (missing `BRIDGE_SECRET`, Upstash or `WA_AUTH_ENC_KEY`) or `ERR_PNPM_OUTDATED_LOCKFILE` (commit `pnpm-lock.yaml` with `pnpm-workspace.yaml` overrides) |
| **WhatsApp `405` before the QR appears** | WhatsApp rejected the handshake; update Baileys and redeploy. Never change the browser tuple |
| **Render worker sleeping / missed reminders** | Verify QStash schedule `*/10 * * * *` is active and `GET https://ira-assistant-worker.onrender.com/health` returns `connected=true` |

Manual Signal repair for one contact or group (never automatic):

```bash
curl -fsS -X POST https://ira-assistant-worker.onrender.com/heal-session \
  -H "x-bridge-secret: $BRIDGE_SECRET" -H "content-type: application/json" \
  -d '{"jid":"91XXXXXXXXXX@s.whatsapp.net"}'
```

Redis key changes ship expand → contract: write the new versioned key (`…:v3`) while still reading the old one, deploy both hosts, and drop the old key only in a later release.

---

## 9. Monitoring & Automated Maintenance

- **Live Telemetry:** Footer health indicator on public pages and the sidebar status on the dashboard (`/api/health`), Render `/health` JSON, and Dashboard Overview metrics (paid AI calls, anti-ban velocity, total messages read).
- **Automated Hygiene:** Renovate (`Yantra [bot]`), CodeQL, Gitleaks, Dependency Review, Search Indexing Ping, PR Labeler, AI PR review, dependency auto-merge, daily `repo-traffic.yml` (README Live stats), and the Weekly Maintenance Report email run via `.github/workflows/`.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
