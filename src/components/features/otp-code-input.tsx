"use client";

import React, { useEffect, useRef } from "react";
import { applyOtpInput, digitsFromPaste, OTP_LENGTH } from "@/lib/otp-input";

interface OtpCodeInputProps {
  digits: string[];
  onChange: (digits: string[]) => void;
}

/** Six single-digit boxes with paste, autofill and arrow/backspace navigation. */
export function OtpCodeInput({ digits, onChange }: OtpCodeInputProps) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    refs.current[0]?.focus();
  }, []);

  const focusBox = (index: number | null) => {
    if (index !== null) refs.current[index]?.focus();
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !digits[index] && index > 0) {
      focusBox(index - 1);
    } else if (e.key === "ArrowLeft" && index > 0) {
      focusBox(index - 1);
    } else if (e.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      focusBox(index + 1);
    }
  };

  return (
    <div
      className="grid grid-cols-6 gap-1.5 sm:gap-2"
      onPaste={(e) => {
        const update = digitsFromPaste(e.clipboardData.getData("text"));
        if (!update) return;
        e.preventDefault();
        onChange(update.digits);
        focusBox(update.focusIndex);
      }}
    >
      {digits.map((digit, idx) => (
        <input
          key={idx}
          ref={(el) => {
            refs.current[idx] = el;
          }}
          type="text"
          inputMode="numeric"
          aria-label={`Verification digit ${idx + 1}`}
          maxLength={6}
          value={digit}
          onChange={(e) => {
            const update = applyOtpInput(digits, idx, e.target.value);
            onChange(update.digits);
            focusBox(update.focusIndex);
          }}
          onKeyDown={(e) => handleKeyDown(idx, e)}
          className="h-12 w-full rounded-md bg-[#141417] border border-white/[0.14] text-center font-mono text-base sm:text-lg font-medium text-[#E8925A] focus:border-[#E8925A] transition-colors"
        />
      ))}
    </div>
  );
}
