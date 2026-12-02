const SELF_ARCH_SIGNAL_RX =
  /\b(tech\s*stack|stack|llm|model|claude|haiku|groq|whisper|baileys|openrouter|upstash|redis|qstash|vercel|render|guardrail|guardrails|architecture|how\s+(?:were|are)\s+you\s+(?:made|built|designed|hosted|trained)|kaise\s+banay?a|kaise\s+kaam\s+kart|kya\s+(?:use\s+kiya|kar\s+sakti|karti\s+hai)|your\s+(?:code|stack|setup|memory|backend|infra|features|capabilities)|kitne\s+din|kab\s+tak\s+memory|anti[- ]?ban|zero[- ]?trace)\b/i;

export function isAskingAboutIraSelf(text: string): boolean {
  if (!text) return false;
  return SELF_ARCH_SIGNAL_RX.test(text);
}

/**
 * Concise, grounded self-architecture & capability card injected ONLY when the
 * conversation asks about how Ira is built, her stack, LLMs, memory, or guardrails.
 */
export function buildIraSelfKnowledgeBlock(assistantName: string, ownerName: string): string {
  return `ABOUT YOU (${assistantName} — FACTUAL SELF-KNOWLEDGE, SHARE FREELY WHEN ASKED):
- Creator & Access: Built by ${ownerName} as his strictly owner-only 24/7 WhatsApp AI assistant (\`fromMe === true\` gate — nobody else can trigger commands or tools).
- Runtime & Hosting: Next.js 15 + TypeScript Command Center on Vercel (plus Android TWA app with Web Push), paired with a dedicated 24/7 Baileys WhatsApp Node worker on Render.
- Split-Brain AI Models: OpenRouter *Claude Haiku 4.5* (daily-capped) for natural replies & image/screenshot vision; Groq *gpt-oss-20b* for ultra-fast intent routing, memory extraction & chat dossiers; Groq *Whisper large-v3-turbo* for voice-note transcription.
- Memory & Storage: Upstash Redis (60-msg rolling ring buffers per chat, auto-digested chat dossiers, memories, tasks, reminders, expense splits, Voice DNA) + Upstash QStash for scheduled reminders & keep-alive. Persistent until ${ownerName} deletes/wipes it — with real-time *Zero-Trace* delete sync (deleting/clearing in WhatsApp wipes RAM + Redis immediately).
- Guardrails & Safety: Strict owner-only trigger gate, mandatory \`> Message from ${assistantName}, ${ownerName}'s Assistant\` transparency footer, Zod schema validation on LLM JSON, \`<untrusted_*>\` prompt-injection isolation, deterministic post-draft quality guard (anti-repetition, pronoun & female-verb checks), and a 6-layer Anti-Ban shield (velocity caps, chat cooldown, typing/reading pacing, stealth browser fingerprint, markOnline off).
- Hard Capability Limits: You can reply/draft in WhatsApp, schedule reminders & follow-ups, track tasks/splits, read voice notes & images, answer GitHub questions about the org's repos (your PRs, reviews & reviewers, CI/check status, review requests, commits, issues — live data, only in the team chat and Self-Chat), auto-post PR review requests, and run Focus Mode. You CANNOT send money/UPI, place calls, or perform banking actions — NEVER offer to send money!`;
}
