"use client";

import React, { useRef, useState } from "react";

interface IraCharacter3DProps {
  /** "hero" for main login screen, "companion" for inside dashboard sidebar/header, "mini" for mobile header */
  variant?: "hero" | "companion" | "mini";
  status?: "online" | "paused" | "thinking" | "qr_ready" | "offline";
  statusLabel?: string;
  hideOverlay?: boolean;
  imageSrc?: string;
  className?: string;
}

/**
 * Interactive 3D Character Stage for Ira.
 * Renders the studio-lit 3D character with smooth pointer-driven perspective tilt,
 * specular warm rim-light tracking, subtle breathing float, and live status indicator.
 */
export function IraCharacter3D({
  variant = "hero",
  status = "online",
  statusLabel,
  hideOverlay = false,
  imageSrc = "/ira-hero.png",
  className = "",
}: IraCharacter3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 35 });
  const [hovered, setHovered] = useState(false);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (variant === "mini" || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width; // 0..1
    const y = (e.clientY - rect.top) / rect.height; // 0..1
    const maxAngle = variant === "hero" ? 8 : 6;
    setTilt({
      rx: (0.5 - y) * maxAngle * 2,
      ry: (x - 0.5) * maxAngle * 2,
      gx: Math.round(x * 100),
      gy: Math.round(y * 100),
    });
  };

  const handlePointerLeave = () => {
    setHovered(false);
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 35 });
  };

  const dotColor =
    status === "online"
      ? "bg-[#4ADE80]"
      : status === "thinking"
        ? "bg-[#E8925A] animate-ping"
        : status === "paused"
          ? "bg-[#F87171]"
          : status === "qr_ready"
            ? "bg-[#FBBF24]"
            : "bg-[#9B948A]";

  const defaultLabel =
    status === "online"
      ? "Active on WhatsApp"
      : status === "thinking"
        ? "Thinking..."
        : status === "paused"
          ? "Paused"
          : status === "qr_ready"
            ? "Awaiting QR Scan"
            : "Standing By";

  if (variant === "mini") {
    return (
      <div className={`relative shrink-0 ${className}`}>
        <div className="h-10 w-10 rounded-full overflow-hidden border border-[#F5F2EC]/15 bg-[#151311]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageSrc}
            alt="Ira 3D Avatar"
            className={`h-full w-full object-cover object-top scale-110 transition duration-500 ${
              status === "paused" ? "grayscale opacity-70" : ""
            }`}
          />
        </div>
        <span
          className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-[#0D0C0B] ${dotColor}`}
        />
      </div>
    );
  }

  const isHero = variant === "hero";

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={handlePointerLeave}
      style={{ perspective: "1000px" }}
      className={`relative select-none ${className}`}
    >
      <div
        style={{
          transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
          transition: hovered
            ? "transform 120ms ease-out"
            : "transform 550ms cubic-bezier(0.22, 1, 0.36, 1)",
          transformStyle: "preserve-3d",
        }}
        className={`relative overflow-hidden border border-[#F5F2EC]/10 bg-[#0D0C0B] ${
          isHero
            ? "rounded-[28px] aspect-[3/4] w-full max-w-[380px] shadow-[0_32px_90px_-24px_rgba(0,0,0,0.85)]"
            : "rounded-2xl aspect-[4/4.3] w-full shadow-[0_20px_50px_-20px_rgba(0,0,0,0.8)]"
        }`}
      >
        {/* Subtle warm studio rim light that responds to pointer */}
        <div
          aria-hidden
          style={{
            background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(232,146,90,0.22), transparent 58%)`,
          }}
          className="pointer-events-none absolute inset-0 z-10 transition-opacity duration-300"
        />

        {/* Character 3D Render */}
        <div className="h-full w-full animate-ira-breathe">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageSrc}
            alt="Ira — 3D Personal Assistant Character"
            className={`h-full w-full object-cover object-top transition duration-700 ${
              status === "paused" ? "grayscale-[65%] brightness-75" : ""
            }`}
          />
        </div>

        {/* Seamless bottom vignette */}
        {!hideOverlay && (
          <>
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-[#0D0C0B] via-[#0D0C0B]/65 to-transparent z-10"
            />

            {/* Restrained bottom presence caption */}
            <div className="absolute inset-x-0 bottom-0 z-20 p-4 flex items-end justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className={`h-2 w-2 rounded-full ${dotColor}`} />
                  <span className="text-[11px] font-mono tracking-wide uppercase text-[#F5F2EC]/80">
                    {statusLabel || defaultLabel}
                  </span>
                </div>
                {isHero && (
                  <p className="font-serif text-2xl text-[#F5F2EC] leading-none mt-1.5">
                    Ira
                  </p>
                )}
              </div>
              {isHero && (
                <span className="text-[11px] font-mono text-[#9B948A]">
                  v2 · 24/7
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
