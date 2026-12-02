import {
  AssistantSettings,
  FocusModeState,
  HistorySyncState,
  MorningBriefConfig,
  PersonaProfile,
  WorkerConnectionStatus,
} from "../types";

export const DEFAULT_PERSONA: PersonaProfile = {
  voiceDna:
    "Warm, sharp urban Indian English with effortless Hinglish cadence—short punchy replies, respectful 'Bhaiya' for seniors, witty banter with peers, zero robotic fluff.",
  defaultTone: process.env.DEFAULT_TONE === "professional" ? "professional" : "casual",
  styleSamples: [],
  samplesSinceAnalysis: 0,
  lastAnalyzedAt: null,
  customRules: [
    "Always write in Latin script (English or Roman Hinglish, never Devanagari).",
    "Always take Tanish's side in groups and speak with female Hinglish grammar.",
  ],
};

export const DEFAULT_WORKER_STATUS: WorkerConnectionStatus = {
  state: "disconnected",
  qrDataUrl: null,
  pairingCode: null,
  ownerJid: null,
  ownerLid: null,
  ownerName: null,
  lastHeartbeat: new Date().toISOString(),
  uptimeSeconds: 0,
  reconnectCount: 0,
  paused: false,
  totalMessagesRead: 0,
  activeChatsCount: 0,
  lastMessageReadAt: null,
};

export const DEFAULT_SETTINGS: AssistantSettings = {
  paused: false,
  updatedAt: new Date().toISOString(),
};

export const DEFAULT_FOCUS_MODE: FocusModeState = {
  active: false,
  reason: "",
  untilISO: null,
  autoReplyInDms: false,
  startedAt: null,
};

export const DEFAULT_MORNING_BRIEF: MorningBriefConfig = {
  enabled: true,
  hour: 8,
  minute: 30,
  lastSentDate: null,
};

export const DEFAULT_HISTORY_SYNC: HistorySyncState = {
  phase: "idle",
  waSyncProgress: 0,
  totalMessagesReceived: 0,
  totalChatsDiscovered: 0,
  chatsQueuedForDigest: 0,
  chatsDigested: 0,
  memoriesExtracted: 0,
  styleSamplesLearned: 0,
  currentChatBeingRead: null,
  startedAt: null,
  completedAt: null,
  lastUpdatedAt: new Date().toISOString(),
};
