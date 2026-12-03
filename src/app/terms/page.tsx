import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/ui/site-footer";
import { pageOpenGraph, SITE_URL } from "@/lib/site-url";

const APP_URL = SITE_URL;

export const metadata: Metadata = {
  title: "Terms of Use",
  description:
    "Terms of use, acceptable use boundaries, owner-only access rules, no-warranty disclaimers, and GPL-3.0 open-source licensing for Ira WhatsApp assistant.",
  alternates: { canonical: "/terms" },
  openGraph: pageOpenGraph("/terms"),
};

const BREADCRUMB_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    { "@type": "ListItem", position: 1, name: "Home", item: `${APP_URL}/` },
    { "@type": "ListItem", position: 2, name: "Terms of Use", item: `${APP_URL}/terms` },
  ],
};

export default function TermsPage() {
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
          <span className="text-[#8B8A84]">Terms of Use</span>
        </nav>

        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-[#F5F4F0]">
          Terms of Use
        </h1>
        <p className="mt-2 font-mono text-xs text-[#8B8A84] break-words">
          Last updated: 2026-11-29 · Applies to Ira (https://ira.tanisheesh.in)
        </p>

        <section className="mt-8 space-y-3">
          <h2 className="text-lg font-semibold text-[#F5F4F0]">1. Use of Service</h2>
          <p>
            By accessing Ira&apos;s hosted interface or public documentation endpoints, you agree to
            use the service lawfully and responsibly. Do not attempt to bypass authentication,
            circumvent rate limits, disrupt availability, or probe unauthorized endpoints. The
            hosted Command Center is private and restricted exclusively to allowlisted owner
            accounts; self-hosters are responsible for complying with WhatsApp&apos;s terms and all
            applicable laws on their own deployments.
          </p>
        </section>

        <section className="mt-8 space-y-3">
          <h2 className="text-lg font-semibold text-[#F5F4F0]">2. Open-Source License</h2>
          <p>
            Source code for Ira is available at{" "}
            <a
              href="https://github.com/tanisheesh/ira-assistant"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[#F5F4F0] underline underline-offset-4 hover:text-[#E8925A]"
            >
              github.com/tanisheesh/ira-assistant
            </a>{" "}
            under the GNU General Public License (GPL-3.0) unless otherwise noted in the repository.
          </p>
        </section>

        <section className="mt-8 space-y-3">
          <h2 className="text-lg font-semibold text-[#F5F4F0]">3. No Warranty</h2>
          <p>
            Ira is provided &ldquo;as is&rdquo; without warranties of any kind. AI-generated
            replies, summaries, reminders, and automated GitHub notifications are informational and
            should be independently verified before relying on them for critical decisions.
          </p>
        </section>

        <section className="mt-8 space-y-3">
          <h2 className="text-lg font-semibold text-[#F5F4F0]">4. Contact</h2>
          <p>
            Questions regarding these terms can be sent to{" "}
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
