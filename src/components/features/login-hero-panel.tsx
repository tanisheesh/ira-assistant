/** Desktop-only studio portrait beside the sign-in form. */
export function LoginHeroPanel() {
  return (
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
              maskImage: "radial-gradient(ellipse 68% 80% at 50% 54%, black 52%, transparent 94%)",
              WebkitMaskImage:
                "radial-gradient(ellipse 68% 80% at 50% 54%, black 52%, transparent 94%)",
            }}
          />
        </div>
      </div>

      <div className="border-t border-white/[0.08] bg-[#0B0B0D]/90 px-8 py-4 flex items-center justify-between font-mono text-[11px] text-ink-muted">
        <span>Claude Haiku 4.5 + Groq</span>
        <span>Whisper Voice &amp; Vision</span>
        <span>6-Layer Anti-Ban</span>
      </div>
    </section>
  );
}
