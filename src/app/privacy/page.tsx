import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/ui/site-footer";
import { pageOpenGraph, SITE_URL } from "@/lib/site-url";

const APP_URL = SITE_URL;

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How Ira processes owner-only WhatsApp data, enforces Zero-Trace deletion sync across Redis, limits third-party processors, and handles privacy requests.",
  alternates: { canonical: "/privacy" },
  openGraph: pageOpenGraph("/privacy"),
};

const BREADCRUMB_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    { "@type": "ListItem", position: 1, name: "Home", item: `${APP_URL}/` },
    { "@type": "ListItem", position: 2, name: "Privacy Policy", item: `${APP_URL}/privacy` },
  ],
};

export default function PrivacyPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#09090B] text-[#F5F4F0]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(BREADCRUMB_JSON_LD) }}
      />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 sm:px-6 py-8 sm:py-12 text-sm leading-7 text-[#B4B2AC]">
        <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-2 font-mono text-xs">
          <Link href="/" className="text-[#E8925A] underline-offset-4 hover:underline">
            Home
          </Link>
          <span aria-hidden="true" className="text-white/25">
            /
          </span>
          <span className="text-[#8B8A84]">Privacy Policy</span>
        </nav>

        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F4F0]">
          Privacy Policy
        </h1>
        <p className="mt-2 font-mono text-xs text-[#8B8A84] break-words">
          Last updated: 2026-12-03 · Applies to Ira (https://ira.tanisheesh.in)
        </p>

        <section className="mt-8 space-y-3">
          <h2 className="text-lg font-semibold text-[#F5F4F0]">1. Information We Process</h2>
          <p>
            Ira is a strictly single-owner, private WhatsApp AI assistant operated exclusively by
            its allowlisted owner. The Command Center does not accept public account registrations.
            When the owner signs in via email OTP, Ira verifies the allowlisted email address and
            stores only the owner&apos;s assistant state (chat ring buffers capped at 60 messages
            per chat, rolling chat dossiers, reminders, tasks, expense splits, memories, and
            WhatsApp session keys, which are encrypted at rest) in private Upstash Redis storage.
          </p>
          <p>
            Real-time Zero-Trace sync listens for WhatsApp message deletions, revokes, Clear Chat,
            and Delete Chat actions and purges matching traces from Redis storage. For Clear Chat,
            Delete Chat, and dashboard wipes, Ira also records a deletion marker for 15 minutes so
            writes the worker had already queued are not restored; a write delayed beyond that
            window (for example, during a long storage outage) could reappear and can be wiped
            again. The owner can also wipe any chat trace or export a full JSON backup directly from
            the Command Center.
          </p>
          <p>
            If the owner turns on push notifications, Ira stores that browser&apos;s Web Push
            subscription (the push service endpoint and its encryption keys) so it can deliver
            reminder and status alerts to that device. Turning notifications off removes it.
          </p>
        </section>

        <section className="mt-8 space-y-3">
          <h2 className="text-lg font-semibold text-[#F5F4F0]">
            2. Hosting &amp; Third-Party Processors
          </h2>
          <p>
            Infrastructure requests and assistant actions are processed strictly by the configured
            providers needed to operate the service: Vercel (web hosting &amp; API routes), Render
            (24/7 WhatsApp worker), Upstash Redis &amp; QStash (persistent state, locks, and
            scheduled reminders), OpenRouter (Claude Haiku 4.5 replies and vision), Google Gemini
            (fallback replies, structured extraction, and vision), Groq (fast routing, background
            memory extraction, and Whisper voice-note transcription), GitHub API (scoped PR status
            &amp; review requests), SMTP email delivery for owner OTP sign-in, and the
            browser&apos;s own push service (Google FCM, Mozilla, Apple, or Microsoft) for opted-in
            notifications. We do not sell personal data or load third-party ad trackers.
          </p>
        </section>

        <section className="mt-8 space-y-3">
          <h2 className="text-lg font-semibold text-[#F5F4F0]">3. Cookies &amp; Local Storage</h2>
          <p>
            Ira sets a single essential, HMAC-SHA256 signed{" "}
            <code className="font-mono text-[#F5F4F0]">HttpOnly</code>,{" "}
            <code className="font-mono text-[#F5F4F0]">Secure</code>,{" "}
            <code className="font-mono text-[#F5F4F0]">SameSite=Lax</code> session cookie (30-day
            TTL) strictly to authenticate the allowlisted owner inside the Command Center. Signing
            out revokes that session on the server. No advertising, analytics, or cross-site
            tracking cookies are used.
          </p>
        </section>

        <section className="mt-8 space-y-3">
          <h2 className="text-lg font-semibold text-[#F5F4F0]">4. Data Retention &amp; Contact</h2>
          <p>
            Cached messages follow bounded ring buffers (up to 60 messages per chat, 50 live-feed
            entries, 150 activity logs) and are removed immediately upon WhatsApp deletion or manual
            trace wipe. To request access, correction, or deletion of any data associated with Ira,
            email{" "}
            <a
              href="mailto:hi@tanisheesh.in"
              className="font-medium text-[#F5F4F0] underline underline-offset-4 hover:text-[#E8925A]"
            >
              hi@tanisheesh.in
            </a>
            .
          </p>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
