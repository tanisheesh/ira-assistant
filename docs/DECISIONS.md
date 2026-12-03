# Engineering Decisions — Ira

---

## ADR-01 — Split-Brain LLM Pipeline (OpenRouter Claude Haiku 4.5 + Free Groq)

**Context:** Running every background job (action routing, memory extraction, rolling dossiers, Voice DNA, and audio transcription) on a paid frontier model burns credits quickly, while relying solely on small free models produces repetitive or clunky Hinglish banter.

### Options Considered

| Option | Latency | Monthly Cost | Ops Complexity | Verdict |
|---|---|---|---|---|
| **Split-brain OpenRouter Haiku 4.5 (replies/vision, `45/day` cap) + Free Groq (routing/memory/Whisper)** | `~1.2–2.2s` | `~$0.50–$1.50/mo` | Low | ✅ **Chosen** |
| All traffic on paid Claude / GPT API | `~1.5–2.5s` | `~$15–$35/mo` | Low | ❌ Rejected |
| 100% free Groq models only | `~0.6–1.2s` | `$0/mo` | Low | ❌ Rejected |

**Decision & Reason:** Bare `"ira"` skips Stage-1 completely (`0ms`, `₹0`). Non-bare commands route on free Groq `openai/gpt-oss-20b`, voice notes transcribe free on `whisper-large-v3-turbo`, and OpenRouter `anthropic/claude-haiku-4.5` handles only final replies and vision behind a Redis-persisted daily cap (`AI_DAILY_PAID_LIMIT=45`) that degrades gracefully to free Groq `openai/gpt-oss-120b`.

**Tradeoff Accepted:** Maintaining two provider adapters and a 15-minute cooldown circuit breaker when a provider returns `402`/`403`.

**Reversal Trigger:** Revisit if daily owner invocations exceed `200/day` consistently or a single provider matches Haiku 4.5 Hinglish quality at `< $0.10/M` tokens.

---

## ADR-02 — Atomic Redis Hash (`ira:chats:meta:h:v2`) & Split-Key Persistence Over Single JSON Blob or SQL

**Context:** Both the Vercel dashboard and the Render WhatsApp worker concurrently mutate chat metadata, message histories, reminders, and Signal auth keys without a shared local disk.

### Options Considered

| Option | Latency | Monthly Cost | Ops Complexity | Verdict |
|---|---|---|---|---|
| **Upstash Redis REST (atomic Hash for `chatsMeta` + split KV keys + `SET NX EX` locks)** | `20–80ms` | `$0/mo` (500K cmds) | Low | ✅ **Chosen** |
| Single JSON blob in Redis / file store | `30–120ms` | `$0/mo` | Low (race-prone) | ❌ Rejected |
| Managed PostgreSQL + Prisma + separate Redis for locks | `40–100ms` | `$0–$15/mo` | Medium | ❌ Rejected |

**Decision & Reason:** Upstash Redis natively provides atomic distributed locks (`SET NX EX`), TTL-bounded rate limits, `BufferJSON` auth key storage, and per-chat Hash field updates (`HSET`/`HGET`/`HDEL`) so Render message flushes never overwrite Dashboard dossier/tone edits.

**Tradeoff Accepted:** No ad-hoc SQL joins or full-text search indexes; lists (`memories`, `logs`, `liveFeed`) are bounded in size (`500`, `150`, `50`).

**Reversal Trigger:** Migrate long-term memory/chat search to Postgres + `pgvector` if memory notes exceed `2,000` entries or semantic retrieval accuracy degrades.

---

## ADR-03 — Real-Time Zero-Trace Delete Sync Across Linked `@lid` / `@s.whatsapp.net` Aliases

**Context:** Retaining deleted WhatsApp messages or deleted chats in Redis after the owner deletes them on their phone creates privacy risk and stale context leaks.

### Options Considered

| Option | Coverage | Runtime Overhead | Maintenance | Verdict |
|---|---|---|---|---|
| **Baileys delete/revoke/chat-delete listeners + silent logger `clearChatAction` hook + alias-expanded, tombstoned Redis purge** | All 4 WhatsApp delete/clear flows | Negligible (event-driven) | Low | ✅ **Chosen** |
| Periodic manual purge button only | Manual only | None | Low | ❌ Rejected |
| Patching `node_modules/@whiskeysockets/baileys` via `patch-package` | All 4 flows | Negligible | High (breaks on upgrades) | ❌ Rejected |

**Decision & Reason:** Stamping real `messageId`s on both incoming messages and Ira's own sent replies (`sent.key.id`), wiring `messages.delete`, `messages.update` (`REVOKE`), `chats.delete`, and intercepting Baileys' `clearChatAction` via a read-only logger wrapper delivers instant zero-trace cleanup without mutating `node_modules`.

**Tradeoff Accepted:** Relies on Baileys' internal `processSyncAction` calling `logger.debug({ syncAction, id }, "unprocessable update")` for Clear Chat; guarded cleanly alongside manual Dashboard `Wipe trace` and `ira forget chat`.

**Reversal Trigger:** Switch `clearChatAction` to a native Baileys event listener once upstream Baileys emits a dedicated `chats.clear` event.

---

## ADR-04 — Static Compressed WebP Portraits Over Three.js 3D Avatar

**Context:** The initial dashboard bundled `three` and a multi-megabyte `.glb` 3D mannequin, inflating JS bundle weight, triggering WebGL context issues on headless/mobile devices, and increasing initial load time.

### Options Considered

| Option | Asset Weight | Mobile Reliability | Maintenance | Verdict |
|---|---|---|---|---|
| **Compressed WebP portraits (`193 KB` total) + `immutable` Vercel Edge cache** | `193 KB` (`-94%`) | 100% | Minimal | ✅ **Chosen** |
| Raw PNG portraits (`3.04 MB`) | `3.04 MB` | High | Minimal | ❌ Rejected |
| Three.js WebGL `.glb` canvas | `> 6 MB` + WebGL runtime | Fragile on mobile/CI | High | ❌ Rejected |

**Decision & Reason:** Replacing Three.js and compressing both studio portraits to WebP (`158 KB` hero + `35 KB` companion) dropped First Load JS to `125 KB`, eliminated WebGL errors in Playwright/mobile tests, and kept the obsidian UI crisp.

**Tradeoff Accepted:** No interactive 3D camera rotation on the login screen.

**Reversal Trigger:** Reconsider only if the dashboard LCP on a mid-range phone stays under `2.0s` with a 3D avatar budget of `≤ 150 KB` gzipped; until then static WebP/AVIF stays.

---

## ADR-05 — Dedicated Render Worker + QStash Keep-Alive Over Serverless Webhooks Only

**Context:** Baileys requires a persistent stateful WebSocket connection to WhatsApp Multi-Device servers, which cannot run inside ephemeral Vercel serverless functions.

### Options Considered

| Option | Uptime | Monthly Cost | Ops Complexity | Verdict |
|---|---|---|---|---|
| **Dedicated Render Web Service + Upstash QStash `*/10m` `/health` ping + Redis `25s` lock** | 24/7 continuous | `$0/mo` | Low | ✅ **Chosen** |
| Self-managed Oracle Cloud VPS (`pm2`) | 24/7 continuous | `$0/mo` | Medium (OS patching) | ⏸️ Optional fallback (`scripts/setup-vps.sh`) |
| Official WhatsApp Business Cloud API | 24/7 managed | Per-conversation fees | Medium (no personal groups) | ❌ Rejected |

**Decision & Reason:** Render auto-deploys on push to `main`, QStash prevents 15-minute free-tier sleep, and `gracefulShutdown` closes the socket + settles Signal keys before releasing the Redis lock for `< 3s` deploy handoffs.

**Tradeoff Accepted:** Brief ~3-second reconnect window during code deployments.

**Reversal Trigger:** Move the worker to a dedicated VPS (`scripts/setup-vps.sh` + `ecosystem.config.cjs`) if Render free-tier hours (750 hrs/mo) are shared with another service.

---

## ADR-06 — Redis as Single Source of Truth: Lua CAS + Worker Outbox + Zero-Trace Tombstones

**Context:** Vercel serverless instances and the Render worker each kept module-level RAM copies of chat history/meta and wrote whole JSON blobs with `GET`→`SET`. Warm Vercel instances served frozen copies (Ask Ira messages vanished and reappeared on refresh), concurrent writers erased each other's updates, the worker's 12s flush overwrote dashboard dossier edits and resurrected dashboard purges, and a Redis error was cached as `[]` and written back.

### Options Considered

| Option | Correctness | Migration Risk | Cost | Verdict |
|---|---|---|---|---|
| **Lua compare-and-swap (GET/SET/HSET only) + pure TS merge + worker outbox + per-chat tombstones** | No lost updates, no resurrection | None (same JSON keys) | ~2 commands per write, ~3 per worker flush | ✅ **Chosen** |
| JSON merge inside Lua (cjson) | Same | None | Same | ❌ cjson turns `[]` into `{}` |
| Redis lists (`RPUSH`/`LTRIM`) | Good for appends only | `WRONGTYPE` during deploy; dedup/rekey not atomic | Same | ❌ Rejected |
| `/purge-chat` worker bridge call | Fixes purge only | Fails when worker is offline | Low | ❌ Rejected |

**Decision & Reason:** RAM is never a read source. Every read-modify-write is an optimistic CAS with retry; the worker batches passive writes in an outbox overlaid on reads; purges write tombstones first so any stale queued op is dropped at flush time.

**Tradeoff Accepted:** Expected value is sent with each CAS (bigger request bodies); history keeps a 60-message JSON array.

**Reversal Trigger:** Move chat history to Postgres if per-chat history needs to exceed `500` messages, a single chat key passes `1 MB`, or CAS retries exceed `3` per write on more than `1%` of writes in a day.

---

## ADR-07 — Baileys 7 + Strict Signal Auth Store + Deaf-Socket Watchdog

**Context:** The worker silently stopped receiving messages while staying connected (sends kept working). A redeploy did not help. Undecryptable messages were dropped without a log, the Baileys logger was silent, the Redis auth store turned Redis errors into "missing key" (libsignal then overwrote real sessions/creds), and an automatic "Bad MAC self-heal" deleted Signal sessions in Redis. Baileys 6.7.x also lacks the LID↔PN session mapping WhatsApp now uses.

### Options Considered

| Option | Fixes root cause | Recovery when it happens again | Latency | Cost | Ops | Verdict |
|---|---|---|---|---|---|---|
| **Baileys 7.0.0 + strict auth store + remove auto-eviction + receive watchdog with process restart** | Yes (protocol + state integrity) | Self-heals in minutes, owner alerted | Detection `≤ 45 min` silence or `10 min` decrypt failures | `$0` (same Render instance) | Medium (ESM migration, ladder state in Redis) | ✅ **Chosen** |
| Stay on 6.7.x, only add a watchdog | No | Restarts would loop on corrupted state | Same detection | `$0` | Low, but recurring manual relinks | ❌ Rejected |
| Stay on 6.7.x with periodic forced reconnects | No | Blind, increases ban risk | Up to one reconnect interval | `$0` | Low | ❌ Rejected |

**Decision & Reason:** Upgrade to the stable Baileys 7 (LID mappings, retry/ACK fixes, offline batching), make every auth read/write strict so failures retry instead of corrupting state, let Baileys own session recovery (`enableAutoSessionRecreation`, `getMessage`, 1h retry cache), and judge receive health continuously. Upstream reports (WhiskeySockets/Baileys#2491) show a process-level restart is the only reliable cure for a deaf session, so the ladder ends in `process.exit(1)` behind a crash-loop cap.

**Tradeoff Accepted:** The project runs as ESM (`"type": "module"`) because Baileys 7 is ESM-only; a quiet chat day can trigger one harmless socket recreate.

**Reversal Trigger:** Tune `RECEIVE_SILENCE_MINUTES` (or move to an active echo probe) if more than `2` silence recoveries per week fire while `decodedLastHour = 0` on a healthy, freshly relinked session.

---

## What I'd improve next

- **Persistent Redis TCP connection in the worker** — Eliminates per-command HTTP overhead on rapid Signal key updates under high group activity.
- **Per-chat Incognito exclusion list** — Allows marking selected DMs as zero-recording so messages never touch RAM or Redis.
- **GitHub Webhook receiver for instant PR posts** — Cuts Introbot Tech Team PR review latency from `< 2 min` polling to `< 2s` event-driven delivery if org webhook admin access is available.

---

## Explicit Non-Decisions (Deferred)

| Feature | Why Deferred | Trigger to Build |
|---|---|---|
| Multi-user authentication & RBAC | Single-owner architecture keeps privacy and security boundaries tight | Productizing Ira for external users |
| WebSocket push from worker to Web Dashboard | Visibility-aware polling (4s Ask Ira history, 15s snapshot, 2s status only during QR) fits the Upstash free tier | Sub-second live dashboard monitoring required |

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
