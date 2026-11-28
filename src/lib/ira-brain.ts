import { callAIJson } from "./ai-client";
import { setAntiBanPausedLocal } from "./anti-ban";
import { findRelevantCrossChatDossiers } from "./history-sync";
import {
  extractMemoriesInBackground,
  retrieveRelevantMemories,
} from "./memory";
import {
  appendAssistantSignature,
  extractWakeCommand,
  formatOutgoingMentions,
  getAssistantName,
  getOwnerName,
  humanizeTextMentions,
  isAssistantOwnOutput,
  parseMentions,
} from "./mentions";
import {
  analyzeAndUpdateVoiceDna,
  buildPersonaPromptSection,
  captureOwnerStyleSample,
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
  ChatToneMode,
  IncomingWhatsAppMessage,
  IraProcessResult,
  MemoryCategory,
  MentionedUser,
  RecurrenceRule,
  ScheduledReminder,
} from "./types";

interface IraDecisionSchema {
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
    | "recall_memory"
    | "forget_memory"
    | "list_memories"
    | "set_chat_tone"
    | "learn_style"
    | "pause_assistant"
    | "resume_assistant"
    | "summarize_chat"
    | "contextual_reply"
    | "direct_reply";
  /** Instant reply to send right now in WhatsApp (WITHOUT the footer signature — system appends it automatically) */
  instantReply: string;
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

/**
 * Formats current time in the configured timezone (default: Asia/Kolkata)
 */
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
  const offset = tz === "Asia/Kolkata" || tz === "Asia/Calcutta" ? "+05:30" : "Z";
  const localISO = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offset}`;

  const readable = now.toLocaleString("en-IN", {
    timeZone: tz,
    dateStyle: "full",
    timeStyle: "medium",
  });

  return { now, localISO, readable, timezone: tz, offset };
}

/**
 * Smart deterministic parser fallback (used if GROQ_API_KEY is not set yet or during outage)
 */
function buildFallbackDecision(
  command: string,
  mentions: MentionedUser[],
  tzContext: ReturnType<typeof getCurrentTimezoneContext>
): IraDecisionSchema {
  const lower = command.toLowerCase();

  if (/\b(pause|sleep|mute|chup)\b/i.test(lower)) {
    return {
      action: "pause_assistant",
      instantReply:
        "Done bhai, main silent mode par ja rahi hu 🤫 Wapas bulana ho toh `Ira resume` likh dena!",
    };
  }

  if (/\b(resume|wake|unmute|chalu)\b/i.test(lower)) {
    return {
      action: "resume_assistant",
      instantReply: "Back online bhai! ⚡ Batao kya karna hai?",
    };
  }

  if (lower.includes("formal") || lower.includes("professional")) {
    return {
      action: "set_chat_tone",
      chatTone: "professional",
      instantReply:
        "Got it! ✅ Switching to crisp professional mode for this chat.",
    };
  }

  if (lower.includes("casual") || lower.includes("hinglish") || lower.includes("chill")) {
    return {
      action: "set_chat_tone",
      chatTone: "casual",
      instantReply: "Done bhai! Ab is chat mein chill Hinglish vibe rakhenge 😎",
    };
  }

  if (lower.includes("remind") || lower.includes("yaad dila")) {
    const mentionTag =
      mentions.length > 0
        ? `@${mentions[0].displayName || mentions[0].bareId}`
        : "you";

    let recurrence: RecurrenceRule = "none";
    if (/\b(every\s*day|daily|har\s*roz|roz)\b/i.test(lower)) recurrence = "daily";
    else if (/\b(weekday|weekdays|mon-fri)\b/i.test(lower)) recurrence = "weekdays";
    else if (/\b(weekly|every\s*(mon|tue|wed|thu|fri|sat|sun))\b/i.test(lower)) recurrence = "weekly";
    else if (/\b(monthly|every\s*month)\b/i.test(lower)) recurrence = "monthly";

    const deliverToOwnerDm = /\b(personally|in dm|dm me|mujhe personally)\b/i.test(lower);

    let triggerDate = new Date(tzContext.now.getTime() + 60 * 1000);
    let readableTime = "in 1 minute";

    const inMatch = command.match(
      /\bin\s+(\d+)\s*(sec|second|seconds|min|mins|minute|minutes|hr|hrs|hour|hours)\b/i
    );
    const atMatch = command.match(
      /\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i
    );
    const bajeMatch = command.match(/(\d{1,2})(?::(\d{2}))?\s*baje\b/i);

    if (inMatch) {
      const amount = parseInt(inMatch[1], 10);
      const unit = inMatch[2].toLowerCase();
      const mult = unit.startsWith("sec")
        ? 1000
        : unit.startsWith("hr") || unit.startsWith("hour")
          ? 3600_000
          : 60_000;
      triggerDate = new Date(tzContext.now.getTime() + amount * mult);
      readableTime = `in ${amount} ${unit}`;
    } else if (atMatch || bajeMatch) {
      const m = atMatch || bajeMatch!;
      let hours = parseInt(m[1], 10);
      const mins = m[2] ? parseInt(m[2], 10) : 0;
      const meridiem = atMatch ? atMatch[3]?.toLowerCase() : undefined;
      if (meridiem === "pm" && hours < 12) hours += 12;
      if (meridiem === "am" && hours === 12) hours = 0;
      if (!meridiem && /raat|shaam|evening|night/i.test(lower) && hours < 12) {
        hours += 12;
      }

      const datePrefix = tzContext.localISO.slice(0, 10);
      const hh = String(hours).padStart(2, "0");
      const mm = String(mins).padStart(2, "0");
      let candidate = new Date(`${datePrefix}T${hh}:${mm}:00${tzContext.offset}`);
      if (candidate.getTime() <= tzContext.now.getTime()) {
        candidate = new Date(candidate.getTime() + 24 * 3600_000);
      }
      triggerDate = candidate;
      const displayHour = hours % 12 === 0 ? 12 : hours % 12;
      const ampm = hours >= 12 ? "PM" : "AM";
      readableTime =
        mins > 0
          ? `${displayHour}:${String(mins).padStart(2, "0")} ${ampm}`
          : `${displayHour} ${ampm}`;
    }

    const taskClean =
      command
        .replace(/^(?:remind|yaad\s+dila(?:na)?)\s+/i, "")
        .replace(/@[A-Za-z0-9_]+(?:\s+[A-Za-z0-9_]+)?/g, "")
        .replace(/\bat\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/i, "")
        .replace(/\b\d{1,2}(?::\d{2})?\s*baje\b/i, "")
        .replace(/\bin\s+\d+\s*(?:sec|seconds|min|mins|minutes|hr|hours)\b/i, "")
        .replace(/\bwhen\s+(?:he's|she's|they're|he is|she is)\s+back\b/i, "")
        .replace(/^\s*to\s+/i, "")
        .replace(/[.?!]+$/, "")
        .trim() || "complete the pending task";

    const hasWhenBack = /when\s+(?:he's|she's|they're|he is|she is)\s+back/i.test(
      command
    );

    return {
      action: "schedule_reminder",
      instantReply: `Done! ✅ I'll remind ${mentionTag} at ${readableTime}${
        recurrence !== "none" ? ` (${recurrence})` : ""
      } to ${taskClean}${deliverToOwnerDm ? " in your DM" : " in the group"}. 🚀`,
      reminder: {
        triggerAtISO: triggerDate.toISOString(),
        readableTime,
        recurrence,
        deliverToOwnerDm,
        taskDescription: taskClean,
        scheduledMessage: `Hey ${mentionTag}! 👋 ${
          hasWhenBack ? "Hope you're back! " : ""
        }Could you please ${taskClean} whenever you get a chance? Thanks! 🚀`,
      },
    };
  }

  if (lower.includes("list reminder") || lower.includes("show reminder")) {
    return {
      action: "list_reminders",
      instantReply: "Here are your scheduled reminders:",
    };
  }

  if (lower.startsWith("remember ") || lower.includes("yaad rakhna")) {
    const content = command.replace(/^(?:remember|yaad\s+rakhna)[:\s]*/i, "").trim();
    return {
      action: "save_memory",
      instantReply: `Yaad rakh liya bhai! 🧠 "${content}"`,
      memory: {
        category: "general_notes",
        key: content.split(/\s+/).slice(0, 4).join("_").toLowerCase(),
        content,
        tags: [],
      },
    };
  }

  if (lower.startsWith("add task")) {
    const title = command.replace(/^add\s+task[:\s]*/i, "").trim();
    return {
      action: "add_task",
      instantReply: `Added to the Master Task List: "${title}" ✅`,
      task: { title },
    };
  }

  if (lower.includes("show task") || lower.includes("list task") || lower.includes("master task")) {
    return {
      action: "list_tasks",
      instantReply: "Here is the current Master Task List:",
    };
  }

  return {
    action: "direct_reply",
    instantReply: `Hey bhai! 👋 Main ready hu. Full AI intelligence ke liye .env mein GROQ_API_KEY daal do, ya try karo:\n- "Ira remind @Dev at 2PM when he's back to put master task list."`,
  };
}

/**
 * Main entrypoint for processing ANY WhatsApp message across Groups, DMs & Self-Chat.
 *
 * Pipeline:
 * 1. Infinite-loop shield (ignores Ira's own signature)
 * 2. Rolling RAM-buffered chat history capture (ALL messages, so Ira ALWAYS has full chat context!)
 * 3. Strict Owner-Only execution guard (`msg.fromMe === true`)
 * 4. Wake-word extraction (`Ira ...`); if it's a normal non-command outgoing message from Tanish,
 *    silently capture it as a Style Sample so Ira learns how Tanish talks!
 * 5. Kill-Switch check (`Ira resume` works even while paused)
 * 6. Full Context Injection: Last 25 chat messages + Quoted Msg + Tanish Voice DNA + 3-Layer Memories + Tasks + Reminders
 * 7. Ultra-fast Groq `openai/gpt-oss-120b` inference -> Action execution -> Always append `> Message from Ira, Tanish's Assistant`
 * 8. Async fire-and-forget Background Auto-Memory extraction (`openai/gpt-oss-20b`, 0ms added latency!)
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

  // 1. Loop protection: NEVER react to Ira's own messages
  if (isAssistantOwnOutput(msg.text, assistantName)) {
    return { triggered: false };
  }

  // 2. Capture every normal message into the RAM-buffered chat history (zero Redis latency!)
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

  // 3. STRICT OWNER-ONLY CHECK: Nobody else in any group or DM can command Ira!
  if (!msg.fromMe) {
    return { triggered: false };
  }

  // 4. Wake-word detection ("Ira ...")
  const commandPrompt = extractWakeCommand(msg.text, assistantName);
  if (!commandPrompt) {
    // This is a normal outgoing WhatsApp message by Tanish!
    // Silently learn his speaking style in the background (non-blocking)
    void captureOwnerStyleSample(msg.text, isGroup);
    return { triggered: false };
  }

  // 5. Kill Switch check (allow "Ira resume" / "Ira wake" even while paused!)
  const settings = await getAssistantSettings();
  const isResumeCommand = /\b(resume|wake|unmute|start|chalu)\b/i.test(
    commandPrompt
  );
  if (settings.paused && !isResumeCommand) {
    return { triggered: false, paused: true };
  }

  // Flush this chat's RAM buffer right away so context is persisted
  void flushDirtyChatHistories([msg.chatId]);

  // 6. Gather FULL Context: Mentions, ChatMeta, Last 25 Messages, Tanish Voice DNA, Smart 3-Layer Memories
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

  // Give the LLM clean humanized text (e.g. "@Sam" instead of "@100000000000013") so it NEVER writes raw numbers!
  const cleanHumanCommand = humanizeTextMentions(
    commandPrompt,
    combinedMentionNames
  );

  const tzContext = getCurrentTimezoneContext();
  const [recentChat, recentTasks, activeReminders, persona] = await Promise.all([
    getChatHistory(msg.chatId, 25),
    listTasks(msg.chatId),
    listReminders(msg.chatId, "pending"),
    getPersonaProfile(),
  ]);

  const [relevantMemories, crossChatDossiers] = await Promise.all([
    retrieveRelevantMemories({
      chatId: msg.chatId,
      query: commandPrompt,
      mentionedNames: mentions.map((m) => m.displayName || m.bareId),
      recentChat,
      limit: 15,
    }),
    findRelevantCrossChatDossiers({
      currentChatId: msg.chatId,
      query: commandPrompt,
      mentionedNames: mentions.map((m) => m.displayName || m.bareId),
      limit: 4,
    }),
  ]);

  const mentionContextStr =
    mentions.length > 0
      ? mentions
          .map((m) =>
            m.displayName
              ? `- Mention them as "@${m.displayName}" (System automatically turns "@${m.displayName}" into a real clickable blue WhatsApp tag — NEVER write raw digits!)`
              : `- Mentioned user (tag as "@${m.bareId}")`
          )
          .join("\n")
      : "None mentioned";

  // ALWAYS inject recent chat transcript so Ira truly knows what's happening in the chat!
  const recentTranscriptStr =
    recentChat.length > 0
      ? recentChat
          .slice(-22)
          .map((c) => {
            const timeShort = new Date(c.timestamp).toLocaleTimeString("en-IN", {
              timeZone: tzContext.timezone,
              hour: "2-digit",
              minute: "2-digit",
              hour12: true,
            });
            return `[${timeShort}] ${c.senderName}${c.fromMe ? " (YOU)" : ""}: ${c.text}`;
          })
          .join("\n")
      : "(No prior messages cached yet)";

  const personaSection = buildPersonaPromptSection(persona, chatMeta);

  const systemPrompt = `You are ${assistantName}, ${ownerName}'s personal, owner-only multipurpose AI assistant on WhatsApp.
You work across all of ${ownerName}'s WhatsApp groups, DMs, and self-chat exclusively when ${ownerName} invokes you.

${personaSection}

CURRENT TIME CONTEXT:
- Timezone: ${tzContext.timezone} (${tzContext.offset})
- Current Local ISO Time: ${tzContext.localISO}
- Readable Date/Time: ${tzContext.readable}

CURRENT CHAT CONTEXT:
- Chat Name: "${resolvedChatName}" (${isGroup ? "WhatsApp Group" : "Direct Message / Self-Chat"})
- Mentioned Users in Command:
${mentionContextStr}

A-TO-Z PAST HISTORY DOSSIER FOR THIS CHAT (Connects older history seamlessly with today's messages):
${chatMeta?.historySummary || "(No deep historical archive digested for this chat yet)"}

RECENT CHAT TRANSCRIPT (Latest live messages right up to now — use together with the past dossier!):
${recentTranscriptStr}
${
  crossChatDossiers.length > 0
    ? `\nCONNECTED PAST CONTEXT FROM OTHER WHATSAPP CHATS:\n${crossChatDossiers
        .map((d) => `- [${d.chatName}]: ${d.summary}`)
        .join("\n")}\n`
    : ""
}
RELEVANT LONG-TERM MEMORIES (${relevantMemories.length}):
${
  relevantMemories.length > 0
    ? relevantMemories
        .map(
          (m) =>
            `- [${m.category}${m.personName ? ` / ${m.personName}` : ""}] ${m.key}: ${m.content}`
        )
        .join("\n")
    : "(None saved yet)"
}

PENDING REMINDERS IN THIS CHAT (${activeReminders.length}):
${JSON.stringify(
  activeReminders.slice(0, 6).map((r) => ({
    id: r.id,
    triggerAt: r.triggerAt,
    recurrence: r.recurrence,
    task: r.taskDescription,
  }))
)}

MASTER TASK LIST IN THIS CHAT (${recentTasks.length}):
${JSON.stringify(
  recentTasks.slice(0, 10).map((t, i) => ({
    index: i + 1,
    id: t.id,
    title: t.title,
    assignee: t.assigneeName,
    status: t.status,
  }))
)}

STRICT OUTPUT RULES:
1. Respond ONLY with a valid JSON object matching the schema below.
2. NEVER write Devanagari/Hindi Unicode script—always use English or Roman Hinglish (Latin alphabet only).
3. NEVER include "> Message from ${assistantName}, ${ownerName}'s Assistant" inside your JSON text fields—the system appends it automatically.
4. For "contextual_reply": When ${ownerName} says something like "Ira bol de ki main friday ke baad milunga" or "Ira reply karde isko...", read the RECENT CHAT TRANSCRIPT and craft the exact natural reply to the group/person in ${ownerName}'s vibe!
5. For "schedule_reminder":
   - Compute exact future "triggerAtISO" in ${tzContext.timezone} (${tzContext.offset}) relative to ${tzContext.localISO}.
   - If the requested time today already passed, schedule for tomorrow.
   - Set "recurrence" to "daily", "weekdays", "weekly", "monthly", or "none".
   - Set "deliverToOwnerDm": true ONLY if ${ownerName} explicitly asks to be reminded personally / in DM rather than in the current group.
   - Preserve exact "@<Name>" tags in both "instantReply" and "reminder.scheduledMessage" when people are mentioned!
   - Style example for group reminders:
     - instantReply: "Done! ✅ I'll remind @Dev at 2 PM to put the master task list in the group. 🚀"
     - scheduledMessage: "Hey @Dev! 👋 Hope you're back! Could you please drop the master task list in the group whenever you get a chance? Thanks! 🚀"
6. For "save_memory": Pick the best category ("owner_profile", "people", "chat_specific", or "general_notes").
7. For "set_chat_tone": When ${ownerName} asks to speak formally/professionally or casually/Hinglish in this chat.
8. For "pause_assistant" / "resume_assistant": Instant Kill Switch commands ("Ira pause", "Ira sleep", "Ira resume").

JSON SCHEMA:
{
  "action": "schedule_reminder" | "snooze_reminder" | "list_reminders" | "cancel_reminder" | "add_task" | "list_tasks" | "complete_task" | "delete_task" | "save_memory" | "recall_memory" | "forget_memory" | "list_memories" | "set_chat_tone" | "learn_style" | "pause_assistant" | "resume_assistant" | "summarize_chat" | "contextual_reply" | "direct_reply",
  "instantReply": "string",
  "reminder": {
    "triggerAtISO": "YYYY-MM-DDTHH:mm:ss+05:30",
    "readableTime": "e.g. 2 PM",
    "recurrence": "none" | "daily" | "weekdays" | "weekly" | "monthly",
    "deliverToOwnerDm": false,
    "taskDescription": "string",
    "scheduledMessage": "string"
  },
  "snooze": {
    "query": "optional reminder query",
    "minutes": 15
  },
  "cancelReminderIdOrQuery": "string",
  "task": {
    "title": "string",
    "assigneeName": "string",
    "dueTime": "string"
  },
  "taskQuery": "string",
  "memory": {
    "category": "owner_profile" | "people" | "chat_specific" | "general_notes",
    "key": "string",
    "content": "string",
    "personName": "string",
    "tags": ["string"]
  },
  "memoryQuery": "string",
  "chatTone": "auto" | "casual" | "professional"
}`;

  const userPrompt = `Command from ${ownerName} in "${resolvedChatName}":
"${cleanHumanCommand}"${
    msg.quotedText
      ? `\n(Replying directly to quoted message from ${msg.quotedSenderName || "someone"}: "${humanizeTextMentions(msg.quotedText, combinedMentionNames)}")`
      : ""
  }`;

  const aiResponse = await callAIJson<IraDecisionSchema>({
    mode: "primary",
    temperature: 0.25,
    maxTokens: 1100,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
  });

  const decision =
    aiResponse?.data || buildFallbackDecision(commandPrompt, mentions, tzContext);

  let replyBody = decision.instantReply;
  let scheduledReminderObj: ScheduledReminder | undefined;

  switch (decision.action) {
    case "pause_assistant": {
      await setAssistantPaused(true);
      setAntiBanPausedLocal(true);
      break;
    }

    case "resume_assistant": {
      await setAssistantPaused(false);
      setAntiBanPausedLocal(false);
      break;
    }

    case "set_chat_tone": {
      const nextTone: ChatToneMode = decision.chatTone || "casual";
      await upsertChatMeta(msg.chatId, {
        name: resolvedChatName,
        isGroup,
        tone: nextTone,
      });
      break;
    }

    case "learn_style": {
      const updatedPersona = await analyzeAndUpdateVoiceDna(true);
      replyBody =
        updatedPersona.styleSamples.length >= 3
          ? `Style DNA updated bhai! 🧠 Analyzed ${updatedPersona.styleSamples.length} of your real messages.\n\n*Learned Vibe:* ${updatedPersona.voiceDna}`
          : `Abhi sirf ${updatedPersona.styleSamples.length} messages capture hue hain bhai — thodi normal chatting karo WhatsApp par (ya Dashboard ke Persona tab mein sample messages paste kar do), phir turant tumhara exact style lock kar lungi! ⚡`;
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
          targetChatName: deliverToDm ? `${ownerName} (Personal DM)` : resolvedChatName,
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
        if (qstashId) {
          newReminder.qstashMessageId = qstashId;
        }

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
        replyBody = "Koi recent reminder nahi mila snooze karne ke liye bhai.";
      }
      break;
    }

    case "list_reminders": {
      const pending = await listReminders(msg.chatId, "pending");
      if (pending.length === 0) {
        replyBody = "Is chat mein koi pending reminder nahi hai abhi! ✨";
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
          return `${idx + 1}. ⏰ *${timeStr}*${recBadge} — ${r.taskDescription} _(ID: ${r.id})_`;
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
        replyBody = `Done! Cancelled all ${pending.length} pending reminders in this chat. ✅`;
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
      const title = decision.task?.title || commandPrompt;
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
        replyBody = `Marked task as done: ✅ *${updated.title}*`;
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
      break;
    }

    case "forget_memory": {
      const deleted = await deleteMemoryNote(
        decision.memoryQuery || commandPrompt
      );
      replyBody = deleted
        ? `Bhool gayi bhai! 🗑️ Removed memory: *${deleted.key}*`
        : "Is naam se koi saved memory nahi mili bhai.";
      break;
    }

    case "list_memories": {
      const allMems = await listAllMemories();
      if (allMems.length === 0) {
        replyBody = "Abhi tak koi memory saved nahi hai bhai! `Ira yaad rakhna ...` bol kar save kar sakte ho.";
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

  // Format outgoing mentions for WhatsApp socket (exact clickable blue tag!) AND clean display text for Dashboard logs!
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

  // Store Ira's own reply in chat history (humanized!) for future turns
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
      decision.action === "schedule_reminder" || decision.action === "snooze_reminder"
        ? "reminder_scheduled"
        : decision.action.includes("task")
          ? "task"
          : decision.action.includes("memory")
            ? "memory"
            : decision.action === "set_chat_tone" || decision.action === "learn_style"
              ? "persona"
              : decision.action === "pause_assistant" || decision.action === "resume_assistant"
                ? "antiban"
                : "command",
    chatId: msg.chatId,
    chatName: resolvedChatName,
    input: humanizeTextMentions(msg.text, combinedMentionNames),
    output: finalDisplayReply,
    latencyMs,
  });

  // 8. Async Background Auto-Memory Extraction (0ms latency impact on reply!)
  if (
    decision.action !== "save_memory" &&
    decision.action !== "forget_memory" &&
    decision.action !== "pause_assistant" &&
    decision.action !== "resume_assistant"
  ) {
    void extractMemoriesInBackground({
      chatId: msg.chatId,
      chatName: resolvedChatName,
      commandText: commandPrompt,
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
