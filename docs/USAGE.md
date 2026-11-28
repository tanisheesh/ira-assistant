# Usage Guide — Ira

Ira works directly inside **WhatsApp** (any DM, Group, or your Self-Chat) and through the authenticated **Web Command Center** ([https://ira.tanisheesh.in](https://ira.tanisheesh.in)) plus HTTP API ([`/api-docs`](https://ira.tanisheesh.in/api-docs)).

> **Strict Owner-Only Rule:** Ira executes commands **only** when sent from your own WhatsApp account (`fromMe === true`). Messages from anyone else are read passively for context and Follow-Up Radar / Focus Mode, never executed as commands.

---

## 1. Waking Ira in WhatsApp

| Mode | Example | Behavior |
|---|---|---|
| **Bare wake** | `ira` *(optionally quoting a message or voice note)* | Skips Stage-1 router (`0ms`, `₹0`) and replies directly to the quoted message or latest speaker burst on your side |
| **Direct command** | `ira remind @Name at 2PM to share the deck` | Routes via fast free Groq (`gpt-oss-20b`) or deterministic fast-path and executes the tool |
| **Inline wake** | `kal 2 baje yaad dilana ira` | Evaluates inline intent gate before triggering |
| **Self-Chat ("Message Yourself")** | `status`, `morning brief`, `hisaab`, `list tasks` | Works with or without typing `"ira"` |

Every outgoing WhatsApp message automatically ends with:

```text
> Message from Ira, Tanish's Assistant
```

---

## 2. WhatsApp Command Reference

### Instant Fast-Paths (Zero LLM Spend)
- `ira status` — Uptime, active AI model, paid AI usage (`used/45`), synced chats/contacts, memory vault, Focus Mode, and Anti-Ban counters
- `ira help` — Crisp in-chat command cheat sheet
- `ira morning brief` — On-demand Morning Brief (pending reminders, open tasks, unpaid splits, unread focus pings, active groups)
- `ira hisaab` / `ira splits` — Open INR expense splits
- `ira list tasks` — Master task list across chats
- `ira forget chat` *(or Self-Chat: `ira forget chat <name>`)* — Immediate Zero-Trace wipe of cached messages, live feed, dossier, logs, pings, and linked memories

### Reminders & Follow-Up Radar
- **One-time group reminder with clickable `@mention`:** `ira remind @Dev at 2PM to drop the master task list`
- **Recurring personal DM reminder:** `ira har roz subah 9 baje personally remind karna DSA practice karne ka` *(supports `daily`, `weekdays`, `weekly`, `monthly`)*
- **Follow-Up Radar (auto-cancels if they reply in time):** `ira if @Sam doesn't reply in 2 hours, ping him`
- **Snooze / Cancel:** `ira snooze 15m` · `ira cancel reminder <query>`

### Tasks, Splits, Memory & Focus Mode
- **Tasks:** `ira add task Ship Cloudflare badge fix` · `ira complete task Cloudflare badge`
- **Expense Splits (INR):** `ira note 335 printing split with @Karan` · `ira settle Karan`
- **Long-Term Memory:** `ira yaad rakhna Vikram Bhaiya leads infra` · `ira forget <key>` · `ira compact memory`
- **Focus Mode:** `ira focus 2 hours exam` · `ira focus off` *(auto-sends collected missed pings to Self-Chat when timer expires)*
- **Voice & Vision:** Quote or send any voice note or screenshot with `ira` for Whisper transcription or Claude Haiku 4.5 Vision Q&A
- **Controls:** `ira pause` · `ira resume` · `ira yahan formal rehna` · `ira yahan casual rehna`

---

## 3. Scoped Introbot Tech Team GitHub PR Automation

GitHub PR features are strictly scoped to **`TECH_TEAM_CHAT_ID`** (`INT: Introbot Tech Team`) and your **Self-Chat** (blocked everywhere else so private repos never leak):

- **Autonomous 2-Minute Watcher:** Detects newly assigned, swapped, added, or re-requested human reviewers on your open non-draft `org:introbotai` PRs (ignoring bots like `coderabbitai[bot]`, `dependabot`, `renovate`) and posts the exact `*REQUEST FOR PR REVIEW*` format with clickable `@reviewer` tags.
- **Private Self-Chat Alerts:** Sends private Self-Chat pings on human `APPROVED` reviews, `CHANGES_REQUESTED` reviews (with comment snippet), and CI check-run failures (deduplicated per commit SHA).
- **On-Demand Commands:**
  - `ira pr review cluster-admin 438 @Arjun Bhaiya`
  - `ira pr review puchka @Sam` *(auto-picks your latest open PR in `puchka`)*
  - `ira pr review to tech team` *(cross-posts from Self-Chat into `INT: Introbot Tech Team`)*
  - `ira check prs` · `ira pr status blitz 266` *(shows CI checks, review approvals, and diff stats)*

---

## 4. Zero-Trace Privacy Sync

Deleting data on WhatsApp automatically scrubs Ira's RAM caches and Upstash Redis across linked `@lid` and `@s.whatsapp.net` aliases:

| WhatsApp Action | What Ira Purges Automatically |
|---|---|
| **Delete for me** / **Delete for everyone (`REVOKE`)** | Exact message (including Ira's own replies) from `chatHistory`, `liveFeed`, and refreshes `lastMessagePreview` |
| **Clear Chat** | Deletes `ira:chat:v2:<chatId>`, scrubs `liveFeed`, `logs`, `missedPings`, auto-memories, and resets `historySummary` & count |
| **Delete Chat** | Full Clear Chat wipe **plus** `HDEL` from `ira:chats:meta:h:v2` so the chat disappears from the Dashboard |

You can also wipe any chat manually via **Dashboard → Chats → expand chat → `Wipe trace`**, or download a full JSON backup via **Settings → Export JSON Backup**.

---

## 5. HTTP API Quick Examples

Interactive OpenAPI 3.1 docs are live at [https://ira.tanisheesh.in/api-docs](https://ira.tanisheesh.in/api-docs) (`/api/openapi.json`).

```bash
# Public health check (200 ok / 503 degraded)
curl -fsS https://ira.tanisheesh.in/api/health

# Trigger due reminders via Bridge Secret (used by Upstash QStash)
curl -X POST https://ira.tanisheesh.in/api/remind \
  -H "Authorization: Bearer $BRIDGE_SECRET" \
  -H "Content-Type: application/json" \
  -d '{}'

# Simulate an incoming owner command without dispatching to WhatsApp
curl -X POST https://ira.tanisheesh.in/api/webhook \
  -H "x-bridge-secret: $BRIDGE_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"chatId":"web_console@local","fromMe":true,"text":"ira status","simulateOnly":true}'
```

---

<div align="center">

<h3>Tanish Poddar</h3>

<a href="https://tanisheesh.in"><img src="https://img.shields.io/badge/Website-tanisheesh.in-111111?style=flat-square&logo=googlechrome&logoColor=white" alt="Website"></a>
<a href="https://linkedin.com/in/tanisheesh"><img src="https://img.shields.io/badge/LinkedIn-tanisheesh-0A66C2?style=flat-square&logo=linkedin&logoColor=white" alt="LinkedIn"></a>
<a href="https://github.com/tanisheesh"><img src="https://img.shields.io/badge/GitHub-tanisheesh-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub"></a>
<a href="mailto:hi@tanisheesh.in"><img src="https://img.shields.io/badge/Email-hi%40tanisheesh.in-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email"></a>

</div>
