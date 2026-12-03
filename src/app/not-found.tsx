import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/ui/site-footer";

export const metadata: Metadata = {
  title: "Page Not Found",
  description: "The requested page on Ira could not be found.",
  robots: { index: false, follow: true },
};

export default function NotFound() {
  return (
    <div className="min-h-screen flex flex-col bg-canvas text-ink">
      <main className="mx-auto flex flex-1 max-w-xl flex-col items-center justify-center px-6 py-16 text-center">
        <p className="font-mono text-xs uppercase tracking-widest text-accent">404 · Not Found</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink">
          This page does not exist
        </h1>
        <p className="mt-3 text-sm leading-6 text-ink-secondary">
          The link may be outdated or the route may have moved. Head back to Ira&apos;s Command
          Center or check live system health.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/"
            className="inline-flex h-10 items-center justify-center rounded-md bg-ink px-4 text-sm font-semibold text-canvas transition-colors hover:bg-accent"
          >
            Back to Command Center
          </Link>
          <a
            href="/api/health"
            className="inline-flex h-10 items-center justify-center rounded-md border border-white/[0.12] bg-surface px-4 text-sm font-medium text-ink transition-colors hover:border-accent/50"
          >
            System Status
          </a>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
