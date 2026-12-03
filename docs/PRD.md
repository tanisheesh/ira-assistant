# Ira — Product Requirements Document

| Field | Value |
|---|---|
| **Status** | Live |
| **Owner** | Tanish Poddar |
| **Live URL** | [https://ira.tanisheesh.in](https://ira.tanisheesh.in) |
| **One-liner** | Owner-only 24/7 WhatsApp AI assistant with split-brain Claude Haiku + Groq intelligence, Whisper voice notes, vision, long-term memory, Zero-Trace delete sync, and 6-layer anti-ban protection. |

---

## 1. Problem & Quantified Impact

Managing reminders, follow-ups, split expenses, voice notes, engineering PR review posts, and chat context across dozens of active WhatsApp DMs and groups requires constant manual copy-pasting, context switching, and memory overhead. Generic WhatsApp bots either respond to strangers (high spam/ban risk), rely on slow/expensive single-model calls, lose session state across deploys, or retain deleted private conversations indefinitely.

| Dimension | Before (Manual / Generic Bot) | After (Ira) |
|---|---|---|
| PR review announcement in Tech Team | Manual repo/title/URL/mention copy-paste (1–2 min/PR) | Autonomous `< 2 min` reviewer-detect & formatted `@mention` post |
| Voice note triage (2–5 min audios) | Manual playback in noisy contexts | Automatic Groq Whisper transcription + crisp summary on `"ira"` |
| Follow-up reminders & missed pings | Forgotten follow-ups or awkward manual double-pings | Scheduled reminders + Follow-Up Radar auto-cancel on reply |
| Deleted chat privacy | Retained permanently in bot logs/DB | Real-time Zero-Trace sync across Delete, Revoke, Clear, and Delete Chat |
| Monthly hosting + AI operating cost | $20–$50/mo VPS + unthrottled LLM bills | Free-tier Vercel/Render/Upstash + hard-capped `45/day` paid LLM budget |

---

## 2. Goals (MVP & Current Production Release)

1. **Strict owner-only execution:** Trigger commands exclusively on `fromMe === true` messages; never allow non-owners to invoke tools or trigger replies.
2. **Low-latency split-brain intelligence:** Route actions, voice transcription, and background memory on free Groq while reserving OpenRouter Claude Haiku 4.5 for final replies and vision under a hard Redis daily cap (`AI_DAILY_PAID_LIMIT=45`).
3. **Zero-ban WhatsApp reliability:** Enforce Redis-persisted send caps (`5/min`, `35/hr`, `150/day`, `4s` per-chat cooldown), authentic Ubuntu Chrome fingerprint, `markOnlineOnConnect: false`, and a `25s` distributed single-instance worker lock.
4. **Real-time Zero-Trace privacy:** Mirror WhatsApp message deletions, revokes, Clear Chat, and Delete Chat events into Redis (tombstoned, CAS-safe across Vercel and the worker) across `@lid` / `@s.whatsapp.net` aliases.
5. **Verified hosted web console:** Live at `https://ira.tanisheesh.in` passing `311` Vitest unit/integration tests and `36` Playwright + WCAG 2.1 AA checks (every page and dashboard tab) across `375px` and `1280px`.

---

## 3. Non-Goals (Explicit Scope Cuts)

- **Multi-tenant SaaS accounts & billing** — Ira is intentionally single-owner (`DASHBOARD_ALLOWED_EMAILS` allowlist) to eliminate cross-tenant data-leak surface; revisit only if packaging a hosted multi-user product.
- **Auto-replying to unknown strangers or unsolicited group chatter** — Violates anti-ban discipline and owner-only design; Focus Mode away-replies are strictly limited to saved phonebook contacts with a 12-hour cooldown.
- **Unbounded raw chat archival** — Intentionally capped at 60 messages/chat and 50 live-feed items to stay within Upstash Redis free-tier memory and uphold data minimization.

---

## 4. Users & Personas

**Primary:** Tanish Poddar — using Ira daily across WhatsApp DMs, engineering/college groups, Self-Chat, and the Web Command Center.

**Secondary:** Technical reviewers and self-hosters inspecting the architecture, public OpenAPI docs (`/api-docs`), and security/testing standards.

---

## 5. User Stories & Acceptance Criteria

### Story 1 — Owner Sign-In & Command Center Access
*As the owner, I want passwordless allowlisted Email OTP sign-in so only I can view telemetry, dossiers, and controls.*
- **Given** an allowlisted email in `DASHBOARD_ALLOWED_EMAILS`, **When** I request and submit the 6-digit OTP within 10 minutes, **Then** `/api/auth/verify-otp` issues an `HttpOnly`, `Secure`, `SameSite=Lax` HMAC-SHA256 cookie (`ira_session`, 30-day TTL) and loads the dashboard (`200`).
- **Given** a non-allowlisted email or wrong OTP, **When** submitted to `/api/auth/request-otp` or `/api/auth/verify-otp`, **Then** the route fails closed with `401`/`403` and enforces fixed-window IP rate limits (`429`).

### Story 2 — Contextual WhatsApp Reply & Tool Execution
*As the owner, I want to type `"ira"` (bare or with instructions) in any chat so Ira responds in context or executes reminders, tasks, splits, and PR checks.*
- **Given** a `fromMe === true` message invoking `"ira"` in an active chat, **When** processed by `processIncomingMessage()`, **Then** Ira reads native timestamped history turns, respects per-chat tone/relationship hints, formats in WhatsApp Markdown, appends `> Message from Ira, Tanish's Assistant`, and replies within anti-ban velocity bounds.
- **Given** a message from someone else (`fromMe === false`), **When** received by the worker, **Then** Ira records history passively (and checks Follow-Up Radar / Focus Mode) but **never** triggers AI command execution (`triggered: false`).

### Story 3 — Scoped Introbot GitHub PR Automation
*As an engineer, I want new PR reviewer assignments and swaps in `org:introbotai` posted automatically to `INT: Introbot Tech Team` with clickable mentions, plus private review/CI pings.*
- **Given** an open non-draft PR authored by `GITHUB_USERNAME` in `org:introbotai` with a newly assigned, swapped, or re-requested human reviewer, **When** the 2-minute PR watcher polls, **Then** Ira posts the exact `*REQUEST FOR PR REVIEW*` template with clickable `@reviewer` mentions to `TECH_TEAM_CHAT_ID` once (Redis mutex lock).
- **Given** a `github_prs` or `pr review` command run outside `TECH_TEAM_CHAT_ID` and Self-Chat, **When** evaluated by `isGitHubAllowedInChat()`, **Then** Ira blocks disclosure with a privacy guard message.

### Story 4 — Zero-Trace Deletion Sync
*As the owner, I want deleted messages, cleared chats, and deleted chats on WhatsApp to disappear from Ira automatically.*
- **Given** a deleted/revoked message, Clear Chat, or Delete Chat action on WhatsApp, **When** Baileys emits `messages.delete`, `messages.update` (`REVOKE`), `clearChatAction`, or `chats.delete`, **Then** the worker purges matching entries from Upstash Redis and writes a 15-minute tombstone across linked `@lid` and `@s.whatsapp.net` JIDs.

### Story 5 — Deaf-Socket Self-Recovery
*As the owner, I want Ira to notice when WhatsApp is connected but nothing arrives, and fix it without me watching logs.*
- **Given** the socket is open and, during active hours, no message has decoded for `45` minutes or `≥ 5` messages failed to decrypt within `10` minutes, **When** the 60s watchdog runs, **Then** the worker recreates the socket.
- **Given** it is still deaf after the recreate, **When** the next check runs, **Then** Ira sends a Self-Chat + push alert and restarts the worker; **And** after `3` restarts in `6h` it stops restarting, sets `needsRelink`, and the dashboard asks for a relink.

### Story 6 — Ask Ira Web Console & Push Alerts
*As the owner, I want to talk to Ira from the dashboard and get reminders on my phone even when WhatsApp is closed.*
- **Given** a signed-in owner, **When** they send a message in Ask Ira, **Then** the reply appears in the same thread, survives reloads without duplicates, and nothing is sent to WhatsApp.
- **Given** push is enabled on a device, **When** a reminder fires or the watchdog alerts, **Then** that device receives a Web Push notification; **And** a failed status check shows an error with Retry instead of a setup hint.

---

## 6. Functional Requirements

### 6.1 Auth, Session & Bridge Security
- Owner OTP codes are 6 digits, hashed in Redis with a 10-minute TTL and max verification attempts.
- Worker HTTP bridge routes (`POST /send`, `/sync-contacts`, `/heal-dossiers`, `/relink-full-sync`, `/disconnect-whatsapp`, `/heal-session`) fail closed with `401` unless `x-bridge-secret` or `Authorization: Bearer` matches `BRIDGE_SECRET` via `crypto.timingSafeEqual`.

### 6.2 Core Assistant Engine
- Split-brain routing: bare `"ira"` skips Stage-1 (`0ms`, `₹0`); non-bare commands route on free Groq (`openai/gpt-oss-20b`, Zod-validated via `iraRouterSchema`); final chat replies and vision use OpenRouter (`anthropic/claude-haiku-4.5`) with deterministic fallback to free Groq (`openai/gpt-oss-120b`).
- Instant deterministic fast-paths for `/status`, `/help`, `/morning brief`, `/hisaab`, `/list tasks`, `pr review`, and `forget chat` (zero LLM spend).
- Media support: Groq `whisper-large-v3-turbo` transcription for live/quoted voice notes and OpenRouter multimodal vision for photos/screenshots.

### 6.3 Dashboard UI & 4-State Contract
- Obsidian dark-only UI (`#09090B` canvas, `#E8925A` accent) with single native page scroll, visibility-aware polling (15s snapshot, 4s Ask Ira history, 2s status during QR; pauses when `document.hidden === true`), `DashboardSkeleton` loading state, `EmptyState` views, `ErrorBanner` retry state, `ToastBanner` confirmations, and `ActionDialog` modal workflows.
- Controls: Overview quick runner, Chats directory with inline dossier/tone editor & `Wipe trace`, Reminders/Tasks/Splits manager with target WhatsApp chat picker, Memory Vault with `.txt` export importer & compactor, and Settings with Voice DNA, Pause/Focus switches, Morning Brief time picker (`HH:MM IST`), and JSON backup download (`GET /api/dashboard?export=backup`).

---

## 7. Edge-Case & Failure Behavior Matrix

| Scenario | Expected System Behavior | User Feedback / Status |
|---|---|---|
| Empty / newly connected workspace | Render guided `EmptyState` cards; zero fake telemetry | Actionable CTA in UI |
| Invalid or oversized API/bridge payload | Rejected at Zod schema boundary before Redis writes | `400` with concise issue message |
| Unauthenticated dashboard or bridge call | Fail closed before reading any store key | `401 Unauthorized` |
| Rapid WhatsApp reconnect / container deploy | Close Baileys socket + 350ms settle + `flushAuthWrites()` + outbox/contacts flush + release `25s` lock | Zero `Bad MAC` / `< 3s` handoff |
| OpenRouter 402/429 or daily `45/day` cap reached | 15-min provider cooldown + automatic fallback to free Groq `gpt-oss-120b` | Seamless reply without outage |
| WhatsApp `fromMe` phone message arrives as `append` | Fresh post-connect `fromMe` appends (`< 60s`) treated as live; older replays blocked | Instant reply, zero catch-up spam |
| Duplicate submit or retried request | Reminder fire uses a `SET NX` lock, Ira replies are re-keyed to the WhatsApp id (`:reply`), and the web client dedupes by `messageId` | Exactly one reminder / reply |
| Connected but deaf WhatsApp socket | Watchdog ladder: recreate → alert + restart → alert-only after 3 restarts in 6h | Self-Chat + push alert; dashboard *Relink needed* |
| Redis outage during a Signal key write | Strict auth store throws and retries; it never treats keys as missing or overwrites creds | `/health` `authStore.writeFailures` rises; no forced relink |
| WhatsApp `401` / `405` / `440` disconnect | `401`: clear auth and show a fresh QR · `405`: handshake rejected, logged · `440`: another worker holds the session, standby | QR in Settings / log entry / standby status |
| Mobile viewport (`375px`) | Responsive single-column flow + bottom mobile nav, zero horizontal scroll | `scrollWidth <= innerWidth` |

---

## 8. Non-Functional Requirements & Budgets

- **Latency:** Non-LLM API routes `< 300ms` p95; Upstash Redis REST timeout hard-capped at `6,000ms`; OpenRouter timeout `14,000ms`; Groq Whisper timeout `20,000ms`; Vercel serverless `maxDuration: 30s`.
- **Security:** Zod validation on 100% of API/bridge/LLM JSON boundaries, server-only secrets, timing-safe bridge auth, prototype-pollution key guards (`isSafeRecordKey`), fixed-window IP rate limits (`INCR` + `EXPIRE`), and CSP + 5 security headers.
- **Cost & Spend Ceiling:** Hard daily Redis cap `AI_DAILY_PAID_LIMIT=45` on paid OpenRouter calls; background routing/memory/dossiers/Whisper pinned to free Groq; contact book cached 5 minutes + dashboard polling paused on hidden tabs.
- **Reliability:** Atomic Redis `SET NX EX` locks for worker ownership (`25s`), reminder dispatch (`60s`), focus expiry (`300s`), and PR auto-posts (`90s`); public `GET /api/health` (`200`/`503`, `Cache-Control: no-store`).
- **Accessibility:** WCAG 2.1 Level AA verified in CI via `@axe-core/playwright` (`0` critical/serious violations).

---

## 9. Unit Economics & Quota Budget

| Resource | Free-Tier / Plan Limit | Estimated Usage (Typical Personal Load) | Headroom / Scaling Note |
|---|---|---|---|
| Web Hosting (Vercel `bom1`) | Hobby free tier (100 GB-hrs) | `< 1%` monthly quota | Docs-only commits skip rebuilds (`IgnoreDocsOnlyBuilds`) |
| 24/7 Worker (Render Singapore) | 750 free instance hrs/mo | ~720 hrs/mo (1 service) | Kept warm via Upstash QStash `*/10 * * * *` `/health` ping |
| Persistence (Upstash Redis `ap-south-1`) | 500K commands/mo | ~60K–110K commands/mo | 5m contact cache + 12s worker outbox flush + hidden-tab pause |
| Primary Replies (OpenRouter Haiku 4.5) | Prepaid credit + `45/day` cap | ~10–35 calls/day (`~$0.02–$0.05/day`) | Bare `"ira"` skips Stage-1; auto-falls back to free Groq at cap |
| Routing, Memory & Whisper (Groq) | Free tier RPM/RPD | ~50–150 calls/day (`$0/mo`) | `gpt-oss-20b` fast router + `whisper-large-v3-turbo` audio |

---

## 10. Success Metrics & Instrumentation

| Metric | Target | How Measured |
|---|---|---|
| Live uptime & worker connectivity | `connected=true`, `hasWorkerLock=true` | `GET /api/health` + Render `/health` + footer / dashboard sidebar status dot |
| Automated regression gates | `0` lint/type/test/a11y/CodeQL/secret alerts | GitHub Actions (`CI`, `CodeQL`, `Secret Scan`) |
| Reply latency (conversational turn) | `< 3s` typical end-to-end | Activity log `latencyMs` telemetry |
| Paid AI budget compliance | `<= 45` paid calls/day | Redis `ira:ai:paid:count:YYYY-MM-DD` counter on Overview |

---

## 11. Risks, Assumptions & Open Questions

| Item | Impact | Mitigation / Status |
|---|---|---|
| **Unofficial WhatsApp Web protocol (Baileys)** | High | 6-layer Anti-Ban Shield (velocity caps, human typing jitter, `markOnlineOnConnect: false`, 24h group cache, conditional history sync) |
| **Render free-tier spin-down after 15m idle** | Medium | Upstash QStash cron schedule (`*/10 * * * *`) pings `/health` continuously |
| **LLM hallucination on ambiguous banter** | Medium | Timestamped native turns, `temp=0.65`, strict grounding & hard loyalty rules, anti-speculation dossier prompt |

---

## 12. Future Roadmap

- **Persistent Redis TCP client in worker** — Replace REST fetch calls inside the Render worker with a persistent TCP client if daily volume scales past 50K messages/day.
- **Per-chat Incognito / Do-Not-Record allowlist** — Optional list of JIDs excluded entirely from Redis message caching and live stream.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
