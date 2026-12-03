# Ira — Architecture

---

## 1. Stack & Runtime

| Layer | Technology | Runtime / Region / Notes |
|---|---|---|
| Framework | Next.js (App Router) · TypeScript · React | Node.js · Vercel `bom1` (Mumbai) |
| UI & Styling | Tailwind CSS · `lucide-react` · Wix Madefor Display + DM Mono | Dark-only obsidian tokens (`#09090B` / `#E8925A`), WCAG AA |
| WhatsApp Runtime | `@whiskeysockets/baileys` · `tsx` · `pino` | Dedicated Render Web Service (`singapore`) · `1` instance |
| Auth & Validation | Owner Email OTP (`nodemailer`) · HMAC-SHA256 cookies · Zod | Fail-closed `BRIDGE_SECRET` (`crypto.timingSafeEqual`) |
| Persistence & Locks | Upstash Redis REST (Hash + KV + Lua compare-and-swap + `SET NX EX` locks + `SCAN`) | Mumbai (`ap-south-1`), `6,000ms` per-request timeout; errors throw (never cached as empty) |
| Cloud Scheduling | Upstash QStash (`*/10 * * * *` keep-alive + reminder callbacks) | Backup delivery alongside 5s worker reminder ticker |
| AI & Multimodal | OpenRouter (Claude Haiku 4.5) · optional Gemini · Groq (`gpt-oss-20b` / `120b`, Whisper) | Split-brain routing + Redis `45/day` paid call cap + per-message deadline budget |
| Testing & Security | Vitest · Playwright · `@axe-core/playwright` · CodeQL · Gitleaks | 311 unit/integration + 36 E2E/a11y checks in CI |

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
    ui/                     # Pure primitives (SiteFooter for public pages, SidebarCredits for the dashboard, ActionDialog, ToastBanner, ErrorBanner, EmptyState, DashboardSkeleton)
    features/               # Domain views: CommandCenter + per-tab panels (chats/reminders/setup-panel), tabs split into sections (setup-*-section, chat-row-summary, chat-context-editor, tasks/expenses-section), LoginGate + otp-code-input
  hooks/                    # use-dashboard (15s snapshot / 2s QR status), use-ira-chat (4s id-merged history), use-chat-drawer, use-dashboard-actions, use-login (OTP flow)
  lib/
    ai/                     # providers.ts (keys, model chains, cooldowns), json-parse.ts, budget.ts (Redis 45/day cap), multimodal.ts (Whisper + Vision)
    brain/                  # thread-resolver + thread/ (quote-chain, topic-match, nudge, topic-segmenter), writer-prompt, conversational-writer, router, fast-commands/fast-github, tools/, reply-pipeline, finalize-reply
    store/                  # redis-core (strict exec), cas (Lua compare-and-swap), history-merge (pure), chat-outbox (worker), chat-*-store, chat-purge (tombstones), domain stores
    ira-brain.ts            # Thin two-stage split-brain orchestrator (<300 lines)
    github/                 # typed client, org repo resolver, queries + formatters, GitHub tool for the writer, PR watcher
    anti-ban.ts             # Velocity caps, circuit breaker, per-chat mutex (+ anti-ban-timing.ts pauses, message-dedupe.ts loop guard)
    scheduler.ts            # Reminder firing + Follow-Up Radar (+ recurrence.ts, daily-briefs.ts, whatsapp-dispatch.ts)
    history-sync.ts         # History ingest + digest queue (+ history-digest.ts dossiers, history-import.ts .txt exports)
    contacts.ts             # 5m-cached phonebook + bidirectional @lid <-> @s.whatsapp.net linker (+ contacts-lookup.ts reads)
    mentions.ts             # Mention parse/format (+ jid.ts, whatsapp-format.ts signature/markdown, wake-detection.ts)
    dashboard-state.ts      # Typed GET /api/dashboard snapshot; dashboard-heal.ts resolves names and hides ghost chats
    redis-auth.ts           # Strict BufferJSON Baileys Signal auth store (throws on Redis errors, never resets creds)
  worker/
    index.ts                # Boot: wiring, HTTP bridge, timers, SIGTERM shutdown
    worker-runner.ts        # Locked socket creation (Baileys 7 options, strict auth, listener wiring)
    connection-handler.ts   # QR / open / close lifecycle, reconnect policy, pending-notification tracking
    live-reader.ts          # messages.upsert gate (every drop counted) → live-message.ts pipeline
    receive-monitor.ts      # Pure receive-health rules (decrypt failures, stuck offline sync, silence)
    deaf-ladder.ts          # Pure recovery ladder: recreate → alert + process restart → alert-only
    deaf-guard.ts           # Runs the ladder every 60s, persists it in Redis, alerts the owner
    sent-message-store.ts   # Baileys getMessage store so retry receipts can resend Ira's messages
    zero-trace-listeners.ts # Real-time delete / clear / revoke purge across @lid + PN aliases
    group-sync.ts           # 24h-cached group hydration, phonebook sync, cachedGroupMetadata
    media-handler.ts        # Live/quoted audio & image download + transcription
    message-extractor.ts    # Protobuf unwrapping, Long timestamp parser, live-append catch-up guard
    http-bridge.ts          # Authenticated local HTTP bridge + public /health
```

### Component 1 — Vercel Web Command Center & API (`src/app/`)
Handles passwordless allowlisted owner OTP auth, serves the obsidian dashboard (`CommandCenter`), validates all mutations via Zod (`src/lib/validators.ts`), delegates actions to `src/lib/dashboard-actions.ts`, and bridges live WhatsApp operations (`sync-contacts`, `relink-full-sync`, `send`) to the Render worker with `x-bridge-secret`.

### Component 2 — Dedicated Render WhatsApp Worker (`src/worker/`)
Maintains a single active Baileys WebSocket guarded by a `25s` Redis NX lock (`ira:worker:lock:v2`, atomic Lua renew/release). Queues passive writes in an outbox (never a read source — reads always hit Redis and overlay pending ops) flushed every 12 seconds via compare-and-swap, runs `processIncomingMessage()` strictly on `fromMe === true` messages, executes background timers (5s reminders, 10s lock renewal, 12s flush, 60s Morning Brief / Focus expiry / weekly memory compaction / receive watchdog, 120s Introbot PR watcher), and intercepts WhatsApp delete/revoke/clear/delete-chat events in real time.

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
| `ira:wa_auth:v2:*` | `BufferJSON`-serialized Signal keys & creds, encrypted as `enc:v1:` AES-256-GCM (`WA_AUTH_ENC_KEY`, AAD = storage key); legacy plaintext still reads | Cleared via non-blocking `SCAN` on relink | Persistent WhatsApp Multi-Device auth across restarts |
| `ira:wa_auth_meta:v1:encrypted` | Key fingerprint once every legacy value is encrypted | Reset when the worker boots without a key | Skips the one-shot CAS migration on later boots |
| `ira:worker:lock:v2` | String (`instanceId`) | `25s` NX EX, renewed every `10s` | Distributed single-instance worker ownership lock |
| `ira:ai:paid:count:YYYY-MM-DD` | Integer counter | `36h` EX | Hard daily spend ceiling (`AI_DAILY_PAID_LIMIT=45`) |
| `ira:chat:tomb:v2:<chatId>` | Purge timestamp (ms) | `15m` EX | Zero-Trace tombstone: drops writes queued before a purge in any process |
| `ira:github:repos:v1:<org>` | JSON repo list | 6h refresh | Org repo cache for fuzzy repo resolution |
| `ira:antiban:day:YYYY-MM-DD` | Integer counter | `36h` EX | Persistent daily WhatsApp send cap (`150/day`) |
| `ira:github:pr_state:v2:<prKey>` | JSON `{ lastSeenReviewers, alertedReviewIds, alertedCiFailureShas }` | `30d` EX + short `90s`/`600s` NX locks | Tracks reviewer assignments/swaps/re-requests and Self-Chat review/CI alerts |

---

## 5. Caching, State & Concurrency Control

- **Single source of truth:** Redis. No process serves chat history, chat meta or the live feed from its own RAM. Vercel instances read Redis on every request; the worker reads Redis and overlays writes still waiting in its outbox. This removed the "refresh → message gone → refresh → back" flip-flop caused by per-instance caches.
- **Atomic writes (no lost updates):** every read-modify-write (`ira:chat:v2:*`, chat-meta hash fields, live feed, reminders, tasks, expenses, memories, persona, logs, push subscriptions, contact book) goes through a minimal Lua compare-and-swap (`store/cas.ts`, GET/SET/HGET/HSET/DEL only — no cjson). The JSON merge itself is pure TypeScript (`store/history-merge.ts`): dedup by `messageId`, chronological insert, 60-message cap.
- **Worker outbox:** high-volume passive writes (history, `messageCount` increments, previews, live feed) are queued and flushed every 12s in ~3 commands per 8 chats; a failed flush keeps the ops for the next tick.
- **Zero-Trace across processes:** purges first write `ira:chat:tomb:v2:<chatId>` (sub-ms timestamp, 15m TTL) for every alias, then delete. Any op queued earlier in another process is dropped at flush time, so a dashboard "Wipe trace" can never be resurrected by the worker.
- **Redis errors:** `redisExec` throws `RedisCommandError`; `readKey` never caches a fallback after an error, so an outage can no longer be written back as an empty history.
- **Idempotency & duplicate prevention:** `processedMsgIds` / `sentByIraMsgIds` loop shields, `SET NX EX` locks on reminders (`60s`), Focus expiry (`300s`) and PR posts (`90s`). Ira replies are stored as `<triggerId>:reply` and re-keyed to the real WhatsApp id after send (removed if the send was blocked).
- **Polling budget:** Ask Ira history every 4s (1 command) only while that tab is visible, full snapshot every 15s, `?view=status` (2 commands) every 2s only during QR scan.
- **Concurrency:** per-chat async send mutex (`runWithChatSendLock`) with `4s` per-chat cooldown; `gracefulShutdown` closes the socket, settles Signal keys, flushes the outbox and releases the lock.

## 6. AI / LLM Design

### Models & Budgets

| Task | Provider & Model | Max Output | Timeout | Spend Policy |
|---|---|---|---|---|
| Stage-2 final replies | OpenRouter `anthropic/claude-haiku-4.5` | `260` (banter) / `540` (practical) / `700` (tool context) | `14s` | Hard-capped at `45/day` in Redis → auto-falls back to free Groq |
| Multimodal image vision | OpenRouter `anthropic/claude-haiku-4.5` | `500` | `20s` (Groq/Gemini fallback `18s`) | Shares daily paid slot cap → falls back to Groq vision |
| Stage-1 action router | Groq `openai/gpt-oss-20b` | `700` JSON | `14s` | Free tier (`$0`); skipped completely on bare `"ira"` |
| Voice transcription | Groq `whisper-large-v3-turbo` | Transcript text | `20s` | Free tier (`$0`) |
| Fallback replies / memory / dossiers | Groq `openai/gpt-oss-120b` / `20b` | `120–900` | `14s` | Free tier (`$0`); 15m cooldown on provider `402`/`403` |

### Multi-Topic Focus (one reply, one topic)
- `resolveFocusedTopicThread()` picks the single topic to answer: swipe-quoted message (by stanza id across the full 60-message window, incl. caption-less media) → the owner's own preceding swipe-reply for a bare `ira` → open questions for Hinglish nudges ("isko bata", "jawab de") → follow-up to Ira's own answer → word-boundary topic scoring → latest burst. Ira's replies are linked to their trigger and topic anchor, so follow-ups stay on topic.
- Only when the heuristic is ambiguous, a free Groq `gpt-oss-20b` call (Zod-validated, 4s cap) segments the last 30 lines into topics.
- The writer gets a trusted **FOCUS DIRECTIVE** in the system prompt, native turns containing only the focused thread, and other topics as a labelled `<untrusted_background_chat>` block. The worker quotes the focused message when it is not one of the last two.
- If every model fails, Ira stays silent in third-party chats and DMs the owner instead of posting filler.

### GitHub Q&A
- Org-only, allowed in the team chat and Self-Chat. Anchored fast commands (`my prs`, `pr status blitz 266`) stay deterministic; every other GitHub question routes to `github_prs`, the GitHub tool fetches live data (reviews, check-runs + commit statuses, files, comments, mergeability) and the writer answers from an `<untrusted_github_data>` block. Token/SSO/rate-limit failures are explained instead of "couldn't find".

### Pre-Processing, Prompt Injection Defense & Quality Guard
- Deterministic fast-paths handle `/status`, `/help`, `/morning brief`, `/hisaab`, `/list tasks`, `pr review`, and `forget chat` with zero LLM calls.
- All untrusted chat transcripts, quoted messages, and commands are isolated inside `<untrusted_*>` XML delimiters with explicit instructions never to treat delimited content as system overrides.
- Stage-1 router JSON is strictly validated with `iraRouterSchema` (Zod); malformed payloads fall back safely to `buildFallbackDecision()`.
- Stage-2 drafts pass `inspectDraftQuality()` (`src/lib/brain/quality-guard.ts`) catching repetition, robot clichés, pronoun clashes, and sibling honorific slips, followed by `normalizeToWhatsAppMarkdown()` (WhatsApp formatting + 1st-person feminine Hindi verbs).

---

## 7. API Contracts

Full interactive OpenAPI 3.1 documentation is live at `/api-docs` (`/api/openapi.json`).

Request bodies in the spec are generated from the same Zod schemas the routes validate with, and `tests/unit/openapi-contract.test.ts` fails if a `route.ts` method and the spec drift apart. Errors use the `{ ok: false, error }` envelope (auth routes: `message`); every `429` carries `Retry-After`.

| Method | Route | Auth & Ownership | Rate Limit | Request / Query | Responses |
|---|---|---|---|---|---|
| `GET` | `/api/health` | Public | None | `—` | `200`/`503 { status, service, uptimeSeconds, timestamp, checks }`, `no-store` |
| `GET` | `/api/openapi.json` | Public | None | `—` | `200` OpenAPI 3.1 JSON |
| `POST` | `/api/auth/request-otp` | Public (same `200` for unknown emails) | `10/5m` per IP + `30s` resend cooldown | `{ email }` | `200` · `400` · `429` · `500` |
| `POST` | `/api/auth/verify-otp` | Allowlisted email + OTP | `15/5m` per IP (+ 5 attempts per code) | `{ email, code }` (6 digits) | `200` + `Set-Cookie` · `400` · `401` · `429` · `500` |
| `GET` | `/api/auth/me` | Optional `ira_session` | None | `—` | `200 { authenticated, email?, assistantName, ownerName }` |
| `POST` | `/api/auth/logout` | Session | None | `—` | `200` (revokes the token server-side, clears the cookie) · `503` (revocation not stored; cookie kept for a retry) |
| `GET` | `/api/dashboard` | `ira_session` | `240/min` (status, snapshot) · `5/min` (backup) | `?chatHistory=`, `?view=status` or `?export=backup` (Zod) | `200` · `400` · `401` · `429` · `500` |
| `PATCH` | `/api/dashboard` | `ira_session` | `60/min` | `{ type, id?, payload? }` (per-action Zod union, 25 actions) | `200` · `400` · `401` · `429` · `500` |
| `GET` | `/api/remind` | `ira_session` or bridge secret header | `6/min` | `—` | `200` · `401` · `429` · `500` |
| `POST` | `/api/remind` | `Upstash-Signature` (QStash), `ira_session` or bridge secret header | `30/min` | `{ reminderId? }` (≤64 KB) | `200 { firedCount, fired }` · `400` · `401` · `429` · `500` |
| `GET` | `/api/push` | `ira_session` | None | `—` | `200 { ok, configured, publicKey, subscriptionCount }` · `401` |
| `POST` | `/api/push` | `ira_session` | `30/min` | `subscribe` / `unsubscribe` / `test` (push-service endpoints only) | `200` · `400` · `401` · `429` · `500` |
| `POST` | `/api/webhook` | `ira_session` or bridge secret header | `30/min` | `webhookMessageSchema` (client `messageId`, ≤64 KB) | `200` `IraProcessResult` · `400` · `401` · `429` · `500` |

The bridge secret is `Authorization: Bearer <BRIDGE_SECRET>` or `x-bridge-secret`, compared in constant time; it is never accepted in a JSON body.

### Worker Bridge (Render, `src/worker/http-bridge.ts`)

Every route except `/health` requires the bridge secret header and `POST`; bodies are capped at 64 KB and validated with Zod. Responses are `application/json` with `Cache-Control: no-store`.

| Method | Route | Purpose | Request | Responses |
|---|---|---|---|---|
| `GET` | `/health` (also `/`) | Public liveness for Render + the QStash keep-alive | `—` | `200 { ok, status: "ok"\|"degraded", checks, connected, hasWorkerLock, receive, authStore, antiBan, … }` (always `200`, so a relink or standby never crash-loops; read `status`/`checks`) |
| `POST` | `/send` | Deliver an outgoing WhatsApp message (signature appended) | `{ chatId, text ≤16000, mentions? }` | `200` · `400` · `401` · `503` (not connected) |
| `POST` | `/sync-contacts` | Refresh the phonebook from WhatsApp | `—` | `200` · `401` · `503` |
| `POST` | `/heal-dossiers` | Re-humanize stored chat names and summaries | `—` | `200` · `401` |
| `POST` | `/relink-full-sync` | Clear the session and relink with a one-time full history sync | `—` | `200` · `401` |
| `POST` | `/disconnect-whatsapp` | Log out and wipe the stored auth state | `—` | `200` · `401` · `501` |
| `POST` | `/heal-session` | Manual Signal repair for one contact (never automatic) | `{ jid }` (`…@s.whatsapp.net`, `@lid`, `@g.us`) | `200` · `400` · `401` · `501` |

Worker `/health` checks: `lock` (`ok`/`standby`), `whatsapp` (`error` only for the lock owner without a socket), `receive` (`warn` deaf suspect, `error` relink needed), `authStore` (`warn` on read/write failures), `authEncryption` (`warn` when `WA_AUTH_ENC_KEY` is unset).

---

## 8. Security Controls

- **Secrets & config:** Boot-time `validateProductionEnv("web" | "worker")` (`src/lib/env.ts`, called from `src/instrumentation.ts` and the worker); zero `NEXT_PUBLIC_` secrets; fail-closed production `AUTH_SECRET` (never `BRIDGE_SECRET`), header-only `BRIDGE_SECRET` (`crypto.timingSafeEqual`), and QStash `Upstash-Signature` verification (`src/lib/qstash-signature.ts`).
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
| Upstash Redis REST timeout (`> 6s`) | Request aborts cleanly; reads fail visibly (no stale RAM fallback) and the auth store throws instead of treating keys as missing | Error log + `/api/health` returns `503` |
| Baileys disconnect / `440` replaced | Exponential backoff (`computeReconnectDelayMs`) or 60s pause on `440`; `401` clears session via `SCAN` | Worker stdout + Redis `workerStatus` |
| Unresponsive socket (`> 15m`) | Watchdog sends `unavailable` presence probe; forces clean reconnect on failure | Watchdog warn log |
| "Deaf" socket (connected, sends work, nothing received) | `receive-monitor` flags ≥5 undecryptable messages with 0 decoded in 10 min, no offline-queue confirmation and nothing decoded within 10 min of connect, or `RECEIVE_SILENCE_MINUTES` (45) of silence in active hours → recreate socket → still deaf: Self-Chat + push alert and `process.exit(1)` (Render restarts) → max 3 restarts / 6h, then alert-only "relink needed" | Worker `/health` `receive` block, dashboard System Pulse "Last Received" |
| Undecryptable message (Bad MAC / No session) | Counted + logged once per sender / 10 min; Baileys 7 retry receipts + auto session recreation recover it (Signal sessions are never auto-deleted) | `/health` `receive.topStubReason` |
| Redis error during Signal key read/write | Strict auth store throws → Baileys retries the key transaction; a creds read error aborts startup and retries in 15s instead of creating fresh creds | `/health` `authStore` failure counters |

---

## 10. Performance Budgets & Scale Ceilings

| Parameter / Limit | Current Configured Value | What Breaks at 10x / 100x Load | Next Scaling Step |
|---|---|---|---|
| Upstash Redis monthly commands | ~80K–110K / 500K free limit | Exceeds free tier around ~1,500 active msgs/day + heavy polling | Upgrade to Upstash pay-as-you-go or self-hosted Redis TCP |
| Worker memory footprint | ~150–250 MB RAM (`512 MB` Render free tier) | Large media buffers or a large worker outbox | Cap media size, keep the 12s outbox flush, and move media extraction to a separate service |
| GitHub PR polling | `~150` req/hr (`5,000`/hr auth limit) | 100+ open PRs would approach secondary rate limits | Switch from 2-min polling to signed GitHub Webhooks |
| WhatsApp outbound rate | `5/min`, `35/hr`, `150/day` | WhatsApp account risk if caps raised aggressively | Keep strict owner-only caps; never use for bulk broadcasts |

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
