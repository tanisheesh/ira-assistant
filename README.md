<p align="center">
  <img src="src/app/icon.svg" width="64" height="64" alt="Ira logo">
</p>

<h1 align="center">Ira</h1>

<p align="center">
  <strong>Owner-only 24/7 WhatsApp AI assistant with split-brain Claude Haiku + Groq intelligence, Whisper voice notes, vision, long-term memory, Zero-Trace delete sync, and 6-layer anti-ban protection.</strong>
</p>

<p align="center">
  <a href="https://ira.tanisheesh.in"><strong>Live Demo</strong></a> ·
  <a href="https://ira.tanisheesh.in/api-docs">API Docs</a> ·
  <a href="docs/USAGE.md">Usage</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/SETUP.md">Setup</a> ·
  <a href="docs/DECISIONS.md">Decisions</a>
</p>

<p align="center">
  <a href="https://github.com/tanisheesh/ira-assistant/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/tanisheesh/ira-assistant/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI" alt="CI"></a>
  <a href="https://github.com/tanisheesh/ira-assistant/actions/workflows/codeql.yml"><img src="https://img.shields.io/github/actions/workflow/status/tanisheesh/ira-assistant/codeql.yml?branch=main&style=flat-square&logo=github&logoColor=white&label=CodeQL" alt="CodeQL"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPL--3.0-E8925A?style=flat-square" alt="License"></a>
  <a href="https://github.com/sponsors/tanisheesh"><img src="https://img.shields.io/badge/Sponsor-GitHub_Sponsors-EA4AAA?style=flat-square&logo=githubsponsors&logoColor=white" alt="Sponsor"></a>
  <a href="https://buymeacoffee.com/tanisheesh"><img src="https://img.shields.io/badge/Buy_Me_a_Coffee-FFDD00?style=flat-square&logo=buymeacoffee&logoColor=black" alt="Buy Me a Coffee"></a>
  <br>
  <img src="https://img.shields.io/badge/Next.js-000000?style=flat-square&logo=next.js&logoColor=white" alt="Next.js">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/React-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React">
  <img src="https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/Redis-DC382D?style=flat-square&logo=redis&logoColor=white" alt="Redis">
  <img src="https://img.shields.io/badge/Claude_API-D97757?style=flat-square&logo=anthropic&logoColor=white" alt="Claude API">
  <img src="https://img.shields.io/badge/Groq-F55036?style=flat-square" alt="Groq">
  <img src="https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker">
</p>

---

## What is Ira?

Ira is a private, single-owner WhatsApp AI assistant that runs continuously alongside your real WhatsApp account without ever responding to anyone except you (`fromMe === true`). Unlike brittle chatbot wrappers that spam groups, lose context on restart, or hallucinate across chats, Ira pairs a split-brain LLM pipeline (Claude Haiku 4.5 for final replies and vision, free Groq for routing, dossiers, and Whisper voice transcription) with an Upstash Redis memory vault, real-time Zero-Trace deletion sync, and an obsidian Web Command Center.

> **Live Command Center →** [https://ira.tanisheesh.in](https://ira.tanisheesh.in) *(owner-allowlisted Email OTP sign-in; interactive API docs public at [`/api-docs`](https://ira.tanisheesh.in/api-docs))*

---

## Demo

https://github.com/user-attachments/assets/afa41524-097b-4b55-a904-9f5d0be7d412

---

## What you get

- **Context-Aware Brain & Multimodal I/O** — Native multi-turn conversation history with relative timestamps, Voice DNA cadence learning, Whisper audio transcription, screenshot/photo vision Q&A, and deterministic quality & WhatsApp Markdown normalization.
- **Reminders, Follow-Up Radar, Tasks, Splits & Focus Mode** — One-time and recurring reminders with clickable `@mentions`, wait-for-reply auto-cancellation, expense split tracking, scheduled IST Morning Briefs, and Focus Mode with auto-expiry missed-ping digests.
- **Zero-Trace Privacy & Anti-Ban Shield** — Real-time sync for WhatsApp Delete-for-Me, Revoke, Clear Chat, and Delete Chat across linked `@lid`/`@s.whatsapp.net` aliases, paired with Redis-persisted velocity caps (`5/min`, `35/hr`, `150/day`), human typing jitter, and a distributed single-instance lock.
- **Scoped GitHub PR Automation** — Autonomous 2-minute PR watcher strictly scoped to the configured engineering group for reviewer assignments/swaps/re-requests with clickable `@reviewer` tags, plus private Self-Chat pings on approvals, change requests, and CI failures.
- **Obsidian Web Command Center** — Dark-only dashboard with live stream, per-chat dossier & tone editor, 1-click trace wipe, reminder target picker, Morning Brief scheduler, JSON backup export, and instant Kill Switch.

---

## By the numbers

| Metric | Value | Source |
|---|---|---|
| Anti-ban velocity caps | `5/min` · `35/hr` · `150/day` · `4s` per-chat cooldown | `src/lib/anti-ban.ts` |
| Daily paid LLM cap | `45` OpenRouter calls/day (auto-falls back to free Groq) | `src/lib/ai/budget.ts` |
| Redis resilience & lock TTL | `6s` REST timeout · `25s` distributed worker lock (`< 3s` handoff) | `src/lib/store/redis-core.ts` |
| Bounded memory buffers | `60` msgs/chat · `50` live feed · `150` activity logs · `500` memories | `src/lib/store/` |
| Automated test suite | `68` Vitest unit/integration + `14` Playwright E2E & WCAG AA checks | `tests/` |
| Static portrait payload | `193 KB` total WebP (`94%` reduction from `3.04 MB` PNG) | `public/` |

---

## Live stats

<p align="center">
  <a href="https://github.com/tanisheesh/ira-assistant/blob/repo-traffic/history.json"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftanisheesh%2Fira-assistant%2Frepo-traffic%2Fbadges%2Fviews.json&style=flat-square" alt="Views"></a>
  <a href="https://github.com/tanisheesh/ira-assistant/blob/repo-traffic/history.json"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftanisheesh%2Fira-assistant%2Frepo-traffic%2Fbadges%2Fvisitors.json&style=flat-square" alt="Unique visitors (14 days)"></a>
  <a href="https://github.com/tanisheesh/ira-assistant/graphs/commit-activity"><img src="https://img.shields.io/github/commit-activity/m/tanisheesh/ira-assistant?style=flat-square&label=commits&color=2563EB" alt="Commits per month"></a>
</p>

<p align="center"><sub>Views counted from GitHub Traffic since tracking started, refreshed daily. Visitors = unique visitors in the last 14 days.</sub></p>

---

## Stack

| Layer | Tech |
|---|---|
| Frontend | Next.js · React · Tailwind CSS · Lucide Icons |
| Backend & Worker | Node.js · TypeScript · Baileys WebSocket · Zod · OpenAPI Scalar |
| State & Scheduling | Upstash Redis (REST Hash + KV) · Upstash QStash |
| Auth & Security | Owner-allowlisted Email OTP · HMAC-SHA256 HttpOnly Cookie · Rate Limiter |
| AI & Media | OpenRouter (Claude Haiku 4.5) · Groq (`gpt-oss-20b` / `120b` + Whisper) |
| Infra & QA | Vercel (`bom1`) · Render (`singapore`) · Docker · Vitest · Playwright · Axe |

---

## Engineering Decisions

**Why split-brain OpenRouter + Groq instead of sending every call to a paid model?**
Routing, passive memory extraction, rolling dossiers, and Whisper audio transcription run at zero marginal cost on Groq, while bare `"ira"` wakes skip Stage-1 routing completely. OpenRouter Claude Haiku 4.5 is reserved strictly for final user-facing replies and vision behind a Redis-backed `45/day` spend ceiling.

**Why a Redis Hash (`HSET`/`HGET`) for chat metadata instead of one JSON blob?**
The Render WhatsApp worker continuously flushes message counts while the Vercel dashboard edits chat names, tones, and dossiers concurrently. Splitting `chatsMeta` into an atomic Redis Hash eliminates cross-process overwrite races and cuts dashboard polling bandwidth when paired with a 5-minute contact-book cache.

**Why persist WhatsApp Signal auth keys and distributed locks in Redis instead of local disk?**
Free container hosts wipe ephemeral filesystems on every redeploy. Storing `BufferJSON`-serialized Baileys auth keys in Redis with a `25s` NX worker lock lets new containers take over cleanly in under 3 seconds without QR rescans or duplicate WhatsApp connections.

**What would I improve next?**
Moving from REST-based Upstash Redis commands to a persistent Redis TCP connection inside the worker would cut per-key Signal auth latency further if daily message volume exceeds 50,000 messages/day.

---

## Docs

| Document | Description |
|---|---|
| [PRD](docs/PRD.md) | Product requirements — problem baseline, acceptance criteria, edge cases, unit economics |
| [Architecture](docs/ARCHITECTURE.md) | System topology (Mermaid), split-brain AI pipeline, Redis schema, API contracts, scale ceilings |
| [Decisions](docs/DECISIONS.md) | Technical ADRs — comparison matrices, tradeoffs, and reversal triggers |
| [Usage](docs/USAGE.md) | WhatsApp command reference, GitHub PR automation, Zero-Trace controls, and API examples |
| [Setup](docs/SETUP.md) | Local dev onboarding, full env matrix, test commands, and troubleshooting |
| [Deploy](docs/DEPLOY.md) | Vercel + Render + Upstash + QStash production topology, smoke checks, and incident runbooks |
| [Contributing](CONTRIBUTING.md) | Branching, PR gates, emoji commit style, and AI contribution rules |
| [Changelog](CHANGELOG.md) | Release history mapped to commit history |
| [Security](SECURITY.md) | Vulnerability reporting SLAs, automated controls, and Safe Harbor |
| [Accessibility](ACCESSIBILITY.md) | WCAG 2.1 AA commitment, Playwright/Axe coverage, and barrier reporting |

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square&logo=linkedin&logoColor=white" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
