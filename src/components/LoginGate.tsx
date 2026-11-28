"use client";

import React, { useState } from "react";
import { ArrowRight, KeyRound, Mail } from "lucide-react";
import { Ira3DModel } from "./Ira3DModel";
import { SiteFooter } from "./ui/site-footer";

interface LoginGateProps {
  onAuthenticated: (email: string) => void;
}

export function LoginGate({ onAuthenticated }: LoginGateProps) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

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
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setError(json.message || "Access restricted to owner email.");
      } else {
        setInfo(json.message);
        setStep("code");
      }
    } catch {
      setError("Connection error. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length !== 6 || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), code: code.trim() }),
      });
      const json = await res.json();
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

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-[#F4F4F5] flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-5 sm:px-10 pt-6 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#E8925A]" />
          <span className="font-mono text-xs tracking-widest uppercase text-zinc-300">
            Ira · Private Console
          </span>
        </div>
        <span className="font-mono text-[11px] text-zinc-400">
          Owner Only
        </span>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-5 sm:px-10 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16 items-center">
        {/* Left: Real 3D WebGL Model of Ira */}
        <div className="lg:col-span-6 flex justify-center lg:justify-start">
          <Ira3DModel
            variant="hero"
            status={loading ? "thinking" : "online"}
            statusLabel={loading ? "Verifying..." : "Online · 24/7"}
            className="w-full max-w-[290px] sm:max-w-[340px] lg:max-w-[385px]"
          />
        </div>

        {/* Right: Sharp Wix Madefor Display Email OTP Login */}
        <div className="lg:col-span-6 w-full max-w-md mx-auto lg:mx-0 space-y-6">
          <div className="space-y-2.5">
            <p className="font-mono text-xs uppercase tracking-widest text-[#E8925A]">
              Tanish&apos;s WhatsApp Assistant
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-[1.12]">
              Quietly running your{" "}
              <span className="text-[#E8925A]">WhatsApp</span>, 24/7.
            </h1>
            <p className="text-sm text-zinc-300 leading-relaxed">
              Sign in with your authorized email to access live chats,
              reminders, long-term memory, and your Voice DNA.
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
            >
              {error}
            </div>
          )}

          {info && (
            <div
              role="status"
              className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
            >
              {info}
            </div>
          )}

          {step === "email" ? (
            <form onSubmit={handleRequestOtp} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="owner-email-input"
                  className="text-xs font-medium text-zinc-300 flex items-center gap-1.5"
                >
                  <Mail className="h-3.5 w-3.5 text-[#E8925A]" aria-hidden="true" />
                  Owner Email
                </label>
                <input
                  id="owner-email-input"
                  type="email"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your authorized email"
                  className="w-full rounded-xl bg-[#141416] border border-white/10 px-4 py-3 text-sm text-white placeholder-zinc-400 focus:outline-none focus:border-[#E8925A] transition"
                />
              </div>

              <button
                type="submit"
                disabled={loading || !email.trim()}
                className="w-full rounded-xl bg-white hover:bg-[#E8925A] text-[#0B0B0D] font-semibold text-sm py-3 px-5 flex items-center justify-center gap-2 transition disabled:opacity-40 cursor-pointer"
              >
                <span>
                  {loading ? "Sending code..." : "Send 6-digit login code"}
                </span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="owner-otp-input"
                  className="text-xs font-medium text-zinc-300 flex items-center gap-1.5"
                >
                  <KeyRound className="h-3.5 w-3.5 text-[#E8925A]" aria-hidden="true" />
                  6-digit code sent to {email}
                </label>
                <input
                  id="owner-otp-input"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  autoFocus
                  value={code}
                  onChange={(e) =>
                    setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  placeholder="000000"
                  className="w-full rounded-xl bg-[#141416] border border-white/15 px-4 py-3 text-center font-mono text-2xl tracking-[0.4em] text-[#E8925A] placeholder-zinc-600 focus:outline-none focus:border-[#E8925A] transition"
                />
              </div>

              <button
                type="submit"
                disabled={loading || code.length !== 6}
                className="w-full rounded-xl bg-white hover:bg-[#E8925A] text-[#0B0B0D] font-semibold text-sm py-3 px-5 flex items-center justify-center gap-2 transition disabled:opacity-40 cursor-pointer"
              >
                <span>{loading ? "Verifying..." : "Unlock Console"}</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setStep("email");
                  setCode("");
                  setError(null);
                  setInfo(null);
                }}
                className="w-full text-xs text-zinc-300 hover:text-white py-1 transition cursor-pointer"
              >
                ← Change email or resend
              </button>
            </form>
          )}

          <p className="text-[11px] font-mono text-zinc-400 pt-2 border-t border-white/[0.07]">
            HttpOnly session · 30-day persistence · Strict email allowlist
          </p>
        </div>
      </main>

      <SiteFooter apiDocsHref="/api-docs" />
    </div>
  );
}
