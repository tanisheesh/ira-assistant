import { getBareIdFromJid, normalizeJid } from "../mentions";
import { getChatMeta } from "../store";
import { getGitHubReviewerMap, getTechTeamChatId, isBotReviewer } from "./config";

export interface ResolvedReviewer {
  githubLogin?: string;
  jid?: string;
  bareId?: string;
  displayName: string;
}

/**
 * Maps GitHub `requested_reviewers` to exact WhatsApp JIDs inside `INT: Introbot Tech Team`.
 */
export async function resolveGitHubReviewersToWhatsApp(
  requestedReviewers: Array<{ login: string; type?: string; name?: string | null }>
): Promise<ResolvedReviewer[]> {
  const humanReviewers = requestedReviewers.filter((r) => !isBotReviewer(r));
  if (humanReviewers.length === 0) return [];

  const techMeta = await getChatMeta(getTechTeamChatId());
  const participantNames = techMeta?.participantNames || {};

  const resolved: ResolvedReviewer[] = [];
  const seen = new Set<string>();

  for (const rev of humanReviewers) {
    const loginLower = rev.login.toLowerCase();
    const mapped = getGitHubReviewerMap()[loginLower];

    if (mapped) {
      const liveDisplay = participantNames[mapped.jid] || mapped.displayName;
      const key = mapped.jid;
      if (!seen.has(key)) {
        seen.add(key);
        resolved.push({
          githubLogin: rev.login,
          jid: mapped.jid,
          bareId: getBareIdFromJid(mapped.jid),
          displayName: liveDisplay,
        });
      }
      continue;
    }

    // Dynamic fallback: match login/first-name against live group participants
    const searchTokens = [loginLower, ...(rev.name || "").toLowerCase().split(/\s+/)].filter(
      (t) => t.length >= 3
    );

    let matchedJid: string | undefined;
    let matchedName: string | undefined;
    for (const [k, name] of Object.entries(participantNames)) {
      if (!k.includes("@")) continue;
      const nLower = name.toLowerCase();
      if (
        searchTokens.some((tok) => nLower.includes(tok) || tok.includes(nLower.split(/\s+/)[0]))
      ) {
        matchedJid = normalizeJid(k);
        matchedName = name;
        break;
      }
    }

    const dedupKey = matchedJid || loginLower;
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      resolved.push({
        githubLogin: rev.login,
        jid: matchedJid,
        bareId: matchedJid ? getBareIdFromJid(matchedJid) : undefined,
        displayName: matchedName || rev.name || rev.login,
      });
    }
  }

  return resolved;
}

/**
 * Formats the exact Introbot Tech Team PR Review Request template:
 *
 * *REQUEST FOR PR REVIEW*
 *
 * *<repo-name>*
 *
 * <PR Title>
 *
 * https://github.com/introbotai/<repo-name>/pull/<number>
 *
 * @<Reviewer>
 */
export function formatPrReviewRequestMessage(params: {
  repoName: string;
  title: string;
  htmlUrl: string;
  reviewers: ResolvedReviewer[];
  mode: "whatsapp-socket" | "display";
}): {
  text: string;
  displayText: string;
  mentionedJids: string[];
  mentionNames: Record<string, string>;
} {
  const mentionedJids: string[] = [];
  const mentionNames: Record<string, string> = {};

  const socketTags: string[] = [];
  const displayTags: string[] = [];

  for (const r of params.reviewers) {
    if (r.jid && r.bareId) {
      mentionedJids.push(r.jid);
      mentionNames[r.jid] = r.displayName;
      mentionNames[r.bareId] = r.displayName;
      socketTags.push(`@${r.bareId}`);
      displayTags.push(`@${r.displayName}`);
    } else {
      socketTags.push(`@${r.displayName}`);
      displayTags.push(`@${r.displayName}`);
    }
  }

  const buildBody = (tags: string[]) => {
    const blocks = [
      "*REQUEST FOR PR REVIEW*",
      `*${params.repoName}*`,
      params.title.trim(),
      params.htmlUrl,
    ];
    if (tags.length > 0) blocks.push(tags.join(" "));
    return blocks.join("\n\n");
  };

  const socketText = buildBody(socketTags);
  const displayText = buildBody(displayTags);

  return {
    text: params.mode === "whatsapp-socket" ? socketText : displayText,
    displayText,
    mentionedJids: Array.from(new Set(mentionedJids)),
    mentionNames,
  };
}
