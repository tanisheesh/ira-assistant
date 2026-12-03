"use client";

import { useState } from "react";
import { z } from "zod";

const authResponseSchema = z.object({
  ok: z.boolean().optional(),
  email: z.string().optional(),
  message: z.string().optional(),
});

type AuthResponse = z.infer<typeof authResponseSchema>;

async function postAuth(
  path: string,
  body: Record<string, string>
): Promise<{ ok: boolean; json: AuthResponse }> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const parsed = authResponseSchema.safeParse(await res.json());
  const json = parsed.success ? parsed.data : {};
  return { ok: res.ok && json.ok === true, json };
}

/** Owner email → one-time code sign-in flow against `/api/auth/*`. */
export function useLogin(onAuthenticated: (email: string) => void) {
  const [email, setEmail] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const requestOtp = async () => {
    if (!email.trim() || loading) return;
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const { ok, json } = await postAuth("/api/auth/request-otp", { email: email.trim() });
      if (!ok) {
        setError(json.message || "Access restricted to owner email.");
        return;
      }
      setInfo(json.message || "6-digit code sent.");
      setStep("code");
    } catch {
      setError("Connection error. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const verifyOtp = async (code: string) => {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const { ok, json } = await postAuth("/api/auth/verify-otp", {
        email: email.trim(),
        code,
      });
      if (!ok) {
        setError(json.message || "Invalid code.");
        return;
      }
      onAuthenticated(json.email || email.trim());
    } catch {
      setError("Verification failed. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const backToEmail = () => {
    setStep("email");
    setError(null);
    setInfo(null);
  };

  return { email, setEmail, step, loading, error, info, requestOtp, verifyOtp, backToEmail };
}
