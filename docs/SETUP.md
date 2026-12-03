# Local Setup — Ira

> **Hosted deployment:** [https://ira.tanisheesh.in](https://ira.tanisheesh.in) (interactive OpenAPI docs at [`/api-docs`](https://ira.tanisheesh.in/api-docs)).
> This guide covers running **Ira** locally (both the Next.js Command Center and the Baileys WhatsApp worker), configuring environment variables, running the full test suite, and troubleshooting common issues.

---

## Prerequisites

- **Node.js** + **pnpm** (`corepack enable` or `npm i -g pnpm`)
- An **Upstash Redis** free database (optional locally — Ira falls back to in-memory/local `.data/` storage when Redis env vars are unset)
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

## 4. Run Verification & Full Test Suite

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

## 5. Known Local-Only Limitations

- **Production HTTP security headers (`vercel.json`):** CSP, HSTS, and `X-Frame-Options` apply at the Vercel edge, not under `next dev`.
- **Upstash QStash callbacks:** Inbound scheduled QStash webhooks require a publicly reachable HTTPS origin; locally the worker's 5-second reminder ticker still fires due reminders automatically.
- **Avoid running a local worker against live production Redis:** If `UPSTASH_REDIS_REST_URL` points to production, the `25s` distributed lock (`ira:worker:lock:v2`) will hold your local worker in Standby Mode to prevent WhatsApp `440` session conflicts.

---

## 6. Troubleshooting

| Symptom / Exact Error | Root Cause | Fix |
|---|---|---|
| `[Standby Mode] Another Ira worker owns the session` | Production or another local worker holds `ira:worker:lock:v2` in Redis | Unset `UPSTASH_REDIS_REST_URL` locally or stop the other worker instance |
| `401 Unauthorized` on `/api/webhook` or `/send` | `BRIDGE_SECRET` missing or mismatched between web and worker | Ensure identical `BRIDGE_SECRET` in both processes (fails closed when unset) |
| `Missing production env vars` on worker boot | One of `BRIDGE_SECRET`, Upstash Redis, or AI keys is missing | Fill required vars in `.env` matching `.env.example` |
| Playwright fails on missing browser binaries | First local E2E run without Chromium installed | Run `pnpm exec playwright install chromium` |
| Vitest picks up real Redis/API keys | Running tests with production env exported in shell | Keep `.env` unexported in shell; unit tests isolate Redis/API calls with mocks |

---

## 7. Deploy to Production

See [DEPLOY.md](DEPLOY.md) for Vercel + Render + Upstash + QStash production topology, custom domain wiring, smoke checks, and rollback runbooks.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square&logo=linkedin&logoColor=white" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
