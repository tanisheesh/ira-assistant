import { PersonaProfile, StyleSample } from "../types";
import { KEEP, updateJsonKey } from "./cas";
import { DEFAULT_PERSONA } from "./defaults";
import { readKey, STORE_KEYS } from "./redis-core";

const MAX_STYLE_SAMPLES = 80;

function normalizePersona(loaded: Partial<PersonaProfile>): PersonaProfile {
  return {
    ...DEFAULT_PERSONA,
    ...loaded,
    styleSamples: Array.isArray(loaded.styleSamples) ? loaded.styleSamples : [],
    customRules: Array.isArray(loaded.customRules)
      ? loaded.customRules
      : DEFAULT_PERSONA.customRules,
  };
}

export async function getPersonaProfile(forceRefresh = false): Promise<PersonaProfile> {
  const loaded = await readKey<Partial<PersonaProfile>>(
    STORE_KEYS.persona,
    DEFAULT_PERSONA,
    forceRefresh,
    5000
  );
  return normalizePersona(loaded);
}

export async function savePersonaProfile(patch: Partial<PersonaProfile>): Promise<PersonaProfile> {
  return updateJsonKey<PersonaProfile>(STORE_KEYS.persona, DEFAULT_PERSONA, (cur) => ({
    ...normalizePersona(cur),
    ...patch,
  }));
}

export async function appendStyleSample(sample: StyleSample): Promise<PersonaProfile> {
  const lower = sample.text.toLowerCase();
  const saved = await updateJsonKey<PersonaProfile>(STORE_KEYS.persona, DEFAULT_PERSONA, (raw) => {
    const cur = normalizePersona(raw);
    if (cur.styleSamples.some((s) => s.text.toLowerCase() === lower)) return KEEP;
    return {
      ...cur,
      styleSamples: [sample, ...cur.styleSamples].slice(0, MAX_STYLE_SAMPLES),
      samplesSinceAnalysis: (cur.samplesSinceAnalysis || 0) + 1,
    };
  });
  return normalizePersona(saved);
}
