# Local Setup — Ira

> **Hosted deployment:** [https://ira.tanisheesh.in](https://ira.tanisheesh.in) (interactive OpenAPI docs at [`/api-docs`](https://ira.tanisheesh.in/api-docs)).
> This guide covers running **Ira** locally (both the Next.js Command Center and the Baileys WhatsApp worker), configuring environment variables, running the full test suite, and troubleshooting common issues.

---

## Prerequisites

- **Node.js ≥ 20** (production runs Node 22 on Render and in the Dockerfile) + **pnpm** via `corepack enable`
- An **Upstash Redis** free database (optional locally — Ira falls back to an in-memory store and keeps the WhatsApp session in a local `auth_info_ira/` folder when Redis env vars are unset)
- A **Groq API key** (free tier) and optional **OpenRouter API key** (Claude Haiku 4.5 replies & vision)

---

## 1. Clone & Install

```bash
git clone https://github.com/tanisheesh/ira-assistant
cd ira-assistant
pnpm install --frozen-lockfile
```

---

## 2. Environment Variables

Copy `.env.example` to `.env` and populate your keys:

```bash
cp .env.example .env
```

| Variable | Type / Format | Required | Scope | Local Default / Source |
|---|---|---|---|---|
| `GROQ_API_KEY` | `gsk_...` | ✅ | Server-only | [console.groq.com/keys](https://console.groq.com/keys) (routing, memory, Whisper) |
| `OPENROUTER_API_KEY` | `sk-or-...` | ❌ | Server-only | [openrouter.ai/keys](https://openrouter.ai/keys) (primary replies & vision) |
| `OPENROUTER_CHAT_MODEL` | Model slug | ❌ | Server-only | `anthropic/claude-haiku-4.5` |
| `AI_DAILY_PAID_LIMIT` | Integer | ❌ | Server-only | `45` (auto-falls back to free Groq when reached) |
| `DASHBOARD_ALLOWED_EMAILS` | Comma-separated emails | ✅ (prod) | Server-only | Owner email allowlist for OTP login |
| `AUTH_SECRET` | 64-char random hex | ✅ (prod) | Server-only | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `BRIDGE_SECRET` | 64-char random hex | ✅ (prod) | Server-only | Shared between Next.js API and Baileys worker |
| `WA_AUTH_ENC_KEY` | 32 random bytes, base64 | ✅ (prod worker) | Server-only | Encrypts WhatsApp auth state in Redis; `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `SMTP_USER` / `SMTP_PASS` | Email + App Password | ✅ (prod) | Server-only | Gmail App Password for OTP delivery |
| `UPSTASH_REDIS_REST_URL` | `https://...upstash.io` | ✅ (prod) | Server-only | [console.upstash.com](https://console.upstash.com) |
| `UPSTASH_REDIS_REST_TOKEN` | Bearer token | ✅ (prod) | Server-only | Upstash Redis REST token |
| `QSTASH_TOKEN` | Token string | ❌ | Server-only | Upstash QStash backup reminder delivery |
| `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | `sig_…` strings | ✅ (with `QSTASH_TOKEN`) | Server-only | Verify QStash callback signatures (Upstash console → QStash → Signing keys) |
| `GITHUB_TOKEN` | GitHub PAT (`repo`) | ❌ | Server-only | Enables scoped PR review auto-posting & status |
| `TECH_TEAM_CHAT_ID` | WhatsApp group JID | ❌ | Server-only | Target group JID for GitHub PR review posts |
| `NEXT_PUBLIC_APP_URL` | Origin URL | ❌ | Public | `http://localhost:3000` |
| `WA_WORKER_URL` | Origin URL | ❌ | Server-only | `http://localhost:4000` |
| `INDEXNOW_KEY` | Hex key | ❌ | Server-only | Optional IndexNow ownership key (`/indexnow-key.txt`) |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | API key / model id | ❌ | Server-only | Optional image/voice extraction fallback (`gemini-3.8-flash`) |
| `AI_API_KEY` | `gsk_...` | ❌ | Server-only | Alias read when `GROQ_API_KEY` is unset |
| `AI_BASE_URL`, `GROQ_MODEL`, `GROQ_CHAT_MODEL`, `GROQ_FAST_MODEL` | URL / model ids | ❌ | Server-only | `https://api.groq.com/openai/v1`, `openai/gpt-oss-120b`, `openai/gpt-oss-20b` |
| `ASSISTANT_NAME`, `OWNER_NAME`, `TIMEZONE`, `DEFAULT_TONE` | Strings / IANA zone | ❌ | Server-only | `Ira`, `Tanish`, `Asia/Kolkata`, `casual` |
| `MAIL_USERNAME` / `MAIL_PASSWORD` | Email + App Password | ❌ | Server-only | Aliases read when `SMTP_USER` / `SMTP_PASS` are unset |
| `QSTASH_URL` | URL | ❌ | Server-only | `https://qstash.upstash.io` |
| `GITHUB_ORG`, `GITHUB_USERNAME`, `GITHUB_AUTO_PR_WATCHER`, `GITHUB_REVIEWER_MAP_JSON` | Strings / JSON | ❌ | Server-only | PR watcher scope (`introbotai`), your login, watcher toggle, reviewer → WhatsApp map |
| `ANTIBAN_MAX_PER_MIN`, `ANTIBAN_MAX_PER_HOUR`, `ANTIBAN_MAX_PER_DAY`, `ANTIBAN_CHAT_COOLDOWN_MS` | Integers | ❌ | Server-only | `5`, `35`, `150`, `4000` (the dashboard shows these live values) |
| `WA_WORKER_HF_TOKEN` | Bearer token | ❌ | Server-only | Only when the worker sits behind a private Hugging Face Space proxy |
| `PORT` | Integer | ❌ | Worker | `4000` |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | VAPID key pair / `mailto:` | ❌ | Public key / server-only | Web Push for reminders and alerts (`npx web-push generate-vapid-keys`); `VAPID_PUBLIC_KEY` is a server alias |
| `RECEIVE_SILENCE_MINUTES` | Integer | ❌ | Worker | `45`: minutes without a decoded message (active hours) before the deaf-socket watchdog acts |
| `BAILEYS_LOG_LEVEL` | `warn` / `info` / `debug` | ❌ | Worker | `warn` |

> Never commit `.env` or `.env.local`, and never expose server secrets with `NEXT_PUBLIC_`.

---

## 3. Run Locally

Start the **Web Command Center** and **WhatsApp Worker** in two separate terminals:

```bash
# Terminal 1 — Next.js Command Center & API (http://localhost:3000)
pnpm dev

# Terminal 2 — 24/7 Baileys WhatsApp Worker (http://localhost:4000)
pnpm worker
```

- Health check (web): `GET http://localhost:3000/api/health`
- Interactive OpenAPI docs: `http://localhost:3000/api-docs`
- Health check (worker): `GET http://localhost:4000/health`
- On first run, scan the QR code printed in Terminal 2 (or displayed inside the Dashboard) via **WhatsApp → Linked Devices → Link a Device**.

---

## 4. Local Infrastructure, Migrations & Seed Data

- **No database migrations.** Redis keys are versioned (`…:v2`): a new shape ships under a new versioned key and the old one is only removed after nothing reads it (expand → contract). Without Upstash env vars the app and worker use an in-memory store, so every restart starts clean.
- **Seed data:** import a real WhatsApp export via **Memory → Import .txt** (`import_chat_txt`), or post a test message without sending anything to WhatsApp:

```bash
# Simulated inbound owner message (no WhatsApp send). Needs BRIDGE_SECRET in .env.
curl -s -X POST http://localhost:3000/api/webhook \
  -H "content-type: application/json" -H "x-bridge-secret: $BRIDGE_SECRET" \
  -d '{"chatId":"web_console@local","text":"ira status","fromMe":true,"simulateOnly":true}'

curl -s http://localhost:3000/api/health          # {"status":"ok",...}
curl -s http://localhost:4000/health | jq '.status, .connected, .receive.deafSuspect'
```

---

## 5. Run Verification & Full Test Suite

Run the exact same checks CI enforces before committing:

```bash
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
```

*(If `coderabbit` CLI is installed: `coderabbit review --agent --uncommitted`)*

---

## 6. Known Local-Only Limitations

- **Production HTTP security headers (`vercel.json`):** CSP, HSTS, and `X-Frame-Options` apply at the Vercel edge, not under `next dev`.
- **Upstash QStash callbacks:** Inbound scheduled QStash webhooks require a publicly reachable HTTPS origin; locally the worker's 5-second reminder ticker still fires due reminders automatically.
- **Avoid running a local worker against live production Redis:** If `UPSTASH_REDIS_REST_URL` points to production, the `25s` distributed lock (`ira:worker:lock:v2`) will hold your local worker in Standby Mode to prevent WhatsApp `440` session conflicts.

---

## 7. Troubleshooting

| Symptom / Exact Error | Root Cause | Fix |
|---|---|---|
| `[Standby Mode] Another Ira worker owns the session` | Production or another local worker holds `ira:worker:lock:v2` in Redis | Unset `UPSTASH_REDIS_REST_URL` locally or stop the other worker instance |
| `401 Unauthorized` on `/api/webhook` or `/send` | `BRIDGE_SECRET` missing or mismatched between web and worker | Ensure identical `BRIDGE_SECRET` in both processes (fails closed when unset) |
| `Missing production env vars` on worker boot | One of `BRIDGE_SECRET`, Upstash Redis, or AI keys is missing | Fill required vars in `.env` matching `.env.example` |
| Playwright fails on missing browser binaries | First local E2E run without Chromium installed | Run `pnpm exec playwright install chromium` |
| `ERR_REQUIRE_ESM` / `SyntaxError: Cannot use import statement` from the worker | Node < 20 (Baileys 7 and the worker are ESM-only) | Use Node 20+ (`node -v`); production uses Node 22 |
| `ERR_PNPM_OUTDATED_LOCKFILE` / frozen install fails | `pnpm-workspace.yaml` overrides (`ws`, `cross-spawn`) changed without updating the lockfile | Run `pnpm install` and commit `pnpm-lock.yaml` together with `pnpm-workspace.yaml` |
| Worker logs `Connection closed (405)` before any QR | WhatsApp rejected the client handshake (outdated Baileys version or a blocked IP) | Update Baileys, restart; never change the browser tuple to get around it |
| Dashboard shows *Relink needed* / worker `/health` has `receive.deafSuspect: true` | Socket connected but no messages decode (deaf session) and 3 restarts in 6h did not fix it | Settings → **Link / New QR** to relink; for one broken contact use `POST /heal-session` instead |
| Worker `/health` shows `authStore.readFailures` or `writeFailures` above 0 | Redis errors during Signal key reads/writes, or a missing / wrong `WA_AUTH_ENC_KEY` | Fix Redis connectivity or restore the original key; the store fails closed, so creds are never overwritten |
| Vitest picks up real Redis/API keys | Running tests with production env exported in shell | Keep `.env` unexported in shell; unit tests isolate Redis/API calls with mocks |

---

## 8. Deploy to Production

See [DEPLOY.md](DEPLOY.md) for Vercel + Render + Upstash + QStash production topology, custom domain wiring, smoke checks, and rollback runbooks.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
