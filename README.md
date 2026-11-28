# Ira — Tanish's Personal Multipurpose WhatsApp AI Assistant 🚀

An **Owner-Only (`fromMe = true`)**, always-running multipurpose WhatsApp AI Assistant that works across **every WhatsApp Group, DM, and Self-Chat** with:
- **Full Chat Context** (always reads the last 25 messages + quoted replies + real group/contact names)
- **Tanish Style Cloning Engine** (silently learns your Hinglish/English Voice DNA from your real outgoing WhatsApp messages + per-chat Casual vs Professional mode)
- **3-Layer Long-Term Memory** (Explicit + Async Zero-Latency Auto-Extraction + Smart Scoped Recall for Owner, People, Chat & Notes)
- **Supercharged Reminders** (One-time, Recurring `daily`/`weekdays`/`weekly`/`monthly`, Cross-chat personal DM reminders, Snooze, clickable `@mentions`)
- **6-Layer Anti-Ban Shield** (Authentic Chrome fingerprint, human typing jitter, 6/min & 40/hr rate caps, per-chat 3s cooldown, triple loop protection, Redis single-instance lock, exponential backoff, instant Kill Switch)
- **Always-On Signature:** Every message carries `> Message from Ira, Tanish's Assistant`

---

## ✨ Real Examples

### 1. Group Reminder with Clickable `@Mention`
You type in any group:
> `Ira remind @Dev at 2PM when he's back to put master task list.`

**Instant Reply:**
```text
Done! ✅ I'll remind @Dev at 2 PM to put the master task list in the group. 🚀

> Message from Ira, Tanish's Assistant
```

**At 2:00 PM:**
```text
Hey @Dev! 👋 Hope you're back! Could you please drop the master task list in the group whenever you get a chance? Thanks! 🚀

> Message from Ira, Tanish's Assistant
```

### 2. Contextual Reply in Your Talking Style
Friends group is asking about tomorrow's turf plan, and you type:
> `Ira bol de bhai abhi exams chal rahe friday ke baad dekhte hain`

**Ira replies naturally in your Hinglish vibe:**
```text
bhai abhi exams chal rahe hain, friday ke baad dekhte hain turf ka scene 😅

> Message from Ira, Tanish's Assistant
```

### 3. More Commands
- **Recurring & Personal Reminders:** `Ira har roz subah 9 baje mujhe personally remind karna DSA practice karne ka`
- **Snooze / Cancel:** `Ira 15 min snooze kar de` / `Ira cancel all reminders`
- **Memory:** `Ira yaad rakhna Dev backend lead hai` / `Ira bhool ja purana password`
- **Per-Chat Tone:** `Ira yahan formal rehna` / `Ira yahan chill hinglish mein bolna`
- **Style Learning:** `Ira learn my style` (or paste your real texts in the Dashboard → **My Style** tab)
- **Tasks & Summaries:** `Ira add task Deploy v2` / `Ira show master task list` / `Ira summarize this group`
- **Instant Kill Switch:** `Ira pause` / `Ira resume`

---

## 🚀 Quick Start (Local)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Add your Groq API key to `.env` (already pre-configured with `openai/gpt-oss-120b` + `openai/gpt-oss-20b`):
   ```env
   GROQ_API_KEY=gsk_your_key_here
   ```
3. Run the **Web Dashboard & Live WhatsApp Simulator** (Port 3000):
   ```bash
   npm run dev
   ```
4. Run the **24/7 WhatsApp Baileys Worker** (in a second terminal):
   ```bash
   npm run worker
   ```
   Scan the QR code in the terminal or in the **Link & Shield** tab at `http://localhost:3000`.

---

## ☁️ Zero-Downtime 24/7 Free Hosting Architecture

1. **Database (Rs 0, Never Pauses):** Create a free **Upstash Redis** DB at [console.upstash.com](https://console.upstash.com) and add `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` to `.env`.
   - Uses **Split-Keys** + **60s RAM Chat History Batching** (95% fewer Redis writes) + **Persistent WhatsApp Auth** (survives 100% of restarts without QR rescan!).
2. **Dashboard & API (Rs 0):** Deploy this repo to **Vercel** with the same env vars.
3. **24/7 Always-On Worker (Rs 0):**
   - **Option A — True 0% Downtime Forever (Oracle Cloud Always Free Ubuntu VM):**
     ```bash
     git clone <your-repo> && cd <your-repo>
     bash scripts/setup-vps.sh
     ```
     Uses `ecosystem.config.cjs` (`pm2`, strict `instances: 1`, auto-restart on boot).
   - **Option B — Instant No-Card Setup (Render Free / HuggingFace Spaces Docker):**
     Deploy using `render.yaml` or `Dockerfile` and add `https://your-worker-url/health` to **UptimeRobot** (free 5-min ping) so it stays awake 24/7!

---

## 🎨 Credits
- 3D Avatar Model: ["Modern Indian Woman"](https://sketchfab.com/3d-models/modern-indian-woman-830d8ed3236a4221862290b81807f408) by **Nodeaxis Interactive** (licensed under [CC Attribution](https://creativecommons.org/licenses/by/4.0/)).

