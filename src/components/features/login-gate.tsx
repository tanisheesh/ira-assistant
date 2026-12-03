"use client";

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { useLogin } from "@/hooks/use-login";
import { emptyOtpDigits, OTP_LENGTH } from "@/lib/otp-input";
import { SiteFooter } from "../ui/site-footer";
import { LoginHeroPanel } from "./login-hero-panel";
import { OtpCodeInput } from "./otp-code-input";

interface LoginGateProps {
  onAuthenticated: (email: string) => void;
}

export function LoginGate({ onAuthenticated }: LoginGateProps) {
  const { email, setEmail, step, loading, error, info, requestOtp, verifyOtp, backToEmail } =
    useLogin(onAuthenticated);
  const [digits, setDigits] = useState<string[]>(emptyOtpDigits);
  const code = digits.join("");

  return (
    <div className="min-h-dvh bg-canvas text-ink flex flex-col">
      {/* Top Edge Hairline Bar */}
      <header className="min-h-13 shrink-0 border-b border-white/[0.08] bg-header px-4 sm:px-8 pt-[env(safe-area-inset-top)] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/ira-companion.webp"
            alt="Ira"
            className="h-6 w-6 rounded-md object-cover border border-white/10"
          />
          <span className="font-mono text-xs font-medium tracking-[0.2em] uppercase text-ink">
            Ira
          </span>
        </div>
        <span className="font-mono text-[11px] text-ink-muted">Owner Console</span>
      </header>

      {/* Full-Viewport 50/50 Architectural Split */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12">
        <LoginHeroPanel />

        {/* Right Clean Sign-In Surface */}
        <section className="lg:col-span-6 flex flex-col justify-center px-4 sm:px-12 py-8 lg:py-16">
          <div className="w-full max-w-[380px] mx-auto space-y-6">
            {/* Compact Mobile Portrait Header (keeps full login form above the fold!) */}
            <div className="flex items-center gap-3.5 lg:hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/ira-companion.webp"
                alt="Ira portrait"
                className="h-14 w-14 rounded-lg object-cover border border-white/10 shrink-0"
              />
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-accent">
                  Private Access
                </p>
                <p className="text-xs text-ink-secondary mt-0.5">24/7 WhatsApp Command Center</p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="hidden lg:block font-mono text-[11px] uppercase tracking-[0.18em] text-accent">
                Private Access
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink leading-tight">
                Sign in to Ira
              </h1>
              <p className="text-sm text-ink-secondary leading-relaxed">
                {step === "email"
                  ? "Enter your authorized owner email to receive a one-time 6-digit code."
                  : `Enter the 6-digit code sent to ${email}.`}
              </p>
            </div>

            {error ? (
              <div
                role="alert"
                className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
              >
                {error}
              </div>
            ) : null}

            {info ? (
              <div
                role="status"
                className="rounded-md border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200"
              >
                {info}
              </div>
            ) : null}

            {step === "email" ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void requestOtp();
                }}
                className="space-y-4"
              >
                <div className="space-y-1.5">
                  <label
                    htmlFor="owner-email-input"
                    className="block text-xs font-medium text-ink-secondary"
                  >
                    Owner Email
                  </label>
                  <input
                    id="owner-email-input"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@domain.com"
                    className="w-full h-11 rounded-md bg-surface border border-white/[0.12] px-3.5 text-base sm:text-sm text-ink placeholder:text-ink-muted focus:border-accent transition-colors"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading || !email.trim()}
                  className="w-full h-11 rounded-md bg-ink hover:bg-accent text-canvas font-semibold text-sm px-4 flex items-center justify-center gap-2 transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <span>{loading ? "Sending code..." : "Send 6-digit login code"}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (code.length === OTP_LENGTH) void verifyOtp(code);
                }}
                className="space-y-4"
              >
                <div className="space-y-2">
                  <span className="block text-xs font-medium text-ink-secondary">
                    6-digit verification code
                  </span>
                  <OtpCodeInput digits={digits} onChange={setDigits} />
                </div>

                <button
                  type="submit"
                  disabled={loading || code.length !== OTP_LENGTH}
                  className="w-full h-11 rounded-md bg-ink hover:bg-accent text-canvas font-semibold text-sm px-4 flex items-center justify-center gap-2 transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <span>{loading ? "Verifying..." : "Unlock Console"}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDigits(emptyOtpDigits());
                    backToEmail();
                  }}
                  className="w-full text-xs text-ink-secondary hover:text-white py-1 transition-colors cursor-pointer"
                >
                  ← Change email or resend
                </button>
              </form>
            )}

            <div className="pt-4 border-t border-white/[0.08] font-mono text-[11px] text-ink-muted flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span>HttpOnly 30d session</span>
              <span>Strict email allowlist</span>
            </div>
          </div>
        </section>
      </main>

      <SiteFooter apiDocsHref="/api-docs" />
    </div>
  );
}
