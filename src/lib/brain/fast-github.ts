import {
  buildOnDemandPrReviewRequest,
  getTechTeamChatId,
  GITHUB_SCOPE_REFUSAL,
  isGitHubAllowedInChat,
  parseExactGitHubCommand,
  runGitHubTool,
} from "../github";
import { appendAssistantSignature } from "../mentions";
import { dispatchWhatsAppMessage } from "../scheduler";
import { appendActivityLog, getChatMeta } from "../store";
import { IraProcessResult } from "../types";
import type { FastCommandContext, FinalizeFastReply } from "./fast-commands";

const PR_REVIEW_RX = /^(?:post\s+|send\s+)?(?:request\s+for\s+)?pr\s+review\b/i;

async function crossPostToTechTeam(
  ctx: FastCommandContext,
  prReq: { text: string; displayText: string; mentionedJids: string[]; prKey?: string }
): Promise<string> {
  const techChatId = getTechTeamChatId();
  if (!techChatId) {
    return `Team chat configure nahi hai (\`TECH_TEAM_CHAT_ID\`). Formatted text:\n\n${prReq.displayText}`;
  }
  const techName = (await getChatMeta(techChatId))?.name || "team chat";
  const sent = await dispatchWhatsAppMessage({
    chatId: techChatId,
    text: appendAssistantSignature(prReq.text, ctx.assistantName, ctx.ownerName),
    mentions: prReq.mentionedJids,
  });
  await appendActivityLog({
    type: "github",
    chatId: techChatId,
    chatName: techName,
    input: ctx.cleanHumanCommand,
    output: appendAssistantSignature(prReq.displayText, ctx.assistantName, ctx.ownerName),
    latencyMs: Date.now() - ctx.startTime,
  });
  return sent
    ? `Posted *REQUEST FOR PR REVIEW* for *${prReq.prKey}* to *${techName}*! ✅`
    : `Couldn't send to *${techName}* right now — here's the formatted text:\n\n${prReq.displayText}`;
}

/**
 * Deterministic GitHub fast paths (zero LLM): `pr review …` and ANCHORED listing/status
 * commands ("my prs", "pr status blitz 266", "prs in cluster-admin"). Anything conversational
 * ("kya CI pass hua #266 mein?") is left to the router → GitHub tool → grounded writer.
 */
export async function tryHandleGitHubFastCommand(
  ctx: FastCommandContext,
  lowerCmd: string,
  finalize: FinalizeFastReply
): Promise<IraProcessResult | null> {
  const isPrReview = PR_REVIEW_RX.test(lowerCmd);
  const exact = isPrReview ? null : parseExactGitHubCommand(ctx.cleanHumanCommand);
  if (!isPrReview && !exact) return null;

  if (!isGitHubAllowedInChat(ctx.msg.chatId, ctx.isSelfChat)) {
    return finalize({
      rawReply: GITHUB_SCOPE_REFUSAL,
      actionTaken: "github_prs",
      logType: "github",
    });
  }

  if (exact) {
    const res = await runGitHubTool(exact);
    return finalize({ rawReply: res.replyBody, actionTaken: "github_prs", logType: "github" });
  }

  const wantsCrossPost = ctx.isSelfChat && /\bto\s+tech\s*team\b/i.test(lowerCmd);
  const prReq = await buildOnDemandPrReviewRequest({
    commandText: ctx.cleanHumanCommand,
    explicitMentions: ctx.mentions,
    mode: wantsCrossPost ? "whatsapp-socket" : ctx.mode,
  });
  if (prReq.ok && wantsCrossPost) {
    return finalize({
      rawReply: await crossPostToTechTeam(ctx, prReq),
      actionTaken: "github_prs",
      logType: "github",
    });
  }
  return finalize({
    rawReply: prReq.text,
    actionTaken: "github_prs",
    logType: "github",
    mentions: prReq.mentionedJids,
  });
}
