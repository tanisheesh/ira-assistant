"use client";

import Link from "next/link";

interface ErrorPageProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center bg-[#09090B] px-6 py-16 text-center text-[#F5F4F0]">
      <p className="font-mono text-xs uppercase tracking-widest text-[#E8925A]">
        500 · Application Error
      </p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-[#F5F4F0]">
        Something went wrong
      </h1>
      <p className="mt-3 text-sm leading-6 text-[#B4B2AC]">
        An unexpected error interrupted this view. You can retry safely or return to Ira&apos;s
        Command Center.
      </p>
      {error.digest ? (
        <p className="mt-2 font-mono text-xs text-[#8B8A84]">Reference: {error.digest}</p>
      ) : null}
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={reset}
          className="inline-flex h-10 cursor-pointer items-center justify-center rounded-md bg-[#F5F4F0] px-4 text-sm font-semibold text-[#09090B] transition-colors hover:bg-[#E8925A]"
        >
          Try Again
        </button>
        <Link
          href="/"
          className="inline-flex h-10 items-center justify-center rounded-md border border-white/[0.12] bg-[#141417] px-4 text-sm font-medium text-[#F5F4F0] transition-colors hover:border-[#E8925A]/50"
        >
          Back to Home
        </Link>
      </div>
    </main>
  );
}
