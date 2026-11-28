import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/ui/site-footer";

export const metadata: Metadata = {
  title: "Terms of Use",
  description: "Terms of use, acceptable use rules, and GPL-3.0 open-source licensing for Ira.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#09090B] text-[#F5F4F0]">
      <main className="mx-auto w-full max-w-3xl flex-1 px-6 py-12 text-sm leading-7 text-[#B4B2AC]">
        <div className="mb-6">
          <Link
            href="/"
            className="font-mono text-xs text-[#E8925A] underline-offset-4 hover:underline"
          >
            ← Back to Ira Command Center
          </Link>
        </div>

        <h1 className="text-3xl font-semibold tracking-tight text-[#F5F4F0]">Terms of Use</h1>
        <p className="mt-2 font-mono text-xs text-[#8B8A84]">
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
