import { analyzeImageWithVision } from "../ai-client";
import { getLinkedChatJids } from "../contacts";
import {
  buildOnDemandPrReviewRequest,
  getTechTeamChatId,
  isGitHubAllowedInChat,
} from "../github-pr";
import { appendAssistantSignature, normalizeToWhatsAppMarkdown } from "../mentions";
import { buildPersonaPromptSection, GroupVibe } from "../persona";
import { dispatchWhatsAppMessage } from "../scheduler";
import {
  buildAdminStatusMessage,
  buildHelpMessage,
  buildMorningBriefMessage,
  fetchGitHubPRStatus,
} from "../skills";
import {
  appendActivityLog,
  appendChatHistory,
  getAllChatMeta,
  listExpenses,
  listTasks,
  purgeFullChatTrace,
} from "../store";
import {
  ActivityLog,
  ChatMeta,
  IncomingWhatsAppMessage,
  IraProcessResult,
  MentionedUser,
  PersonaProfile,
} from "../types";
import { buildReplyHistoryId } from "./context-loader";

export interface FastCommandContext {
  msg: IncomingWhatsAppMessage;
  startTime: number;
  assistantName: string;
  ownerName: string;
  mode: "whatsapp-socket" | "display";
  isGroup: boolean;
  isSelfChat: boolean;
  resolvedChatName: string;
  cleanHumanCommand: string;
  mentions: MentionedUser[];
  persona: PersonaProfile;
  chatMeta: ChatMeta | null;
  groupVibe: GroupVibe;
}

async function finalizeFastReply(
  ctx: FastCommandContext,
  params: {
    rawReply: string;
    actionTaken: string;
    logType: ActivityLog["type"];
    inputLabel?: string;
    modelUsed?: string;
    mentions?: string[];
    shouldQuoteOriginal?: boolean;
    skipHistory?: boolean;
  }
): Promise<IraProcessResult> {
  const finalReply = appendAssistantSignature(params.rawReply, ctx.assistantName, ctx.ownerName);
  const replyDisplayText = normalizeToWhatsAppMarkdown(params.rawReply);
  const replyHistoryId = params.skipHistory ? undefined : buildReplyHistoryId(ctx.msg.messageId);
  const latencyMs = Date.now() - ctx.startTime;

  if (replyHistoryId) {
    await appendChatHistory(
      ctx.msg.chatId,
      {
        messageId: replyHistoryId,
        senderName: `${ctx.ownerName} (${ctx.assistantName})`,
        senderJid: ctx.msg.senderJid,
        text: replyDisplayText,
        timestamp: new Date().toISOString(),
        triggerTimestamp: new Date(ctx.msg.timestamp || ctx.startTime).toISOString(),
        triggerMessageId: ctx.msg.messageId,
        fromMe: true,
        isAssistantReply: true,
      },
      true
    );
  }

  await appendActivityLog({
    type: params.logType,
    chatId: ctx.msg.chatId,
    chatName: ctx.resolvedChatName,
    input: params.inputLabel || ctx.cleanHumanCommand || ctx.msg.text,
    output: finalReply,
    modelUsed: params.modelUsed,
    latencyMs,
  });

  return {
    triggered: true,
    replyText: finalReply,
    mentions: params.mentions || [],
    actionTaken: params.actionTaken,
    modelUsed: params.modelUsed,
    shouldQuoteOriginal: params.shouldQuoteOriginal ?? false,
    latencyMs,
    triggerHistoryId: ctx.msg.messageId,
    replyHistoryId,
    replyDisplayText,
  };
}

/**
 * Handles deterministic fast paths (Vision, status, help, wipe chat, PR review,
 * morning brief, hisaab, tasks) with full activity + chat history persistence.
 */
export async function tryHandleFastCommand(
  ctx: FastCommandContext
): Promise<IraProcessResult | null> {
  const { msg, assistantName, ownerName, isGroup, isSelfChat, cleanHumanCommand } = ctx;

  // FAST PATH A: IMAGE / SCREENSHOT VISION ANALYSIS
  if (msg.imageBase64) {
    const personaBlock = buildPersonaPromptSection(ctx.persona, ctx.chatMeta, ctx.groupVibe);
    const visionRes = await analyzeImageWithVision({
      imageBase64: msg.imageBase64,
      mimeType: msg.imageMimeType || "image/jpeg",
      systemPrompt: `${personaBlock}\nAnalyze the image/screenshot for ${ownerName} accurately and concisely in English / natural Hinglish (Latin script only). Never include the signature footer.`,
      userPrompt:
        cleanHumanCommand ||
        "Inspect this image/screenshot and give a helpful, concise explanation or answer.",
    });

    if (visionRes?.text) {
      return finalizeFastReply(ctx, {
        rawReply: visionRes.text,
        actionTaken: "vision_analysis",
        logType: "vision",
        inputLabel: `[Image] ${cleanHumanCommand || "Analyze image"}`,
        modelUsed: visionRes.modelUsed,
        shouldQuoteOriginal: isGroup,
      });
    }
  }

  // FAST PATH B: DETERMINISTIC ADMIN & UTILITY COMMANDS
  const lowerCmd = cleanHumanCommand.toLowerCase().trim().replace(/^\//, "");

  if (lowerCmd === "status" || lowerCmd === "health" || lowerCmd === "system status") {
    return finalizeFastReply(ctx, {
      rawReply: await buildAdminStatusMessage(),
      actionTaken: "admin_status",
      logType: "command",
    });
  }
  if (lowerCmd === "help" || lowerCmd === "commands") {
    return finalizeFastReply(ctx, {
      rawReply: buildHelpMessage(),
      actionTaken: "admin_help",
      logType: "command",
    });
  }

  if (/^(?:forget|wipe|purge|delete)\s+(?:this\s+)?chat(?:\s+trace)?\b/i.test(lowerCmd)) {
    const queryArg = cleanHumanCommand
      .replace(/^(?:forget|wipe|purge|delete)\s+(?:this\s+)?chat(?:\s+trace)?\s*/i, "")
      .trim();
    let targetChatId = msg.chatId;
    let targetLabel = ctx.resolvedChatName;

    if (queryArg && isSelfChat) {
      const allMeta = await getAllChatMeta(true);
      const qLower = queryArg.toLowerCase();
      const matched = Object.values(allMeta).find(
        (c) => c.name.toLowerCase() === qLower || c.name.toLowerCase().includes(qLower)
      );
      if (!matched) {
        return finalizeFastReply(ctx, {
          rawReply: `No synced chat found matching *${queryArg}*.`,
          actionTaken: "purge_chat",
          logType: "command",
          skipHistory: true,
        });
      }
      targetChatId = matched.chatId;
      targetLabel = matched.name;
    }

    const aliases = getLinkedChatJids(targetChatId);
    await purgeFullChatTrace(aliases.length > 0 ? aliases : [targetChatId], "delete");

    return finalizeFastReply(ctx, {
      rawReply: `🗑️ Wiped all stored trace for *${targetLabel}* (messages, live stream, dossier, logs & memories).`,
      actionTaken: "purge_chat",
      logType: "command",
      skipHistory: true,
    });
  }

  if (/^(?:post\s+|send\s+)?(?:request\s+for\s+)?pr\s+review\b/i.test(lowerCmd)) {
    if (!isGitHubAllowedInChat(msg.chatId, isSelfChat)) {
      return finalizeFastReply(ctx, {
        rawReply:
          "Introbot PR review requests sirf *INT: Introbot Tech Team* aur tumhare Self-Chat mein enabled hain! 🔒",
        actionTaken: "github_prs",
        logType: "github",
      });
    }

    const wantsCrossPostToTechTeam = isSelfChat && /\bto\s+tech\s*team\b/i.test(lowerCmd);
    const prReq = await buildOnDemandPrReviewRequest({
      commandText: cleanHumanCommand,
      explicitMentions: ctx.mentions,
      mode: wantsCrossPostToTechTeam ? "whatsapp-socket" : ctx.mode,
    });

    if (prReq.ok && wantsCrossPostToTechTeam) {
      const techChatId = getTechTeamChatId();
      const signedTechMsg = appendAssistantSignature(prReq.text, assistantName, ownerName);
      const sent = await dispatchWhatsAppMessage({
        chatId: techChatId,
        text: signedTechMsg,
        mentions: prReq.mentionedJids,
      });
      const confirm = sent
        ? `Posted *REQUEST FOR PR REVIEW* for *${prReq.prKey}* to *INT: Introbot Tech Team*! ✅`
        : `Couldn't send to *INT: Introbot Tech Team* right now — here's the formatted text:\n\n${prReq.displayText}`;

      await appendActivityLog({
        type: "github",
        chatId: techChatId,
        chatName: "INT: Introbot Tech Team",
        input: cleanHumanCommand,
        output: appendAssistantSignature(prReq.displayText, assistantName, ownerName),
        latencyMs: Date.now() - ctx.startTime,
      });

      return finalizeFastReply(ctx, {
        rawReply: confirm,
        actionTaken: "github_prs",
        logType: "github",
      });
    }

    return finalizeFastReply(ctx, {
      rawReply: prReq.text,
      actionTaken: "github_prs",
      logType: "github",
      mentions: prReq.mentionedJids,
    });
  }

  // Deterministic GitHub PR status fast-path (prevents LLM router misses & hallucinations!)
  if (
    /\b(?:my\s+(?:open\s+)?prs?|open\s+prs?|check\s+(?:my\s+)?(?:github|prs?)|from\s+(?:my\s+)?github|github\s+prs?|pr\s+status|status\s+of\s+pr\b|list\s+(?:my\s+)?prs?)\b/i.test(
      lowerCmd
    )
  ) {
    if (!isGitHubAllowedInChat(msg.chatId, isSelfChat)) {
      return finalizeFastReply(ctx, {
        rawReply:
          "Introbot GitHub PR checks sirf *INT: Introbot Tech Team* aur tumhare Self-Chat mein enabled hain! 🔒",
        actionTaken: "github_prs",
        logType: "github",
      });
    }
    const prNumMatch = cleanHumanCommand.match(/(?:#|\bpr\s+)(\d{1,5})\b/i);
    const repoMatch = cleanHumanCommand.match(/\bin\s+([a-z0-9_.-]+(?:\/[a-z0-9_.-]+)?)\b/i);
    const prReport = await fetchGitHubPRStatus({
      repoQuery: repoMatch?.[1],
      prNumber: prNumMatch ? Number(prNumMatch[1]) : undefined,
    });
    return finalizeFastReply(ctx, {
      rawReply: prReport,
      actionTaken: "github_prs",
      logType: "github",
    });
  }

  if (lowerCmd === "morning brief" || lowerCmd === "daily brief" || lowerCmd === "brief") {
    return finalizeFastReply(ctx, {
      rawReply: await buildMorningBriefMessage(),
      actionTaken: "morning_brief",
      logType: "command",
    });
  }

  if (
    lowerCmd === "hisaab" ||
    lowerCmd === "hisaab dikhao" ||
    lowerCmd === "splits" ||
    lowerCmd === "expenses" ||
    lowerCmd === "list expenses"
  ) {
    const open = await listExpenses(isSelfChat ? "all" : msg.chatId, "open");
    const expText =
      open.length === 0
        ? "Hisaab ekdum clear hai — zero pending splits!"
        : `💸 *Open Splits (${open.length}):*\n${open
            .map((e, i) => {
              const dir =
                e.direction === "they_owe_me"
                  ? `*${e.personName}* owes you`
                  : e.direction === "i_owe_them"
                    ? `You owe *${e.personName}*`
                    : `Split w/ *${e.personName}*`;
              return `${i + 1}. ₹${e.amount} — ${dir} _(${e.description})_`;
            })
            .join("\n")}`;
    return finalizeFastReply(ctx, {
      rawReply: expText,
      actionTaken: "list_expenses",
      logType: "expense",
    });
  }

  if (lowerCmd === "list tasks" || lowerCmd === "tasks" || lowerCmd === "master task list") {
    const tasks = await listTasks(isSelfChat ? "all" : msg.chatId);
    const taskText =
      tasks.length === 0
        ? "📋 *Master Task List khali hai!* `Ira add task <title>` likh kar add kar sakte ho."
        : `📋 *Master Task List (${tasks.filter((t) => t.status === "pending").length} pending):*\n${tasks
            .slice(0, 15)
            .map((t, idx) => {
              const icon = t.status === "done" ? "✅" : "⬜";
              const assignee = t.assigneeName ? ` _(@${t.assigneeName})_` : "";
              const chatTag = isSelfChat && t.chatName ? ` · ${t.chatName}` : "";
              return `${idx + 1}. ${icon} ${t.title}${assignee}${chatTag}`;
            })
            .join("\n")}`;
    return finalizeFastReply(ctx, {
      rawReply: taskText,
      actionTaken: "list_tasks",
      logType: "task",
    });
  }

  return null;
}
