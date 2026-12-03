"use client";

import { useState } from "react";
import { DashboardState } from "@/lib/dashboard-state";

interface SetupVoiceSectionProps {
  data: DashboardState | null;
  voiceDraft: string;
  voiceDirty: boolean;
  onChangeVoiceDraft: (val: string) => void;
  onSaveVoice: () => Promise<void>;
  onReanalyzeStyle: () => Promise<void>;
  onTrainSamples: (samplesText: string) => Promise<void>;
  onUpdateDefaultTone: (tone: string) => Promise<void>;
}

/** Voice DNA prompt editor, default tone and style-sample training. */
export function SetupVoiceSection({
  data,
  voiceDraft,
  voiceDirty,
  onChangeVoiceDraft,
  onSaveVoice,
  onReanalyzeStyle,
  onTrainSamples,
  onUpdateDefaultTone,
}: SetupVoiceSectionProps) {
  const [sampleBatch, setSampleBatch] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false);

  const handleSave = async () => {
    setVoiceBusy(true);
    try {
      await onSaveVoice();
    } finally {
      setVoiceBusy(false);
    }
  };

  const handleTrain = async () => {
    if (!sampleBatch.trim()) return;
    setVoiceBusy(true);
    try {
      await onTrainSamples(sampleBatch);
      setSampleBatch("");
    } finally {
      setVoiceBusy(false);
    }
  };

  return (
    <section className="xl:col-span-7 xl:border-r border-white/[0.08] p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#F5F4F0]">
            {data?.config?.ownerName || "Tanish"}&apos;s Voice DNA
          </h2>
          <p className="font-mono text-[11px] tabular-nums text-[#8B8A84] mt-0.5">
            {data?.persona?.styleSamples?.length || 0} / 80 real WhatsApp samples learned
          </p>
        </div>
        <select
          aria-label="Default tone"
          value={data?.persona?.defaultTone || "casual"}
          onChange={(e) => void onUpdateDefaultTone(e.target.value)}
          className="w-full sm:w-auto h-10 sm:h-8 rounded-md bg-[#141417] border border-white/[0.1] px-2.5 text-base sm:text-xs text-[#F5F4F0]"
        >
          <option value="casual">Default: Casual Hinglish</option>
          <option value="professional">Default: Professional</option>
        </select>
      </div>

      <div className="space-y-2.5">
        <label htmlFor="voice-dna-textarea" className="sr-only">
          Voice DNA prompt
        </label>
        <textarea
          id="voice-dna-textarea"
          rows={5}
          value={voiceDraft}
          onChange={(e) => onChangeVoiceDraft(e.target.value)}
          className="w-full rounded-md bg-[#141417] border border-white/[0.1] p-3 text-base sm:text-sm text-[#F5F4F0] leading-relaxed focus:border-[#E8925A]"
        />

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={voiceBusy}
            onClick={() => void onReanalyzeStyle()}
            className="h-9 sm:h-8 text-xs font-mono text-[#B4B2AC] hover:text-white px-3 cursor-pointer"
          >
            Re-analyze
          </button>
          <button
            type="button"
            disabled={voiceBusy || !voiceDirty}
            onClick={() => void handleSave()}
            className="h-9 sm:h-8 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] disabled:opacity-30 text-[#09090B] text-xs font-semibold px-3.5 cursor-pointer transition-colors whitespace-nowrap"
          >
            Save DNA
          </button>
        </div>
      </div>

      <div className="pt-5 border-t border-white/[0.08] space-y-2.5">
        <label
          htmlFor="style-samples-textarea"
          className="block font-mono text-[10px] uppercase tracking-wider text-[#8B8A84]"
        >
          Add Clean WhatsApp Style Samples
        </label>
        <textarea
          id="style-samples-textarea"
          rows={3}
          value={sampleBatch}
          onChange={(e) => setSampleBatch(e.target.value)}
          placeholder="Paste 5-10 of your own WhatsApp texts (one per line)..."
          className="w-full rounded-md bg-[#141417] border border-white/[0.1] p-3 text-base sm:text-xs text-[#F5F4F0] placeholder:text-[#8B8A84] focus:border-[#E8925A]"
        />
        <button
          type="button"
          disabled={voiceBusy || !sampleBatch.trim()}
          onClick={() => void handleTrain()}
          className="w-full sm:w-auto h-10 sm:h-9 rounded-md bg-[#F5F4F0] hover:bg-[#E8925A] disabled:opacity-30 text-[#09090B] font-semibold text-xs px-4 transition-colors cursor-pointer"
        >
          {voiceBusy ? "Analyzing..." : "Train on samples"}
        </button>
      </div>
    </section>
  );
}
