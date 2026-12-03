# Ira — Agent Development Guidelines

Follow these rules strictly on every file you create or modify in **Ira** (`ira-assistant`).

---

## 1. File Organization & Architecture

- **File naming:** ALWAYS use `kebab-case` (`chat-history-store.ts`, `use-dashboard.ts`, `deaf-guard.ts`), except Next.js framework-required files (`page.tsx`, `layout.tsx`, `route.ts`, `not-found.tsx`, `error.tsx`, `robots.ts`, `sitemap.ts`).
- **File size limit:** Keep files focused and **under 300 lines**. When approaching 300 lines, split into cohesive modules (`src/components/ui/`, `src/components/features/`, `src/hooks/`, `src/lib/`, `src/worker/`).
- **Layered separation:**
  - `src/components/ui/` — pure, domain-agnostic UI primitives (`ActionDialog`, `DashboardSkeleton`, `TabSkeleton`, `EmptyState`, `ErrorBanner`, `SidebarCredits`, `SiteFooter`, `ToastBanner`). No domain business logic inside `ui/`.
  - `src/components/features/` — domain UI composed from `ui/` primitives.
  - `src/hooks/` — reusable client hooks (`use-dashboard.ts`, `use-dashboard-actions.ts`, `use-chat-drawer.ts`, `use-ira-chat.ts`, `use-login.ts`, `use-push-subscription.ts`, `use-system-health.ts`). Components never call `fetch` directly.
  - `src/lib/` — pure business logic, Zod schemas, Redis stores, split-brain AI clients, GitHub PR automation, scheduler, and anti-ban controls.
  - `src/worker/` — standalone Baileys WhatsApp runtime (ESM, Node ≥20): `worker-runner` / `connection-handler` / `reconnect`, receive pipeline (`live-message`, `live-reader`, `message-extractor`, `media-handler`), `send-dispatcher`, deaf-socket watchdog (`receive-monitor`, `deaf-ladder`, `deaf-guard`), `zero-trace-listeners`, `history-listener`, `group-sync`, `http-bridge` + `bridge-handlers`, and `shutdown`.
  - `src/app/` — thin Next.js App Router pages and API route handlers: validate input → call `src/lib/` → return response.
- **Reusability (Rule of Two):** Extract any repeated UI pattern, helper, or fetch logic used 2+ times into a shared primitive/module.
- **App Router only:** Never add routes under `pages/`. Always use `src/app/`.

---

## 2. Code Style & Strictness

- **No dead code or debug clutter:** Never leave unused imports, commented-out blocks, or stray debug statements. Use `src/lib/logger.ts` for structured operational logging.
- **Named exports at definition:** Prefer `export async function foo()` / `export function bar()` at definition point. Only use `export default` where Next.js requires it (`page.tsx`, `layout.tsx`, `robots.ts`, `sitemap.ts`, `not-found.tsx`, `error.tsx`, `next.config.mjs`).
- **Control flow & async:** Use `async/await` (no raw `.then()` chains or nested callbacks). Prefer early returns with `if/else` and lookup handler maps (`src/lib/brain/action-handlers.ts`, `src/lib/dashboard-actions.ts`) over sprawling `switch` blocks. Use `for...of` for async iteration.
- **Strict equality:** Always use `===` and `!==` (never `==` / `!=`).
- **Type safety:** NEVER use `@ts-ignore`, `@ts-expect-error`, or `@ts-nocheck`. Avoid `any` — use `unknown` + Zod/type-guard narrowing. Derive types from Zod schemas (`z.infer<typeof ...>`) instead of duplicating manual interfaces.
- **Error handling:** Let pure helpers throw descriptive `Error` instances. Catch explicitly at API, Redis, WhatsApp socket, LLM, and UI boundaries — NEVER leave silent `catch {}` blocks that hide real failures.
- **Directives first:** In Next.js/React files needing `"use client"` or `"use server"`, put the directive on **line 1** before any imports or comments.

---

## 3. Product & WhatsApp Domain Invariants

- **Strict owner-only execution:** Ira ONLY triggers on messages where `fromMe === true`. Never relax this gate or allow third parties to invoke tools.
- **Mandatory signature footer:** Every outgoing WhatsApp reply must end with `> Message from Ira, Tanish's Assistant` via `appendAssistantSignature()`.
- **Anti-ban invariants:** Never change `getAuthenticBrowserTuple()` away from `["Ubuntu", "Chrome", "22.04.4"]`, never enable `markOnlineOnConnect: true`, and never re-enable `syncFullHistory: true` on routine reconnects. Keep accepting non-FULL history notifications (`shouldSyncHistoryMessage`): Baileys 7 needs them for LID ↔ phone-number session mappings.
- **Signal session safety (ADR-07):** The Redis auth store is strict: a Redis error throws, it never reads as "missing" and never overwrites creds or keys. Values stay encrypted at rest (`enc:v1:`, `WA_AUTH_ENC_KEY`). Never add automatic Signal session eviction; repair is manual via the authenticated worker `POST /heal-session`.
- **Zero-Trace privacy sync:** Every delete/revoke/clear/delete-chat handler must purge Redis chat history, chat meta and live feed through the CAS store (`purgeChatFromStore`) across linked `@lid` + `@s.whatsapp.net` aliases and write the per-chat tombstone (`ira:chat:tomb:*`, 15 min) so no process can re-insert purged messages. Never add an in-process RAM cache as a read source.
- **WhatsApp formatting & persona:** Use WhatsApp Markdown (`*bold*`, `_italic_`, `~strike~`, `` `code` ``, `• ` bullets) — never `**bold**` or `##` headings. Use Latin script only (English or Roman Hinglish, never Devanagari) and feminine 1st-person Hindi verbs without misgendering 2nd/3rd-person male verbs.

---

## 4. UI Craft & Anti-AI-Slop Rules

- **Banned clichés:** No generic purple/indigo/pink linear gradients, neon glow shadows, rainbow badge walls, cookie-cutter 3-column feature grids, emoji-prefixed headings, hype copy, hardcoded fake stats, or `window.alert()` / `window.confirm()`.
- **Design discipline:** Dark-only obsidian palette (`#09090B` canvas, `#141417` cards, `#E8925A` warm copper accent, `1px` subtle borders), consistent `lucide-react` icons, `tabular-nums` on telemetry counters, and single native page scroll.
- **Mandatory 4 states:** Every async view must handle **Loading** (`DashboardSkeleton` / `TabSkeleton`), **Empty** (`EmptyState`, with a next action where one exists), **Error** (`ErrorBanner` or an error `ToastBanner` with Retry), and **Populated**. Never render placeholder numbers or names for missing data: show `—` or the real configured value.
- **Hosted shell & SEO:** Keep `<SiteFooter />` on public pages (the private dashboard shows the same credits and live status in `<SidebarCredits />`) (`© <currentYear> | Tanish Poddar — crafted with ❤`, live `/api/health` status, `API Docs`, `Privacy`, `Terms`, `♥ Sponsor`, `Buy Me a Coffee`), real HTTP `404` (`src/app/not-found.tsx`), `src/app/error.tsx`, `/privacy`, `/terms`, `robots.ts` (allowing Googlebot + AI crawlers), `sitemap.ts`, `/llms.txt`, `/indexnow-key.txt`, and grounded JSON-LD without fake ratings.
- **Accessibility & responsiveness:** Semantic HTML, visible `focus-visible` rings, WCAG 2.1 AA contrast, zero horizontal overflow at `375px` and `1280px`.

---

## 5. Security & Service Contract Rules

- **Boundary validation:** Validate every API body, query, webhook, and worker bridge payload with Zod (`src/lib/validators.ts`, `src/worker/http-bridge.ts`) before touching Redis or business logic.
- **Webhooks & SSRF:** Verify QStash callbacks by their `Upstash-Signature` (HMAC-SHA256 over the raw body, current + next signing keys) and accept the bridge secret only in headers, never in a body. Outbound URLs must be HTTPS on an allowlisted host (browser push services, `api.github.com` pagination); block private, loopback and link-local targets.
- **Fail-closed auth:** Require an authenticated owner session cookie (`ira_session`) or constant-time verified `BRIDGE_SECRET` (`crypto.timingSafeEqual`) on every private API and worker route. Never weaken fail-closed production guards.
- **Health & OpenAPI docs:** Keep `GET /api/health` returning `200`/`503` with `Cache-Control: no-store` and keep `src/app/api/openapi.json/route.ts` synced whenever routes change.
- **Secrets isolation:** Never expose server keys via `NEXT_PUBLIC_`. Never commit `.env*` files; document new vars in `.env.example` with empty values. Never log tokens, cookies, OTP codes, or full credentials.
- **LLM safety:** Wrap untrusted WhatsApp messages/transcripts in `<untrusted_*>` delimiters, enforce `max_tokens` + request timeouts + Redis daily paid call caps (`AI_DAILY_PAID_LIMIT`), and validate LLM JSON with Zod (`src/lib/brain/schemas.ts`).

---

## 6. Testing & Verification

- **No work is complete without tests:**
  - New pure helpers/parsers/guards → unit tests in `tests/unit/` (happy path + edge/boundary cases).
  - New API routes/handlers → integration tests in `tests/integration/`.
  - Bugfixes → regression test covering the failure mode.
  - UI/route changes → Playwright + `@axe-core/playwright` smoke checks at `375px` and `1280px`.
- **Never bypass checks:** Never delete tests, add `.skip`, or disable lint/TS rules to force green CI.

### Verification Commands (Run Before Finishing)

```bash
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
```

If `coderabbit` CLI is installed locally, optionally run a pre-PR review:

```bash
coderabbit review --agent --uncommitted
```

---

## 7. Git & Commit Rules

- **Atomic commits:** `<emoji> [#issue] [scope:] <present tense lowercase message>` (see `CONTRIBUTING.md`).
- **PRs:** PR titles follow the same commit format (`<emoji> [scope:] <present tense lowercase message>`) because squash merges use the PR title as the commit on `main`; fill `.github/PULL_REQUEST_TEMPLATE.md`, and update docs, `.env.example`, OpenAPI spec, and tests in the same PR.
- **Safety:** Never force-push or run `git reset --hard` on `main`. Record any production rollback SHA and reason in a commit or PR.

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
