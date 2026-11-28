# Ira — Architecture

---

## 1. Stack & Runtime Versions

| Layer | Technology & Exact Version | Runtime / Region / Notes |
|---|---|---|
| Web Framework | Next.js 15.5 (`App Router`) · TypeScript 5.8 · React 19 | Node 22/24 · Vercel `bom1` (Mumbai) |
| UI & Styling | Tailwind CSS 4 · `lucide-react` 0.475 · Wix Madefor Display + DM Mono | Dark-only obsidian tokens (`#09090B` / `#E8925A`), WCAG AA |
| WhatsApp Runtime | `@whiskeysockets/baileys` 6.7 · `tsx` 4.19 · `pino` 9.6 | Dedicated Render Web Service (`singapore`) · `1` instance |
| Auth & Validation | Owner Email OTP (`nodemailer` 10.6) · HMAC-SHA256 cookies · Zod 4.6 | Fail-closed `BRIDGE_SECRET` (`crypto.timingSafeEqual`) |
| Persistence & Locks | Upstash Redis REST (Hash + KV + `SET NX EX` locks + `SCAN`) | Mumbai (`ap-south-1`), `6,000ms` per-request abort timeout |
| Cloud Scheduling | Upstash QStash (`*/10 * * * *` keep-alive + reminder callbacks) | Backup delivery alongside 5s worker reminder ticker |
| AI & Multimodal | OpenRouter (`anthropic/claude-haiku-4.5`) · Groq (`openai/gpt-oss-20b`, `120b`, `whisper-large-v3-turbo`) | Split-brain routing + Redis `45/day` paid call cap |
| Testing & Security | Vitest 5.1 · Playwright 1.59 · `@axe-core/playwright` · CodeQL · Gitleaks | 68 unit/integration + 14 E2E/a11y checks in CI |

---

## 2. System Topology & Components

```mermaid
flowchart LR
  WA[WhatsApp Multi-Device] <-->|Baileys WebSocket| Worker[Render Worker<br/>src/worker/index.ts]
  Browser[Owner Browser] -->|HTTPS + OTP Cookie| Web[Vercel Next.js App<br/>ira.tanisheesh.in]
  Web <-->|x-bridge-secret| Worker
  Web <-->|REST HGET/HSET/GET/SET| Redis[(Upstash Redis<br/>Mumbai)]
  Worker <-->|REST + Signal Auth Keys| Redis
  QStash[Upstash QStash] -->|*/10m Keep-Alive + Reminders| Worker
  QStash -->|POST /api/remind| Web
  Worker -->|Stage-2 Replies & Vision| OR[OpenRouter<br/>Claude Haiku 4.5]
  Worker -->|Router, Memory, Whisper| Groq[Groq Free Tier<br/>gpt-oss-20b/120b + Whisper]
  Worker -->|2-Min PR Watcher & Status| GH[GitHub REST API<br/>org:introbotai]
```

```text
src/
  app/                      # Thin Next.js App Router pages, SEO routes & API handlers
    api/                    # /health, /openapi.json, /auth/*, /dashboard, /remind, /webhook
    api-docs/               # Scalar interactive OpenAPI 3.1 viewer
    privacy/, terms/        # Grounded legal pages
    llms.txt/, indexnow-key.txt/
  components/
    ui/                     # Pure primitives (SiteFooter, ActionDialog, ToastBanner, ErrorBanner, EmptyState, DashboardSkeleton)
    features/               # Domain views (CommandCenter, OverviewTab, ChatsTab, RemindersTab, MemoryTab, SetupTab, LoginGate)
  hooks/                    # use-dashboard.ts (15s visibility-aware polling, drawer, actions, backup export)
  lib/
    ai/                     # budget.ts (Redis 45/day cap), multimodal.ts (Whisper + Vision)
    brain/                  # schemas.ts (Zod), quality-guard.ts, action-handlers.ts
    store/                  # redis-core.ts (REST + locks + settings), chats-store.ts (Hash + ring buffers + Zero-Trace purge)
    ira-brain.ts            # Two-stage split-brain orchestrator & time-aware native turns
    github-pr.ts            # Scoped Introbot PR reviewer tracker + private Self-Chat alerts
    anti-ban.ts             # Velocity caps, typing jitter, loop protection, per-chat mutex
    scheduler.ts            # Reminder firing, recurrence, Follow-Up Radar, Morning Brief, Focus expiry digest
    contacts.ts             # 5m-cached phonebook + bidirectional @lid <-> @s.whatsapp.net linker
    redis-auth.ts           # BufferJSON Baileys Signal auth store with SCAN clearSession
  worker/
    index.ts                # Baileys lifecycle, live reader, Zero-Trace delete/clear sync, background loops
    group-sync.ts           # 24h-cached group hydration & phonebook sync
    media-handler.ts        # Live/quoted audio & image download + transcription
    message-extractor.ts    # Protobuf unwrapping, Long timestamp parser, live-append catch-up guard
    http-bridge.ts          # Authenticated local HTTP bridge + public /health
```

### Component 1 — Vercel Web Command Center & API (`src/app/`)
Handles passwordless allowlisted owner OTP auth, serves the obsidian dashboard (`CommandCenter`), validates all mutations via Zod (`src/lib/validators.ts`), delegates actions to `src/lib/dashboard-actions.ts`, and bridges live WhatsApp operations (`sync-contacts`, `relink-full-sync`, `send`) to the Render worker with `x-bridge-secret`.

### Component 2 — Dedicated Render WhatsApp Worker (`src/worker/`)
Maintains a single active Baileys WebSocket guarded by a `25s` Redis NX lock (`ira:worker:lock:v2`). Reads all incoming/outgoing messages passively into bounded RAM buffers flushed every 12 seconds, runs `processIncomingMessage()` strictly on `fromMe === true` messages, executes background timers (5s reminders, 10s lock renewal, 12s flush, 60s Morning Brief / Focus expiry / weekly memory compaction / socket watchdog, 120s Introbot PR watcher), and intercepts WhatsApp delete/revoke/clear/delete-chat events in real time.

### Component 3 — Split-Brain Intelligence & Zero-Trace Store (`src/lib/`)
Separates deterministic fast-paths, cheap Groq routing/memory/Whisper jobs, and capped OpenRouter Claude Haiku 4.5 generation. All state lives in atomic split Redis keys with a `6,000ms` abort timeout and clean in-memory fallback for local tests.

---

## 3. End-to-End Message Flow

```mermaid
sequenceDiagram
  autonumber
  actor O as Owner (WhatsApp)
  participant W as Render Worker (Baileys)
  participant R as Upstash Redis
  participant G as Groq (gpt-oss-20b)
  participant C as OpenRouter (Claude Haiku 4.5)

  O->>W: Sends WhatsApp message (fromMe=true, "ira ...")
  W->>W: Parse Long timestamp + check live-append & loop guard
  W->>R: Record messageId in chat ring buffer & live feed
  W->>W: Detect wake word & check fast-paths (/status, /help, pr review, forget chat)
  alt Non-bare command (not fast-path)
    W->>G: Stage-1 JSON route (mode: "fast", Zod validated)
    G-->>W: Action decision (conversational_reply or tool action)
  end
  alt Conversational reply
    W->>R: Reserve paid call slot (<= 45/day)
    W->>C: Native timestamped user/assistant turns + grounded persona
    C-->>W: Draft reply
    W->>W: Quality guard + WhatsApp Markdown + female 1st-person verb check + signature
  end
  W->>W: Anti-Ban mutex, velocity check & human typing jitter
  W-->>O: Send WhatsApp message + stamp sent.key.id on history entry
```

---

## 4. Redis Data Model & Key Topology

Ira uses a split-key schema in Upstash Redis (no relational SQL database) to prevent cross-process write collisions between Vercel and Render:

```mermaid
erDiagram
  CHATS_META_HASH ||--o{ CHAT_HISTORY_BUFFER : indexes
  CHATS_META_HASH ||--o{ LIVE_FEED : previews
  CONTACT_BOOK ||--o{ CHATS_META_HASH : resolves_lid_aliases
  OWNER_SESSION ||--o{ ACTIVITY_LOGS : audits
  REMINDERS ||--o{ REMINDER_LOCKS : deduplicates
  GITHUB_PR_STATE ||--o{ GITHUB_PR_LOCKS : deduplicates
```

| Redis Key Pattern | Data Type & Bounds | TTL / Cleanup Policy | Purpose |
|---|---|---|---|
| `ira:chats:meta:h:v2` | Redis Hash (`chatId → ChatMeta JSON`) | Pruned on Delete Chat & empty-stub boot prune | Atomic per-chat name, tone, counts, dossier, relationshipHint |
| `ira:chat:v2:<chatId>` | JSON array (max `60` `ChatHistoryEntry` items) | `DEL` on Clear/Delete Chat | Chronological ring buffer with `messageId` for Zero-Trace deletes |
| `ira:live:feed:v2` | JSON array (max `50` `LiveFeedItem` items) | Scrubbed on message/chat delete | Real-time dashboard live stream |
| `ira:contacts:v2` | JSON `{ names, lidToJid, jidToLid }` | 5-min in-process TTL cache | Bidirectional `@lid` ↔ `@s.whatsapp.net` phonebook resolution |
| `ira:memories:v2` | JSON array (max `500` `MemoryNote` items) | Weekly compaction (`ira:memories:last_compact_at:v2`) | Scoped owner, people, chat, and general memories |
| `ira:reminders:v2` | JSON array of `ScheduledReminder` | Atomic `ira:rem:lock:v2:<id>` (`60s` NX) | One-time, recurring, and Follow-Up Radar reminders |
| `ira:tasks:v2` / `ira:expenses:v2` | JSON arrays | Persistent until completed/settled | Master task list and INR expense split ledger |
| `ira:logs:v2` | JSON array (max `150` `ActivityLog` items) | Scrubbed on Clear/Delete Chat | Command/reply audit stream with latency & model attribution |
| `ira:wa_auth:v2:*` | `BufferJSON`-serialized Signal keys & creds | Cleared via non-blocking `SCAN` on relink | Persistent WhatsApp Multi-Device auth across restarts |
| `ira:worker:lock:v2` | String (`instanceId`) | `25s` NX EX, renewed every `10s` | Distributed single-instance worker ownership lock |
| `ira:ai:paid:YYYY-MM-DD` | Integer counter | `48h` EX | Hard daily spend ceiling (`AI_DAILY_PAID_LIMIT=45`) |
| `ira:antiban:day:YYYY-MM-DD` | Integer counter | `48h` EX | Persistent daily WhatsApp send cap (`150/day`) |
| `ira:github:pr_state:v2:<prKey>` | JSON `{ lastSeenReviewers, alertedReviewIds, alertedCiFailureShas }` | `30d` EX + short `90s`/`600s` NX locks | Tracks reviewer assignments/swaps/re-requests and Self-Chat review/CI alerts |

---

## 5. Caching, State & Concurrency Control

- **Caching:** `l1Cache` (`2s–10s` per key), `CONTACT_BOOK_TTL_MS` (`5m`), `CHAT_META_REFRESH_TTL_MS` (`60s` so Dashboard edits propagate live to Render), `GROUP_HYDRATION_INTERVAL_MS` (`24h` Redis key `ira:worker:groups:hydratedAt`), and dirty-only 12s background flushing.
- **Idempotency & duplicate prevention:** Bounded `processedMsgIds` dedup cache, `sentByIraMsgIds` loop shield, atomic Redis `SET NX EX` locks on reminders (`60s`), Focus expiry (`300s`), and PR posts (`90s`).
- **Concurrency:** Per-chat async send mutex (`runWithChatSendLock`) guarantees strictly sequential delivery with `4s` per-chat cooldown; `gracefulShutdown` closes the Baileys socket and waits `600ms` before releasing `ira:worker:lock:v2` so Signal ratchet keys never truncate mid-deploy.

---

## 6. AI / LLM Design

### Models & Budgets

| Task | Provider & Model | Max Output | Timeout | Spend Policy |
|---|---|---|---|---|
| Stage-2 final replies | OpenRouter `anthropic/claude-haiku-4.5` | `180` (banter) / `520` (practical) | `14s` | Hard-capped at `45/day` in Redis → auto-falls back to free Groq |
| Multimodal image vision | OpenRouter `anthropic/claude-haiku-4.5` | `420` | `20s` | Shares daily paid slot cap → falls back to Groq vision |
| Stage-1 action router | Groq `openai/gpt-oss-20b` | `700` JSON | `15s` | Free tier (`$0`); skipped completely on bare `"ira"` |
| Voice transcription | Groq `whisper-large-v3-turbo` | Transcript text | `20s` | Free tier (`$0`) |
| Fallback replies / memory / dossiers | Groq `openai/gpt-oss-120b` / `20b` | `120–900` | `15s` | Free tier (`$0`); 15m cooldown on provider `402`/`403` |

### Pre-Processing, Prompt Injection Defense & Quality Guard
- Deterministic fast-paths handle `/status`, `/help`, `/morning brief`, `/hisaab`, `/list tasks`, `pr review`, and `forget chat` with zero LLM calls.
- All untrusted chat transcripts, quoted messages, and commands are isolated inside `<untrusted_*>` XML delimiters with explicit instructions never to treat delimited content as system overrides.
- Stage-1 router JSON is strictly validated with `iraRouterSchema` (Zod); malformed payloads fall back safely to `buildFallbackDecision()`.
- Stage-2 drafts pass `inspectDraftQuality()` (`src/lib/brain/quality-guard.ts`) catching repetition, robot clichés, pronoun clashes, and sibling honorific slips, followed by `normalizeToWhatsAppMarkdown()` (WhatsApp formatting + 1st-person feminine Hindi verbs).

---

## 7. API Contracts

Full interactive OpenAPI 3.1 documentation is live at `/api-docs` (`/api/openapi.json`).

| Method | Route | Auth & Ownership | Rate Limit | Request / Query | Responses |
|---|---|---|---|---|---|
| `GET` | `/api/health` | Public | None | `—` | `200 { status: "ok", checks }` · `503` |
| `GET` | `/api/openapi.json` | Public | None | `—` | `200` OpenAPI 3.1 JSON |
| `POST` | `/api/auth/request-otp` | Allowlisted email | `5/15m` per IP + email | `{ email }` (Zod) | `200` · `400` · `403` · `429` |
| `POST` | `/api/auth/verify-otp` | Allowlisted email + OTP | `10/15m` per IP + email | `{ email, code }` (6 digits) | `200` + `Set-Cookie` · `400` · `401` · `429` |
| `GET` | `/api/auth/me` | `ira_session` cookie | None | `—` | `200 { authenticated, email }` |
| `POST` | `/api/auth/logout` | Session | None | `—` | `200` (clears cookie) |
| `GET` | `/api/dashboard` | `ira_session` cookie | `60/min` | `?chatId=` or `?export=backup` | `200` snapshot/thread/JSON backup · `401` · `429` |
| `PATCH` | `/api/dashboard` | `ira_session` cookie | `30/min` | `{ type, id?, payload? }` (`24` Zod actions) | `200` · `400` · `401` · `429` |
| `GET`/`POST` | `/api/remind` | `ira_session` or `BRIDGE_SECRET` | `30/min` | `{ reminderId?, secret? }` | `200 { firedCount, fired }` · `400` · `401` · `429` |
| `POST` | `/api/webhook` | `ira_session` or `BRIDGE_SECRET` | `30/min` | `webhookMessageSchema` | `200` `IraProcessResult` · `400` · `401` · `429` |

---

## 8. Security Controls

- **Secrets & config:** Boot-time `validateProductionEnv()` (`src/lib/env.ts`); zero `NEXT_PUBLIC_` secrets; fail-closed production `AUTH_SECRET` and `BRIDGE_SECRET` (`crypto.timingSafeEqual`).
- **Owner-only access:** WhatsApp worker enforces `fromMe === true`; Dashboard enforces `DASHBOARD_ALLOWED_EMAILS` allowlist + HMAC-SHA256 signed `HttpOnly` cookie.
- **Input & object safety:** Zod schemas on every API route, worker HTTP bridge route, and LLM JSON response; `isSafeRecordKey()` blocks `__proto__`/`constructor`/`prototype` pollution.
- **Scoped GitHub privacy:** `isGitHubAllowedInChat()` restricts private `introbotai/*` PR lookups and posts strictly to `TECH_TEAM_CHAT_ID` and owner Self-Chat.
- **HTTP headers (`vercel.json`):** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Strict-Transport-Security`, and `Content-Security-Policy`.

---

## 9. Error Handling, Reliability & Observability

| Failure Mode | System Behavior | Logged / Alerted |
|---|---|---|
| Invalid API/bridge input | `400` with Zod validation message; zero Redis side effects | Structured warn (`src/lib/logger.ts`) |
| OpenRouter `402`/`403` or timeout | 15-min provider cooldown + automatic free Groq fallback | Warn log + daily budget counter |
| Upstash Redis REST timeout (`> 6s`) | Request aborts cleanly; in-memory L1 cache prevents crashes | Error log + `/api/health` returns `503` |
| Baileys disconnect / `440` replaced | Exponential backoff (`computeReconnectDelayMs`) or 60s pause on `440`; `401` clears session via `SCAN` | Worker stdout + Redis `workerStatus` |
| Unresponsive socket (`> 15m`) | Watchdog sends `unavailable` presence probe; forces clean reconnect on failure | Watchdog warn log |

---

## 10. Performance Budgets & Scale Ceilings

| Parameter / Limit | Current Configured Value | What Breaks at 10x / 100x Load | Next Scaling Step |
|---|---|---|---|
| Upstash Redis monthly commands | ~80K–110K / 500K free limit | Exceeds free tier around ~1,500 active msgs/day + heavy polling | Upgrade to Upstash pay-as-you-go or self-hosted Redis TCP |
| Worker memory footprint | ~150–250 MB RAM (`512 MB` Render free tier) | Large media buffers or >1,000 chats in RAM cache | Evict oldest `chatHistoryRam` entries with LRU cap |
| GitHub PR polling | `~150` req/hr (`5,000`/hr auth limit) | 100+ open PRs would approach secondary rate limits | Switch from 2-min polling to signed GitHub Webhooks |
| WhatsApp outbound rate | `5/min`, `35/hr`, `150/day` | WhatsApp account risk if caps raised aggressively | Keep strict owner-only caps; never use for bulk broadcasts |

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square&logo=linkedin&logoColor=white" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
