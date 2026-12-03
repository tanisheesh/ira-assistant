"use client";

import Link from "next/link";

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center bg-canvas px-6 py-16 text-center text-ink">
      <p className="font-mono text-xs uppercase tracking-widest text-accent">
        500 · Application Error
      </p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-ink">Something went wrong</h1>
      <p className="mt-3 text-sm leading-6 text-ink-secondary">
        An unexpected error interrupted this view. You can retry safely or return to Ira&apos;s
        Command Center.
      </p>
      {error.digest ? (
        <p className="mt-2 font-mono text-xs text-ink-muted">Reference: {error.digest}</p>
      ) : null}
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={reset}
          className="inline-flex h-10 cursor-pointer items-center justify-center rounded-md bg-ink px-4 text-sm font-semibold text-canvas transition-colors hover:bg-accent"
        >
          Try Again
        </button>
        <Link
          href="/"
          className="inline-flex h-10 items-center justify-center rounded-md border border-white/[0.12] bg-surface px-4 text-sm font-medium text-ink transition-colors hover:border-accent/50"
        >
          Back to Home
        </Link>
      </div>
    </main>
  );
}
