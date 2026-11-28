import { callAIJson, callAIText } from "./ai-client";
import { setAntiBanPausedLocal } from "./anti-ban";
import { findRelevantCrossChatDossiers } from "./history-sync";
import {
  extractMemoriesInBackground,
  retrieveRelevantMemories,
} from "./memory";
import {
  appendAssistantSignature,
  detectWakeInvocation,
  formatOutgoingMentions,
  getAssistantName,
  getOwnerName,
  humanizeTextMentions,
  isAssistantOwnOutput,
  normalizeJid,
  parseMentions,
} from "./mentions";
import {
  analyzeAndUpdateVoiceDna,
  buildPersonaPromptSection,
  captureOwnerStyleSample,
  detectGroupVibe,
} from "./persona";
import { scheduleQStashCallback } from "./scheduler";
import {
  addReminder,
  addTask,
  appendActivityLog,
  appendChatHistory,
  deleteMemoryNote,
  flushDirtyChatHistories,
  getAssistantSettings,
  getChatHistory,
  getChatMeta,
  getPersonaProfile,
  listAllMemories,
  listReminders,
  listTasks,
  setAssistantPaused,
  updateReminder,
  updateReminderStatus,
  updateTaskStatus,
  upsertChatMeta,
  upsertMemoryNote,
} from "./store";
import {
  ChatHistoryEntry,
  ChatToneMode,
  IncomingWhatsAppMessage,
  IraProcessResult,
  MemoryCategory,
  MentionedUser,
  RecurrenceRule,
  ScheduledReminder,
} from "./types";

interface IraRouterSchema {
  action:
    | "schedule_reminder"
    | "snooze_reminder"
    | "list_reminders"
    | "cancel_reminder"
    | "add_task"
    | "list_tasks"
    | "complete_task"
    | "delete_task"
    | "save_memory"
    | "forget_memory"
    | "list_memories"
    | "set_chat_tone"
    | "learn_style"
    | "pause_assistant"
    | "resume_assistant"
    | "conversational_reply";
  /** Used ONLY for tool actions (reminders, tasks, memory confirm, pause/resume) */
  instantReply?: string;
  /** Brief intent hint passed to Stage-2 Witty Writer when action === "conversational_reply" */
  replyIntent?: string;
  reminder?: {
    triggerAtISO: string;
    readableTime: string;
    recurrence?: RecurrenceRule;
    deliverToOwnerDm?: boolean;
    taskDescription: string;
    scheduledMessage: string;
  };
  snooze?: {
    query?: string;
    minutes: number;
  };
  cancelReminderIdOrQuery?: string;
  task?: {
    title: string;
    assigneeName?: string;
    dueTime?: string;
  };
  taskQuery?: string;
  memory?: {
    category?: MemoryCategory;
    key: string;
    content: string;
    personName?: string;
    tags?: string[];
  };
  memoryQuery?: string;
  chatTone?: ChatToneMode;
}

export function getCurrentTimezoneContext(
  tz = process.env.TIMEZONE || "Asia/Kolkata"
) {
  const now = new Date();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  const parts = Object.fromEntries(
    formatter.formatToParts(now).map((p) => [p.type, p.value])
  );
  const offset =
    tz === "Asia/Kolkata" || tz === "Asia/Calcutta" ? "+05:30" : "Z";
  const localISO = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;

  const readable = now.toLocaleString("en-IN", {
    timeZone: tz,
    dateStyle: "full",
    timeStyle: "medium",
  });

  return { now, localISO, readable, timezone: tz, offset };
}

/**
 * Formats a chat line cleanly, explicitly recognizing other AI assistants (like Tara!)
 * so Ira clearly distinguishes between human senders and their assistants.
 */
function formatTranscriptLine(
  c: ChatHistoryEntry,
  tz: string,
  mentionNames: Record<string, string>
): string {
  const timeShort = new Date(c.timestamp).toLocaleTimeString("en-IN", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  const assistantMatch = c.text.match(/>\s*Message from\s+([^,\n]+)/i);
  const speakerLabel = assistantMatch
    ? `${c.senderName} [via ${assistantMatch[1].trim()}, AI Assistant]`
    : `${c.senderName}${c.fromMe ? " (Tanish / OWNER)" : ""}`;
  const cleanText = humanizeTextMentions(
    c.text.replace(/\n*>\s*Message from[^\n]*/gi, "").trim(),
    mentionNames
  );
  return `[${timeShort}] ${speakerLabel}: ${cleanText}`;
}

/**
 * Fast ~180ms Intent Gate when "Ira" appears in the MIDDLE or END of Tanish's message
 * (e.g. "Nice, aapke Tara ke tarah meri Ira bhi ban ke ready hai" or "kal 2 baje yaad dilana ira").
 */
async function shouldIraRespondInline(params: {
  messageText: string;
  quotedText?: string;
  recentTranscript: string;
  assistantName: string;
  ownerName: string;
}): Promise<boolean> {
  // Fast deterministic YES if it clearly ends with "ira" as a command ("... yaad dilana ira")
  const escaped = params.assistantName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`(?:,|\\s)${escaped}[.!?\\s]*$`, "i").test(params.messageText)) {
    return true;
  }

  const gate = await callAIJson<{ shouldRespond: boolean; reason?: string }>({
    mode: "fast",
    temperature: 0.1,
    maxTokens: 120,
    messages: [
      {
        role: "system",
        content: `You are a fast wake-word gate for ${params.assistantName} (${params.ownerName}'s WhatsApp AI assistant).
${params.ownerName} mentioned "${params.assistantName}" inside a message. Decide if ${params.assistantName} SHOULD chime in / respond right now!
Return { "shouldRespond": true } when:
- ${params.ownerName} is giving ${params.assistantName} a command/task/reminder anywhere in the sentence
- ${params.ownerName} is introducing or showing off ${params.assistantName} to the group (e.g. "aapke Tara ke tarah meri Ira bhi ban ke ready hai") so a crisp playful intro/chime-in makes the moment awesome!
- ${params.ownerName} is asking ${params.assistantName} to answer, roast, or react to something.
Return { "shouldRespond": false } when:
- ${params.ownerName} is telling someone about fixing/debugging ${params.assistantName} ("koi nahi first day h Ira theek ho jayegi", "Ira ko update kar raha hu") where chiming in would interrupt or be awkward.
Respond ONLY in JSON: { "shouldRespond": boolean, "reason": "short string" }`,
      },
      {
        role: "user",
        content: `RECENT CHAT:\n${params.recentTranscript || "(none)"}\n\n${params.ownerName}'S MESSAGE:\n"${params.messageText}"${
          params.quotedText ? `\n(Quoting: "${params.quotedText}")` : ""
        }`,
      },
    ],
  });

  return Boolean(gate?.data?.shouldRespond);
}

/**
 * Deterministic offline fallback (used ONLY if both Gemini & Groq are unreachable)
 */
function buildFallbackDecision(
  command: string,
  mentions: MentionedUser[],
  tzContext: ReturnType<typeof getCurrentTimezoneContext>
): IraRouterSchema {
  const lower = command.toLowerCase();

  if (/\b(pause|sleep|mute|chup)\b/i.test(lower)) {
    return {
      action: "pause_assistant",
      instantReply:
        "Done, silent mode par ja rahi hu 🤫 Wapas bulana ho toh `Ira resume` likh dena!",
    };
  }
  if (/\b(resume|wake|unmute|chalu)\b/i.test(lower)) {
    return {
      action: "resume_assistant",
      instantReply: "Back online! ⚡ Batao kya karna hai?",
    };
  }
  if (lower.includes("remind") || lower.includes("yaad dila")) {
    const mentionTag =
      mentions.length > 0
        ? `@${mentions[0].displayName || mentions[0].bareId}`
        : "you";
    const triggerDate = new Date(tzContext.now.getTime() + 60_000);
    return {
      action: "schedule_reminder",
      instantReply: `Done! ✅ I'll remind ${mentionTag} shortly.`,
      reminder: {
        triggerAtISO: triggerDate.toISOString(),
        readableTime: "soon",
        recurrence: "none",
        deliverToOwnerDm: false,
        taskDescription: command,
        scheduledMessage: `Hey ${mentionTag}! 👋 Quick reminder: ${command}`,
      },
    };
  }
  return {
    action: "conversational_reply",
    instantReply: "Hey! Ready hu, batao kya scene hai?",
  };
}

/**
 * Main 2-Stage High-IQ Entrypoint for Ira on WhatsApp:
 *
 * Stage 0: Loop Shield + Chat History + Strict Owner-Only (`fromMe === true`) + Smart Wake (Direct / Inline Gate / Self-Chat)
 * Stage 1: Fast Tool Router (detects Reminders, Tasks, Memory, Tone, Kill Switch vs Conversational Reply)
 * Stage 2: Unchained Witty Writer (`Gemini 3.8/2.5 Flash` -> `Groq Qwen 3.8 27B / Llama 3.3 70B`, NO JSON cage, temp 0.72!)
 *          with full A-to-Z chat dossier, exact quoted target, female Ira persona, Bhaiya honorifics, & cross-chat memory!
 */
export async function processIncomingMessage(
  msg: IncomingWhatsAppMessage,
  options: { mode?: "whatsapp-socket" | "display" } = {}
): Promise<IraProcessResult> {
  const startTime = Date.now();
  const assistantName = getAssistantName();
  const ownerName = getOwnerName();
  const mode = options.mode || "whatsapp-socket";
  const isGroup = msg.isGroup ?? msg.chatId.endsWith("@g.us");
  const isSelfChat = Boolean(
    !isGroup &&
      msg.ownerJid &&
      normalizeJid(msg.chatId) === normalizeJid(msg.ownerJid)
  );

  // 1. Loop protection: NEVER react to Ira's own signature
  if (isAssistantOwnOutput(msg.text, assistantName)) {
    return { triggered: false };
  }

  // 2. Capture every normal message into RAM-buffered chat history
  if (msg.text && msg.text.trim()) {
    await appendChatHistory(
      msg.chatId,
      {
        senderName:
          msg.senderName ||
          (msg.fromMe ? ownerName : msg.senderJid.split("@")[0]),
        senderJid: msg.senderJid,
        text: msg.text,
        timestamp: new Date(msg.timestamp || Date.now()).toISOString(),
        fromMe: msg.fromMe,
      },
      false
    );
  }

  // 3. STRICT OWNER-ONLY CHECK
  if (!msg.fromMe) {
    return { triggered: false };
  }

  // 4. Smart Wake Detection (Direct prefix / @Ira / Inline mention / Self-Chat auto-trigger!)
  const wake = detectWakeInvocation(msg.text, assistantName);
  let effectiveCommand = "";
  let bareInvocation = false;

  if (wake) {
    if (wake.mode === "inline") {
      // Run fast ~180ms intent gate before chiming in on a mid-sentence mention
      const tzCtx = getCurrentTimezoneContext();
      const recent = await getChatHistory(msg.chatId, 10);
      const recentStr = recent
        .map((c) => formatTranscriptLine(c, tzCtx.timezone, msg.mentionNames || {}))
        .join("\n");
      const shouldRespond = await shouldIraRespondInline({
        messageText: msg.text,
        quotedText: msg.quotedText,
        recentTranscript: recentStr,
        assistantName,
        ownerName,
      });
      if (!shouldRespond) {
        void captureOwnerStyleSample(msg.text, isGroup);
        return { triggered: false };
      }
      effectiveCommand = msg.text.trim();
    } else {
      effectiveCommand = wake.command;
      bareInvocation = wake.bareInvocation;
    }
  } else if (isSelfChat && mode === "whatsapp-socket") {
    // In Tanish's Self-Chat ("Message Yourself"), no wake word required!
    effectiveCommand = msg.text.trim();
  } else {
    // Normal outgoing message -> silently learn clean Voice DNA sample
    void captureOwnerStyleSample(msg.text, isGroup);
    return { triggered: false };
  }

  // 5. Kill Switch check (allow "Ira resume" even while paused!)
  const settings = await getAssistantSettings();
  const isResumeCommand = /\b(resume|wake|unmute|start|chalu)\b/i.test(
    effectiveCommand
  );
  if (settings.paused && !isResumeCommand) {
    return { triggered: false, paused: true };
  }

  void flushDirtyChatHistories([msg.chatId]);

  // 6. Gather FULL Context: ChatMeta + Dossier + Mentions + Last 25 Messages + Cross-Chat Dossiers + 3-Layer Memories
  const chatMeta = await getChatMeta(msg.chatId);
  const resolvedChatName = msg.chatName || chatMeta?.name || msg.chatId;
  const combinedMentionNames: Record<string, string> = {
    ...(chatMeta?.participantNames || {}),
    ...(msg.mentionNames || {}),
  };
  const groupParticipantJids =
    msg.groupParticipantJids && msg.groupParticipantJids.length > 0
      ? msg.groupParticipantJids
      : chatMeta?.participantJids || [];

  const mentions = parseMentions(
    msg.text,
    msg.mentionedJids,
    combinedMentionNames,
    groupParticipantJids
  );

  const tzContext = getCurrentTimezoneContext();
  const [recentChat, recentTasks, activeReminders, persona] = await Promise.all([
    getChatHistory(msg.chatId, 26),
    listTasks(msg.chatId),
    listReminders(msg.chatId, "pending"),
    getPersonaProfile(),
  ]);

  const cleanHumanCommand = humanizeTextMentions(
    effectiveCommand,
    combinedMentionNames
  );

  const [relevantMemories, crossChatDossiers] = await Promise.all([
    retrieveRelevantMemories({
      chatId: msg.chatId,
      query: cleanHumanCommand || msg.quotedText || resolvedChatName,
      mentionedNames: mentions.map((m) => m.displayName || m.bareId),
      recentChat,
      limit: 15,
    }),
    findRelevantCrossChatDossiers({
      currentChatId: msg.chatId,
      query: cleanHumanCommand || msg.quotedText || "",
      mentionedNames: mentions.map((m) => m.displayName || m.bareId),
      limit: 4,
    }),
  ]);

  const groupVibe = detectGroupVibe({
    chatName: resolvedChatName,
    isGroup,
    chatMeta,
    recentChat,
  });

  // Identify exact Target Message if Tanish quoted someone OR said "reply to him" OR wrote bare "ira"
  const lastOtherMsg = [...recentChat]
    .reverse()
    .find((m) => !m.fromMe && m.text.trim().length > 0);

  let targetBlock = "";
  if (msg.quotedText) {
    const cleanQuoted = humanizeTextMentions(
      msg.quotedText,
      combinedMentionNames
    );
    const quotedAssistant = msg.quotedText.match(/>\s*Message from\s+([^,\n]+)/i);
    const quotedBy = quotedAssistant
      ? `${msg.quotedSenderName || "Someone"} (via ${quotedAssistant[1].trim()}, AI Assistant)`
      : msg.quotedSenderName || "a group member";
    targetBlock = `QUOTED TARGET MESSAGE (CRITICAL — ${ownerName} specifically replied to THIS message!):\n- Sent by: ${quotedBy}\n- Message: "${cleanQuoted}"`;
  } else if (
    (bareInvocation || /\b(reply\s+to\s+him|reply\s+to\s+her|isko\s+reply|reply\s+kar|jawab\s+de|answer\s+him)\b/i.test(cleanHumanCommand)) &&
    lastOtherMsg
  ) {
    targetBlock = `MOST RECENT MESSAGE FROM ANOTHER MEMBER TO RESPOND TO:\n- ${formatTranscriptLine(lastOtherMsg, tzContext.timezone, combinedMentionNames)}`;
  }

  const recentTranscriptStr =
    recentChat.length > 0
      ? recentChat
          .slice(-22)
          .map((c) =>
            formatTranscriptLine(c, tzContext.timezone, combinedMentionNames)
          )
          .join("\n")
      : "(No prior messages cached yet)";

  const mentionContextStr =
    mentions.length > 0
      ? mentions
          .map((m) =>
            m.displayName
              ? `- Tag this person as "@${m.displayName}" (system converts it into a clickable blue WhatsApp tag!)`
              : `- Tag this person as "@${m.bareId}" (WhatsApp automatically shows their name in blue; NEVER write "@?"!)`
          )
          .join("\n")
      : "None explicitly tagged";

  const memoriesBlock =
    relevantMemories.length > 0
      ? relevantMemories
          .map(
            (m) =>
              `- [${m.category}${m.personName ? ` / ${m.personName}` : ""}] ${m.key}: ${m.content}`
          )
          .join("\n")
      : "(None)";

  const crossChatBlock =
    crossChatDossiers.length > 0
      ? `\nCONNECTED PAST CONTEXT FROM OTHER CHATS:\n${crossChatDossiers
          .map((d) => `- [${d.chatName}]: ${d.summary}`)
          .join("\n")}`
      : "";

  // =========================================================================
  // STAGE 1: FAST ACTION ROUTER (Decides Tool Action vs Conversational Reply)
  // =========================================================================
  const routerSystem = `You are the fast action router for ${assistantName} (${ownerName}'s WhatsApp AI assistant).
CURRENT TIME: ${tzContext.localISO} (${tzContext.timezone}, ${tzContext.readable})
CHAT: "${resolvedChatName}" (${isGroup ? "Group" : "DM"})
MENTIONS:
${mentionContextStr}
PENDING REMINDERS: ${JSON.stringify(activeReminders.slice(0, 6).map((r) => ({ id: r.id, triggerAt: r.triggerAt, task: r.taskDescription })))}
TASKS: ${JSON.stringify(recentTasks.slice(0, 8).map((t, i) => ({ index: i + 1, id: t.id, title: t.title, status: t.status })))}

Choose "conversational_reply" for ALL banter, introductions, roasts, replying to someone, answering questions, summaries, recalling facts, or bare "${assistantName}" invocations!
Choose a specific tool action ONLY when ${ownerName} explicitly wants to:
- schedule_reminder / snooze_reminder / list_reminders / cancel_reminder
- add_task / list_tasks / complete_task / delete_task
- save_memory / forget_memory / list_memories
- set_chat_tone ("formal rehna" / "casual hinglish")
- learn_style / pause_assistant / resume_assistant

For "schedule_reminder":
- Compute exact future ISO "triggerAtISO" in ${tzContext.timezone} (${tzContext.offset}) relative to ${tzContext.localISO}.
- Preserve exact "@Name" or "@<bareId>" tags in instantReply & scheduledMessage.
- Use female Hinglish/English assistant grammar ("kar dungi", "I'll remind..."). NEVER include "> Message from ${assistantName}...".

Respond ONLY in valid JSON matching:
{
  "action": "schedule_reminder" | "snooze_reminder" | "list_reminders" | "cancel_reminder" | "add_task" | "list_tasks" | "complete_task" | "delete_task" | "save_memory" | "forget_memory" | "list_memories" | "set_chat_tone" | "learn_style" | "pause_assistant" | "resume_assistant" | "conversational_reply",
  "replyIntent": "short 1-line note of what Ira should reply about (for conversational_reply)",
  "instantReply": "short confirmation message (for tool actions only)",
  "reminder": { "triggerAtISO": "...", "readableTime": "...", "recurrence": "none|daily|weekdays|weekly|monthly", "deliverToOwnerDm": false, "taskDescription": "...", "scheduledMessage": "..." },
  "snooze": { "query": "...", "minutes": 15 },
  "cancelReminderIdOrQuery": "...",
  "task": { "title": "...", "assigneeName": "...", "dueTime": "..." },
  "taskQuery": "...",
  "memory": { "category": "owner_profile|people|chat_specific|general_notes", "key": "...", "content": "...", "personName": "...", "tags": [] },
  "memoryQuery": "...",
  "chatTone": "auto|casual|professional"
}`;

  const routerUser = `${
    bareInvocation
      ? `${ownerName} invoked you with bare "${assistantName}" (no extra text).`
      : `${ownerName} said: "${cleanHumanCommand}"`
  }${targetBlock ? `\n\n${targetBlock}` : ""}\n\nRECENT CHAT (last 6):\n${recentChat
    .slice(-6)
    .map((c) => formatTranscriptLine(c, tzContext.timezone, combinedMentionNames))
    .join("\n")}`;

  const routed = await callAIJson<IraRouterSchema>({
    mode: "primary",
    temperature: 0.15,
    maxTokens: 900,
    messages: [
      { role: "system", content: routerSystem },
      { role: "user", content: routerUser },
    ],
  });

  const decision: IraRouterSchema =
    routed?.data || buildFallbackDecision(cleanHumanCommand, mentions, tzContext);

  let replyBody = decision.instantReply || "";
  let scheduledReminderObj: ScheduledReminder | undefined;

  // =========================================================================
  // STAGE 2: EXECUTE TOOL ACTION OR RUN UNCHAINED WITTY WRITER!
  // =========================================================================
  switch (decision.action) {
    case "conversational_reply": {
      const personaBlock = buildPersonaPromptSection(
        persona,
        chatMeta,
        groupVibe
      );
      const writerSystem = `${personaBlock}

CURRENT TIME: ${tzContext.readable} (${tzContext.timezone})
CHAT: "${resolvedChatName}" (${isGroup ? "WhatsApp Group" : isSelfChat ? "Tanish's Self-Chat" : "Direct Message"})

A-TO-Z PAST HISTORY DOSSIER OF THIS CHAT:
${chatMeta?.historySummary || "(No deep historical archive yet)"}

RECENT CHAT TRANSCRIPT (Read EVERY speaker carefully — pay close attention to who is talking to whom!):
${recentTranscriptStr}
${crossChatBlock}

RELEVANT LONG-TERM MEMORIES:
${memoriesBlock}

MENTION TAGS AVAILABLE FOR THIS REPLY:
${mentionContextStr}

STRICT WRITING RULES:
1. Write ONLY the exact WhatsApp message body as **${assistantName}** (NO JSON, NO quotes wrapping the whole reply, NO "> Message from ${assistantName}..." footer — the system appends it automatically).
2. NEVER use Devanagari/Hindi Unicode script — strictly English or Roman Hinglish (Latin alphabet).
3. ALWAYS speak as **${assistantName}** (female grammar in Hinglish: "ready hu", "kar dungi", "dekh leti hu", "bata dungi"). NEVER slip into masculine grammar and NEVER parrot/repeat another member's message!
4. LOYALTY CHECK BEFORE WRITING: Always defend and hype ${ownerName}! Reply directly to the other person (quoted sender / teaser) and turn any banter or roast back onto THEM — NEVER mock or roast ${ownerName}!
5. If ${ownerName} quoted a message or wrote bare "${assistantName}" or "reply to him", respond DIRECTLY to the quoted/target message with real wit, brains, and full context!
6. If ${ownerName} mentioned you mid-sentence introducing you (like comparing you to Tara), make a sharp, confident, charming 1-2 sentence entrance!
7. Keep messages natural and punchy (2–3 crisp lines max unless summarizing a long thread with bullet points). Use emojis tastefully (1–2 max). Never output "@?".`;

      const writerUser = `${
        bareInvocation
          ? `${ownerName} tagged/called you ("${assistantName}") pointing at the conversation/quoted message below. Step in naturally and respond smartly!`
          : `${ownerName}'s message: "${cleanHumanCommand}"`
      }${targetBlock ? `\n\n${targetBlock}` : ""}${
        decision.replyIntent ? `\n\nIntent hint: ${decision.replyIntent}` : ""
      }`;

      const written = await callAIText({
        mode: "chat",
        temperature: 0.72,
        maxTokens: 650,
        messages: [
          { role: "system", content: writerSystem },
          { role: "user", content: writerUser },
        ],
      });

      replyBody =
        written?.text?.replace(/^["']|["']$/g, "").trim() ||
        decision.instantReply ||
        "Ready hu! Batao kya karna hai?";
      break;
    }

    case "pause_assistant": {
      await setAssistantPaused(true);
      setAntiBanPausedLocal(true);
      replyBody =
        replyBody ||
        "Done, main silent mode par ja rahi hu 🤫 Wapas bulana ho toh `Ira resume` likh dena!";
      break;
    }

    case "resume_assistant": {
      await setAssistantPaused(false);
      setAntiBanPausedLocal(false);
      replyBody = replyBody || "Back online! ⚡ Batao kya scene hai?";
      break;
    }

    case "set_chat_tone": {
      const nextTone: ChatToneMode = decision.chatTone || "casual";
      await upsertChatMeta(msg.chatId, {
        name: resolvedChatName,
        isGroup,
        tone: nextTone,
      });
      replyBody =
        replyBody ||
        (nextTone === "professional"
          ? "Got it! ✅ Keeping it sharp & professional in this chat."
          : "Done! Ab is chat mein chill Hinglish vibe rakhenge 😎");
      break;
    }

    case "learn_style": {
      const updatedPersona = await analyzeAndUpdateVoiceDna(true);
      replyBody =
        updatedPersona.styleSamples.length >= 3
          ? `Style DNA updated! 🧠 Analyzed ${updatedPersona.styleSamples.length} real messages.\n\n*Learned Vibe:* ${updatedPersona.voiceDna}`
          : `Abhi sirf ${updatedPersona.styleSamples.length} clean samples capture hue hain — thodi normal chatting ke baad dubara try karo ya Dashboard se train kar do!`;
      break;
    }

    case "schedule_reminder": {
      if (decision.reminder) {
        const formattedReminderMsg = formatOutgoingMentions(
          decision.reminder.scheduledMessage,
          mentions,
          mode,
          groupParticipantJids,
          combinedMentionNames
        );
        const mentionNamesMap: Record<string, string> = {};
        for (const m of mentions) {
          if (m.displayName) mentionNamesMap[m.jid] = m.displayName;
        }

        const deliverToDm = Boolean(
          decision.reminder.deliverToOwnerDm && msg.ownerJid
        );

        const newReminder: ScheduledReminder = {
          id: `rem_${Date.now().toString(36)}`,
          chatId: msg.chatId,
          chatName: resolvedChatName,
          targetChatId: deliverToDm ? msg.ownerJid : msg.chatId,
          targetChatName: deliverToDm
            ? `${ownerName} (Personal DM)`
            : resolvedChatName,
          createdAt: new Date().toISOString(),
          triggerAt: decision.reminder.triggerAtISO,
          recurrence: decision.reminder.recurrence || "none",
          taskDescription: decision.reminder.taskDescription,
          reminderMessage: formattedReminderMsg.text,
          mentionedJids: deliverToDm ? [] : formattedReminderMsg.mentionedJids,
          mentionNames: mentionNamesMap,
          status: "pending",
          occurrenceCount: 0,
        };

        const qstashId = await scheduleQStashCallback(newReminder);
        if (qstashId) newReminder.qstashMessageId = qstashId;

        await addReminder(newReminder);
        scheduledReminderObj = newReminder;
      }
      break;
    }

    case "snooze_reminder": {
      const mins = Math.max(1, decision.snooze?.minutes || 15);
      const allChatReminders = await listReminders(msg.chatId);
      const query = (decision.snooze?.query || "").toLowerCase();
      const target =
        allChatReminders.find(
          (r) =>
            (r.status === "pending" || r.status === "sent") &&
            (!query || r.taskDescription.toLowerCase().includes(query))
        ) || allChatReminders[0];

      if (target) {
        const newTrigger = new Date(Date.now() + mins * 60_000).toISOString();
        const updated = await updateReminder(target.id, {
          triggerAt: newTrigger,
          status: "pending",
        });
        if (updated) {
          void scheduleQStashCallback(updated);
          replyBody =
            replyBody ||
            `Snoozed *"${target.taskDescription}"* by ${mins} mins! ⏰`;
        }
      } else {
        replyBody = "Koi recent reminder nahi mila snooze karne ke liye.";
      }
      break;
    }

    case "list_reminders": {
      const pending = await listReminders(msg.chatId, "pending");
      if (pending.length === 0) {
        replyBody = "Is chat mein abhi koi pending reminder nahi hai! ✨";
      } else {
        const lines = pending.map((r, idx) => {
          const timeStr = new Date(r.triggerAt).toLocaleString("en-IN", {
            timeZone: tzContext.timezone,
            hour: "numeric",
            minute: "2-digit",
            hour12: true,
            day: "numeric",
            month: "short",
          });
          const recBadge =
            r.recurrence && r.recurrence !== "none" ? ` [${r.recurrence}]` : "";
          return `${idx + 1}. ⏰ *${timeStr}*${recBadge} — ${r.taskDescription}`;
        });
        replyBody = `📋 *Pending Reminders (${pending.length}):*\n${lines.join("\n")}`;
      }
      break;
    }

    case "cancel_reminder": {
      const pending = await listReminders(msg.chatId, "pending");
      const query = (decision.cancelReminderIdOrQuery || "").toLowerCase();
      if (query === "all") {
        for (const r of pending) {
          await updateReminderStatus(r.id, "cancelled");
        }
        replyBody = `Done! Cancelled all ${pending.length} pending reminders. ✅`;
      } else {
        const target =
          pending.find(
            (r) =>
              r.id.toLowerCase().includes(query) ||
              r.taskDescription.toLowerCase().includes(query)
          ) || pending[0];

        if (target) {
          await updateReminderStatus(target.id, "cancelled");
          replyBody = `Cancelled reminder: *"${target.taskDescription}"* ✅`;
        } else {
          replyBody = "Koi matching pending reminder nahi mila cancel karne ke liye.";
        }
      }
      break;
    }

    case "add_task": {
      const title = decision.task?.title || cleanHumanCommand;
      const assigneeMention = mentions[0];
      await addTask({
        id: `task_${Date.now().toString(36)}`,
        chatId: msg.chatId,
        chatName: resolvedChatName,
        title,
        assigneeJid: assigneeMention?.jid,
        assigneeName:
          decision.task?.assigneeName ||
          assigneeMention?.displayName ||
          assigneeMention?.bareId,
        dueTime: decision.task?.dueTime,
        status: "pending",
        createdAt: new Date().toISOString(),
      });
      replyBody = replyBody || `Added to Master Task List: *${title}* ✅`;
      break;
    }

    case "list_tasks": {
      const tasks = await listTasks(msg.chatId);
      if (tasks.length === 0) {
        replyBody =
          "📋 *Master Task List khali hai!* `Ira add task <title>` likh kar add kar sakte ho.";
      } else {
        const lines = tasks.map((t, idx) => {
          const icon = t.status === "done" ? "✅" : "⬜";
          const assignee = t.assigneeName ? ` _(@${t.assigneeName})_` : "";
          return `${idx + 1}. ${icon} ${t.title}${assignee}`;
        });
        replyBody = `📋 *Master Task List (${tasks.filter((t) => t.status === "pending").length} pending):*\n${lines.join("\n")}`;
      }
      break;
    }

    case "complete_task": {
      const updated = await updateTaskStatus(
        decision.taskQuery || "1",
        "done",
        msg.chatId
      );
      if (updated) {
        replyBody = `Marked done: ✅ *${updated.title}*`;
      }
      break;
    }

    case "delete_task": {
      const removed = await updateTaskStatus(
        decision.taskQuery || "1",
        "delete",
        msg.chatId
      );
      if (removed) {
        replyBody = `Removed from Master Task List: 🗑️ *${removed.title}*`;
      }
      break;
    }

    case "save_memory": {
      if (decision.memory) {
        const nowIso = new Date().toISOString();
        const cat: MemoryCategory = decision.memory.category || "general_notes";
        await upsertMemoryNote({
          id: `mem_${Date.now().toString(36)}`,
          category: cat,
          key: decision.memory.key,
          content: decision.memory.content,
          personName: decision.memory.personName,
          tags: decision.memory.tags || [],
          chatId: cat === "chat_specific" ? msg.chatId : undefined,
          chatName: cat === "chat_specific" ? resolvedChatName : undefined,
          source: "explicit",
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
      replyBody = replyBody || "Yaad rakh liya! 🧠";
      break;
    }

    case "forget_memory": {
      const deleted = await deleteMemoryNote(
        decision.memoryQuery || cleanHumanCommand
      );
      replyBody = deleted
        ? `Bhool gayi! 🗑️ Removed memory: *${deleted.key}*`
        : "Is naam se koi saved memory nahi mili.";
      break;
    }

    case "list_memories": {
      const allMems = await listAllMemories();
      if (allMems.length === 0) {
        replyBody = "Abhi koi memory saved nahi hai! `Ira yaad rakhna ...` bol kar save kar sakte ho.";
      } else {
        const lines = allMems
          .slice(0, 12)
          .map((m, i) => `${i + 1}. 🧠 *[${m.category}] ${m.key}:* ${m.content}`);
        replyBody = `🧠 *Saved Memories (${allMems.length}):*\n${lines.join("\n")}`;
      }
      break;
    }

    default:
      break;
  }

  // Format outgoing mentions for WhatsApp socket (exact clickable blue tag!) + clean display for logs
  const formattedOut = formatOutgoingMentions(
    replyBody,
    mentions,
    mode,
    groupParticipantJids,
    combinedMentionNames
  );
  const formattedDisplay = formatOutgoingMentions(
    replyBody,
    mentions,
    "display",
    groupParticipantJids,
    combinedMentionNames
  );
  const finalReply = appendAssistantSignature(
    formattedOut.text,
    assistantName,
    ownerName
  );
  const finalDisplayReply = appendAssistantSignature(
    formattedDisplay.text,
    assistantName,
    ownerName
  );
  const latencyMs = Date.now() - startTime;

  await appendChatHistory(
    msg.chatId,
    {
      senderName: `${ownerName} (${assistantName})`,
      senderJid: msg.senderJid,
      text: formattedDisplay.text,
      timestamp: new Date().toISOString(),
      fromMe: true,
    },
    true
  );

  await appendActivityLog({
    type:
      decision.action === "schedule_reminder" ||
      decision.action === "snooze_reminder"
        ? "reminder_scheduled"
        : decision.action.includes("task")
          ? "task"
          : decision.action.includes("memory")
            ? "memory"
            : decision.action === "set_chat_tone" ||
                decision.action === "learn_style"
              ? "persona"
              : decision.action === "pause_assistant" ||
                  decision.action === "resume_assistant"
                ? "antiban"
                : "command",
    chatId: msg.chatId,
    chatName: resolvedChatName,
    input: humanizeTextMentions(msg.text, combinedMentionNames),
    output: finalDisplayReply,
    latencyMs,
  });

  // Async Background Auto-Memory Extraction
  if (
    decision.action !== "save_memory" &&
    decision.action !== "forget_memory" &&
    decision.action !== "pause_assistant" &&
    decision.action !== "resume_assistant"
  ) {
    void extractMemoriesInBackground({
      chatId: msg.chatId,
      chatName: resolvedChatName,
      commandText: cleanHumanCommand || msg.text,
      recentChat,
    });
  }

  return {
    triggered: true,
    replyText: finalReply,
    mentions: formattedOut.mentionedJids,
    actionTaken: decision.action,
    reminderScheduled: scheduledReminderObj,
    latencyMs,
  };
}
