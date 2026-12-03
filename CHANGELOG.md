# Changelog

All notable changes to **Ira** are documented here.

This format is based on [Keep a Changelog](https://keepachangelog.com), and releases follow [Semantic Versioning](https://semver.org).

---

## [Unreleased]

---

## [2.1.0] — 2026-12-04

### ✨ Added
- Private dashboard shows credits and live system status in the sidebar footer (and at the bottom of Settings on mobile); the full site footer stays on public pages only
- Grounded Privacy Policy (`/privacy`), Terms of Use (`/terms`), real HTTP `404` (`not-found.tsx`), error boundary (`error.tsx`), `/sitemap.xml`, `/llms.txt`, `/indexnow-key.txt`, and AI-crawler-friendly `/robots.txt`
- Full `setup-toolkit` documentation suite (`AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `ACCESSIBILITY.md`, `CHANGELOG.md`, and `docs/`) plus GitHub Sponsors (`FUNDING.yml`), PR template, and automated `seo-ping.yml` workflow
- **GitHub Q&A:** free-form GitHub questions (CI status, reviewers, review requests, PR summaries, commits, issues) answered from live org data via a typed GitHub tool and the grounded writer; fuzzy repo names, PR links, and repo lookup for a bare `#266`
- **Multi-topic focus:** Ira answers exactly the topic you swipe-quote, name, or nudge ("isko bata", "goa wala bata", follow-ups to her own answer) in chats with several parallel conversations, and quotes the focused message in her reply
- `GET /api/dashboard?view=status` lightweight connection status for QR polling
- **Receive watchdog:** detects a connected-but-deaf WhatsApp socket and recovers on its own (socket recreate → Self-Chat/push alert + worker restart → "relink needed" after 3 restarts in 6h); dashboard System Pulse shows "Last Received" and a warning
- Worker `/health` reports receive counters, undecryptable-message reasons and auth-store failures; authenticated `POST /heal-session` for manual Signal repair
- Dashboard skeletons while data loads, a retryable error state when it fails, and error toasts with **Retry** for every failed action
- Daily `repo-traffic.yml` snapshot (views + 14-day visitors) feeding the README Live stats badges; AI PR review workflow synced with the toolkit (newer default models, overrides)

### 🎊 Improved
- Action dialog traps focus, returns it to the opener and labels its prompt input; toggles and filter chips expose `aria-pressed`; System Pulse bars are `progressbar`s; the chat `.txt` import is a real button; touch targets are at least 40px on mobile; task and memory forms are disabled while saving

### 🐛 Fixed
- `/privacy` and `/terms` share their own title, description, URL and social card instead of the homepage's; the privacy policy now states the 30-day session, Google Gemini, Web Push subscriptions and encrypted WhatsApp session keys
- `/api-docs` has its own description, canonical URL, social tags and a no-JS fallback; the Scalar bundle is pinned to a reviewed version; robots.txt lets crawlers read `/api/openapi.json` and `/api/health`, which `/llms.txt` links to
- OpenAPI documents every route, error envelope and status code; request bodies are generated from the route Zod schemas and a contract test keeps routes and spec in sync
- Worker `/health` returns `status` + `checks` and is never cached; the web health check clears its Redis timeout
- **Ask Ira chat smoothness:** sending no longer trims the top of the thread mid-scroll (layout jump), quiet polls no longer re-render the thread, opening the tab jumps straight to the newest message, and new replies only pull the view down when you are already at the end
- WhatsApp worker no longer silently stops receiving: upgraded to Baileys 7.0.0 (LID addressing, retry receipts via `getMessage`, automatic session recreation), Signal auth store now fails loudly instead of overwriting sessions/creds on Redis errors, and the destructive automatic "Bad MAC" session eviction is removed
- Ask Ira chat no longer loses and re-shows messages on refresh: Redis is the single source of truth (Lua compare-and-swap, worker outbox, stable message ids, id-based client merge, proper loading/error states)
- Dashboard "Wipe trace" can no longer be resurrected by the worker (Zero-Trace tombstones); dashboard dossier edits survive worker flushes
- Focus Mode expiry digest is no longer swallowed by dashboard polling; worker lock renew/release are atomic
- Third-party chats never get a generic filler reply when every LLM fails (owner gets a Self-Chat note instead)
- GitHub fast path no longer hijacks reminders/tasks mentioning PRs; refusals no longer name the private team group; failures explain token/SSO/rate-limit causes
- Renovate (`Yantra [bot]`) runs again: the workflow pinned a non-existent `renovatebot/github-action@v46`, now `v48.0.1`
- PR Labeler runs on `pull_request` (GitHub now blocks `pull_request_target` on public repos by default); dependency auto-merge falls back to GitHub auto-merge while the required CodeQL check is still running
- Dashboard no longer shows placeholder numbers or names: anti-ban caps, cooldown, time zone, focus end time, model, owner and worker lock come from the live config, and the overview "Live" dot follows the real connection state
- Success toasts, form resets and drawer closes only happen when the action actually succeeded; firing a reminder checks the response
- Push notification card distinguishes "checking", network errors (with Retry) and missing server keys
- Ask Ira stays pinned to the newest reply when older history merges in after a send
- Dashboard polling reduced to fit the Upstash free tier; Sync button and mobile navigation accessible names (WCAG 2.5.3)

### 🔒 Security
- Dependency Review denies GPL-3.0-incompatible licenses (SSPL, BUSL, Elastic, CDDL, EPL-1.0, MS-PL, CC-BY-NC*) in addition to GPL-2.0-only
- Patched `ws` to 8.23.1 (Baileys socket: unbounded pong replies could exhaust memory) and `cross-spawn` to 7.1.x (dev-only eslint chain: Windows batch-file command injection) via pnpm overrides
- Test Upstash fake matches its host by exact origin and never echoes error stack traces (CodeQL)
- Worker `Dockerfile` copies `pnpm-workspace.yaml`, so the frozen install no longer fails on the recorded overrides and actually applies the patched versions
- Content Security Policy adds `object-src 'none'`, `form-action 'self'` and `upgrade-insecure-requests`, drops the blanket `https:` from `connect-src` on app pages, and sends `Cross-Origin-Opener-Policy: same-origin`
- QStash reminder callbacks are verified by their `Upstash-Signature` (current + next signing keys); the bridge secret no longer travels in any request body, and `/api/remind` + `/api/webhook` authenticate before parsing JSON
- Production requires a dedicated `AUTH_SECRET` (sessions are never signed with the shared `BRIDGE_SECRET`); the web app validates its env contract at boot (`instrumentation.ts`)
- Logout revokes the session token server-side, so a copied cookie stops working
- Every dashboard action has its own Zod schema with length/range limits; dashboard GET queries are validated and rate limited (export 5/min), and the reminder sweep `GET /api/remind` is rate limited
- Login no longer reveals whether an email is allowlisted, and SMTP failures return a generic message
- Web Push only delivers to the real browser push services (SSRF guard); GitHub pagination only follows `api.github.com` links
- Rate limits key on the platform-set client IP (`x-vercel-forwarded-for` / `x-real-ip`) before `x-forwarded-for`
- Paid AI budget is reserved per billed model attempt, output tokens are capped, and dashboard AI actions run under a 25s deadline; image captions and quoted messages are delimited as untrusted prompt data
- WhatsApp creds and Signal keys are encrypted at rest in Redis (AES-256-GCM `enc:v1:` values with `WA_AUTH_ENC_KEY`, bound to their storage key); legacy plaintext is migrated in place with a compare-and-swap pass, and a missing or wrong key fails closed instead of overwriting creds; worker `/health` reports `authStore.encrypted`
- Worker logs go through the sanitizing logger without owner JIDs, chat names, reminder text or voice-note previews; the worker image runs as the non-root `node` user; `X-Powered-By` is off; `.gitignore` ignores every `.env*` except `.env.example`

### ♻️ Changed
- WhatsApp worker split into focused `src/worker/*` modules (connection, receive watchdog, send dispatcher, bridge handlers, shutdown) and runs as ESM on Node 20+
- Oversized modules split under 300 lines (contacts, mentions, AI providers, anti-ban, memory, persona, dashboard tabs, login gate) with shared primitives (`regex`, `jid`, `native-picker`, `otp-input`, `select-options`, `dashboard-heal`); `DashboardState` is derived from the snapshot loader so it cannot drift
- Dashboard colours are Tailwind theme tokens (`canvas`, `panel`, `surface`, `ink`, `accent`, ...), Lucide icons use a 1.75 stroke, and fonts are self-hosted with `next/font/local`

### 👆 Dependencies
- `@whiskeysockets/baileys` 7.0.0; `ws` 8.23.1 and `cross-spawn` 7.1.x via pnpm overrides

---

## [2.0.0] — 2026-11-29

### ✨ Added
- **Zero-Trace Privacy Sync:** Real-time sync for WhatsApp Delete-for-Me, Delete-for-Everyone (`REVOKE`), Clear Chat (`clearChatAction`), Delete Chat (`chats.delete`), and Ira's own sent replies across linked `@lid` / `@s.whatsapp.net` aliases, plus 1-click Dashboard `Wipe trace` and WhatsApp `ira forget chat`
- **Scoped GitHub PR Engine:** Autonomous 2-minute watcher for `introbotai/*` PR reviewer assignments, reviewer swaps, and re-requests with clickable `@reviewer` mentions in `INT: Introbot Tech Team`, plus private Self-Chat pings on `APPROVED`, `CHANGES_REQUESTED`, and CI failures
- **Split-Brain Conversational Engine:** OpenRouter (`anthropic/claude-haiku-4.5`) + free Groq (`openai/gpt-oss-20b` / `120b` + `whisper-large-v3-turbo`), relative time & elapsed-gap context, deterministic anti-repeat/quality guard, hard loyalty & addressee clarity, WhatsApp Markdown normalization, and instant command fast-paths
- **Obsidian Web Command Center:** Dark-only UI with compressed studio WebP portraits (`-94%` payload), single-scroll Chats directory, toast feedback, target WhatsApp chat picker on manual reminders, Morning Brief time picker, JSON backup export, and Focus Mode auto-expiry missed-ping digests
- **Observability & API Docs:** Live `GET /api/health` contract, OpenAPI 3.1 spec (`/api/openapi.json`), Scalar `/api-docs` viewer, and dynamic `<SiteFooter />`

### 🎊 Improved
- Eliminated Redis polling bandwidth bloat via 5-minute contact-book caching, visibility-aware 15s dashboard polling, and non-blocking `SCAN` session cleanup
- Pruned empty 0-message phantom chat stubs automatically on worker boot and stopped creating metadata entries for empty chats
- Persisted weekly memory compaction timestamp in Redis across worker restarts and added 60s `chatsMeta` refresh TTL for live Dashboard edits

### 🐛 Fixed
- Handled fresh post-connect `fromMe` WhatsApp `append` messages and protobuf `Long` timestamps so live owner commands are never silently dropped
- Closed Baileys socket cleanly with key-settle wait before `SIGTERM` exit to prevent Signal ratchet `Bad MAC` errors across redeploys
- Fixed 1st-person female Hindi verb sanitizer so 2nd/3rd-person male verbs are never misgendered, and stopped `extractSpeakerTargetBurst` behind Ira's last reply
- Routed `"remind him ..."` phrases without a future time/delay to conversational reply instead of creating unintended timers

### 🔒 Security
- Enforced fail-closed `BRIDGE_SECRET` (`crypto.timingSafeEqual`) and production `AUTH_SECRET`, allowlisted Email OTP login with HMAC-SHA256 HttpOnly sessions, Zod boundary validation, Upstash fixed-window IP rate limits, and CSP + 5 HTTP security headers
- Added Redis-persisted Anti-Ban velocity caps (`5/min`, `35/hr`, `150/day`, `4s` per-chat cooldown), 24h cached group hydration, conditional history sync, and saved-contacts-only Focus away replies

### ♻️ Changed
- Modularized core backend into `src/lib/store/` (`redis-core`, `chats-store`), `src/lib/ai/` (`budget`, `multimodal`), `src/lib/brain/` (`action-handlers`, `quality-guard`, `schemas`), `src/lib/history-txt-parser.ts`, and `src/worker/` (`group-sync`, `media-handler`, `http-bridge`, `message-extractor`)

### 💀 Removed
- Removed `three` and the 3D `.glb` mannequin in favor of compressed studio WebP portraits
- Unset the depleted `GEMINI_API_KEY` on production hosts; text replies use the OpenRouter → Groq fallback (Gemini stays optional for image/voice extraction)

---

[Unreleased]: https://github.com/tanisheesh/ira-assistant/compare/v2.1.0...HEAD
[2.1.0]: https://github.com/tanisheesh/ira-assistant/releases/tag/v2.1.0
[2.0.0]: https://github.com/tanisheesh/ira-assistant/commits/main/?until=2026-11-29

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
