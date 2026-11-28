"use client";

import React, { useState } from "react";
import { ArrowRight, KeyRound, Mail } from "lucide-react";
import { Ira3DModel } from "./Ira3DModel";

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
    <div className="min-h-screen bg-[#0D0C0B] text-[#F5F2EC] flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-5 sm:px-10 pt-6 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="h-2 w-2 rounded-full bg-[#E8925A]" />
          <span className="font-mono text-xs tracking-[0.18em] uppercase text-[#9B948A]">
            Ira · Personal Console
          </span>
        </div>
        <span className="font-mono text-[11px] text-[#9B948A]">
          Owner-Only
        </span>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-5 sm:px-10 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-16 items-center">
        {/* Left: Real Interactive 3D WebGL Model of Ira */}
        <div className="lg:col-span-6 flex justify-center lg:justify-start">
          <Ira3DModel
            variant="hero"
            status={loading ? "thinking" : "online"}
            statusLabel={loading ? "Verifying..." : "Live · 24/7"}
            className="w-full max-w-[300px] sm:max-w-[350px] lg:max-w-[400px]"
          />
        </div>

        {/* Right: Clean Email OTP Gate */}
        <div className="lg:col-span-6 w-full max-w-md mx-auto lg:mx-0 space-y-7">
          <div className="space-y-3">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#E8925A]">
              Tanish&apos;s WhatsApp Assistant
            </p>
            <h1 className="font-serif text-4xl sm:text-5xl text-[#F5F2EC] tracking-tight leading-[1.06]">
              Quietly running your{" "}
              <span className="italic text-[#E8925A]">WhatsApp</span>, 24/7.
            </h1>
            <p className="text-sm text-[#9B948A] leading-relaxed">
              Sign in with your authorized email to access live chat context,
              reminders, long-term memory, and your Voice DNA.
            </p>
          </div>

          {error && (
            <div className="rounded-xl border border-[#F87171]/30 bg-[#F87171]/10 px-4 py-3 text-xs text-[#FCA5A5]">
              {error}
            </div>
          )}

          {info && (
            <div className="rounded-xl border border-[#4ADE80]/25 bg-[#4ADE80]/10 px-4 py-3 text-xs text-[#BBF7D0]">
              {info}
            </div>
          )}

          {step === "email" ? (
            <form onSubmit={handleRequestOtp} className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-medium text-[#9B948A] flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-[#E8925A]" />
                  Owner Email
                </label>
                <input
                  type="email"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your authorized email"
                  className="w-full rounded-xl bg-[#151311] border border-[#F5F2EC]/12 px-4 py-3.5 text-sm text-[#F5F2EC] placeholder-[#9B948A]/50 focus:outline-none focus:border-[#E8925A] transition"
                />
              </div>

              <button
                type="submit"
                disabled={loading || !email.trim()}
                className="w-full rounded-xl bg-[#F5F2EC] hover:bg-[#E8925A] text-[#0D0C0B] font-semibold text-sm py-3.5 px-5 flex items-center justify-center gap-2 transition disabled:opacity-40 cursor-pointer"
              >
                <span>
                  {loading ? "Sending code..." : "Send 6-digit login code"}
                </span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-medium text-[#9B948A] flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-[#E8925A]" />
                  6-digit code sent to {email}
                </label>
                <input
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
                  className="w-full rounded-xl bg-[#151311] border border-[#F5F2EC]/15 px-4 py-3.5 text-center font-mono text-2xl tracking-[0.4em] text-[#E8925A] placeholder-[#9B948A]/30 focus:outline-none focus:border-[#E8925A] transition"
                />
              </div>

              <button
                type="submit"
                disabled={loading || code.length !== 6}
                className="w-full rounded-xl bg-[#F5F2EC] hover:bg-[#E8925A] text-[#0D0C0B] font-semibold text-sm py-3.5 px-5 flex items-center justify-center gap-2 transition disabled:opacity-40 cursor-pointer"
              >
                <span>{loading ? "Verifying..." : "Unlock Console"}</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setStep("email");
                  setCode("");
                  setError(null);
                  setInfo(null);
                }}
                className="w-full text-xs text-[#9B948A] hover:text-[#F5F2EC] py-1 transition cursor-pointer"
              >
                ← Change email or resend
              </button>
            </form>
          )}

          <p className="text-[11px] font-mono text-[#9B948A]/70 pt-2 border-t border-[#F5F2EC]/8">
            HttpOnly session · 30-day persistence · Strict email allowlist
          </p>
        </div>
      </main>
    </div>
  );
}
