"use client";

import React, { useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { SiteFooter } from "../ui/site-footer";

interface LoginGateProps {
  onAuthenticated: (email: string) => void;
}

const OTP_LENGTH = 6;

export function LoginGate({ onAuthenticated }: LoginGateProps) {
  const [email, setEmail] = useState("");
  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(""));
  const [step, setStep] = useState<"email" | "code">("email");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);

  const code = digits.join("");

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || loading) return;
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch("/api/auth/request-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string };
      if (!res.ok || !json.ok) {
        setError(json.message || "Access restricted to owner email.");
      } else {
        setInfo(json.message || "6-digit code sent.");
        setStep("code");
        requestAnimationFrame(() => otpRefs.current[0]?.focus());
      }
    } catch {
      setError("Connection error. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const submitCode = async (fullCode: string) => {
    if (fullCode.length !== OTP_LENGTH || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), code: fullCode }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        email?: string;
        message?: string;
      };
      if (!res.ok || !json.ok) {
        setError(json.message || "Invalid code.");
      } else {
        onAuthenticated(json.email || email.trim());
      }
    } catch {
      setError("Verification failed. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCode(code);
  };

  const handleDigitChange = (index: number, raw: string) => {
    const clean = raw.replace(/\D/g, "");
    if (!clean) {
      const next = [...digits];
      next[index] = "";
      setDigits(next);
      return;
    }

    if (clean.length > 1) {
      const next = [...digits];
      for (let i = 0; i < OTP_LENGTH - index && i < clean.length; i++) {
        next[index + i] = clean[i];
      }
      setDigits(next);
      const focusIdx = Math.min(index + clean.length, OTP_LENGTH - 1);
      otpRefs.current[focusIdx]?.focus();
      return;
    }

    const next = [...digits];
    next[index] = clean;
    setDigits(next);
    if (index < OTP_LENGTH - 1) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  const handleDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !digits[index] && index > 0) {
      otpRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowLeft" && index > 0) {
      otpRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      otpRefs.current[index + 1]?.focus();
    }
  };

  return (
    <div className="min-h-dvh bg-[#09090B] text-[#F5F4F0] flex flex-col">
      {/* Top Edge Hairline Bar */}
      <header className="min-h-13 shrink-0 border-b border-white/[0.08] bg-[#0D0D10] px-4 sm:px-8 pt-[env(safe-area-inset-top)] flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/ira-companion.webp"
            alt="Ira"
            className="h-6 w-6 rounded-md object-cover border border-white/10"
          />
          <span className="font-mono text-xs font-medium tracking-[0.2em] uppercase text-[#F5F4F0]">
            Ira
          </span>
        </div>
        <span className="font-mono text-[11px] text-[#8B8A84]">Owner Console</span>
      </header>

      {/* Full-Viewport 50/50 Architectural Split */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12">
        {/* Left Studio Portrait Panel (Desktop) */}
        <section
          aria-label="Ira studio preview"
          className="hidden lg:flex lg:col-span-6 flex-col justify-between bg-[#101113] bg-studio-dots border-r border-white/[0.08] relative overflow-hidden"
        >
          <div className="flex-1 flex items-end justify-center px-10 pt-10 relative">
            <div className="relative w-full max-w-[440px] aspect-[3/4] flex items-end justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/ira-hero.webp"
                alt="Ira, Tanish's personal WhatsApp assistant"
                className="w-full h-full object-contain object-bottom select-none"
                style={{
                  maskImage:
                    "radial-gradient(ellipse 68% 80% at 50% 54%, black 52%, transparent 94%)",
                  WebkitMaskImage:
                    "radial-gradient(ellipse 68% 80% at 50% 54%, black 52%, transparent 94%)",
                }}
              />
            </div>
          </div>

          <div className="border-t border-white/[0.08] bg-[#0B0B0D]/90 px-8 py-4 flex items-center justify-between font-mono text-[11px] text-[#8B8A84]">
            <span>Claude Haiku 4.5 + Groq</span>
            <span>Whisper Voice &amp; Vision</span>
            <span>6-Layer Anti-Ban</span>
          </div>
        </section>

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
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#E8925A]">
                  Private Access
                </p>
                <p className="text-xs text-[#B4B2AC] mt-0.5">24/7 WhatsApp Command Center</p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="hidden lg:block font-mono text-[11px] uppercase tracking-[0.18em] text-[#E8925A]">
                Private Access
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F5F4F0] leading-tight">
                Sign in to Ira
              </h1>
              <p className="text-sm text-[#B4B2AC] leading-relaxed">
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
              <form onSubmit={handleRequestOtp} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="owner-email-input"
                    className="block text-xs font-medium text-[#B4B2AC]"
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
                    className="w-full h-11 rounded-md bg-[#141417] border border-white/[0.12] px-3.5 text-base sm:text-sm text-[#F5F4F0] placeholder:text-[#8B8A84] focus:border-[#E8925A] transition-colors"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading || !email.trim()}
                  className="w-full h-11 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] font-semibold text-sm px-4 flex items-center justify-center gap-2 transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <span>{loading ? "Sending code..." : "Send 6-digit login code"}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div className="space-y-2">
                  <span className="block text-xs font-medium text-[#B4B2AC]">
                    6-digit verification code
                  </span>
                  <div
                    className="grid grid-cols-6 gap-1.5 sm:gap-2"
                    onPaste={(e) => {
                      const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
                      if (!pasted) return;
                      e.preventDefault();
                      const next = Array(OTP_LENGTH)
                        .fill("")
                        .map((_, idx) => pasted[idx] || "");
                      setDigits(next);
                      otpRefs.current[Math.min(pasted.length, OTP_LENGTH - 1)]?.focus();
                    }}
                  >
                    {digits.map((digit, idx) => (
                      <input
                        key={idx}
                        ref={(el) => {
                          otpRefs.current[idx] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        aria-label={`Verification digit ${idx + 1}`}
                        maxLength={6}
                        value={digit}
                        onChange={(e) => handleDigitChange(idx, e.target.value)}
                        onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                        className="h-12 w-full rounded-md bg-[#141417] border border-white/[0.14] text-center font-mono text-base sm:text-lg font-medium text-[#E8925A] focus:border-[#E8925A] transition-colors"
                      />
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading || code.length !== OTP_LENGTH}
                  className="w-full h-11 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] text-[#09090B] font-semibold text-sm px-4 flex items-center justify-center gap-2 transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <span>{loading ? "Verifying..." : "Unlock Console"}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setStep("email");
                    setDigits(Array(OTP_LENGTH).fill(""));
                    setError(null);
                    setInfo(null);
                  }}
                  className="w-full text-xs text-[#B4B2AC] hover:text-white py-1 transition-colors cursor-pointer"
                >
                  ← Change email or resend
                </button>
              </form>
            )}

            <div className="pt-4 border-t border-white/[0.08] font-mono text-[11px] text-[#8B8A84] flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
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
