import { ChatHistoryEntry } from "../../types";
import { isBareWakeText } from "../quality-guard";
import { stripAssistantSignature } from "./thread-format";
import { escapeRegExp } from "../../regex";

/** Words that never identify a topic (Hinglish + English filler + nudge verbs). */
const TOPIC_STOPWORDS = new Set(
  `the and for with this that from have what when where how tell send reply answer about please pls just also more then than into your you are was were will would could should can did does done its it's
  isko usko inko unko iska uska iski uski inka unka bata batao bhej bhejo karo karna kar karde hai hain tha thi the kya kyu kyun kaise kab kaha kahan mein main mujhe mera meri mere tera teri tere tum tumhara tumhari aap apna apni hum hamara
  bhai bro bruh yaar ira wala wali wale dedo jaldi aur bhi toh to kal aaj abhi sab kuch nahi nhi haan han arre arey acha accha achha theek thik liye vala vali ke ki ka ko se par pe ye yeh vo woh wo
  isme usme isse usse uske iske unke inke mat matlab bas phir fir ek koi kon kaun bol bolo dekh dekho sun suno chal chalo okay ok hmm`.split(
    /\s+/
  )
);

const MIN_SCORE = 0.3;
/** A token found in more than half the window is generic chatter, not a topic. */
const MAX_DF_RATIO = 0.5;
const AMBIGUITY_RATIO = 0.85;
const WINDOW_SIZE = 40;

export interface TopicMatchResult {
  seed?: ChatHistoryEntry;
  related: ChatHistoryEntry[];
  score: number;
  secondScore: number;
  tokens: string[];
  ambiguous: boolean;
}

export function extractTopicTokens(command: string): string[] {
  const tokens = command
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => (t.length >= 3 || /^\d{2,}$/.test(t)) && !TOPIC_STOPWORDS.has(t));
  return Array.from(new Set(tokens));
}

function tokenMatcher(token: string): RegExp {
  const escaped = escapeRegExp(token);
  // Short tokens must match a whole word ("goa" ≠ "goal"); longer ones allow light inflection.
  return token.length < 4
    ? new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "iu")
    : new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}[\\p{L}]{0,3}($|[^\\p{L}\\p{N}])`, "iu");
}

/**
 * Scores recent messages against the owner's topic words with log-damped document
 * frequency weights (words that appear everywhere are dropped as chatter, topic words that
 * recur inside their own thread still count), and reports ambiguity when two messages with
 * different topic words score almost equally.
 */
export function scoreTopicMatch(
  recentChat: ChatHistoryEntry[],
  command: string,
  opts: { assistantName: string; excludeIds?: string[] }
): TopicMatchResult {
  const tokens = extractTopicTokens(command);
  const empty: TopicMatchResult = {
    related: [],
    score: 0,
    secondScore: 0,
    tokens,
    ambiguous: false,
  };
  if (tokens.length === 0) return empty;

  const exclude = new Set((opts.excludeIds || []).filter(Boolean));
  const window = recentChat
    .filter(
      (m) =>
        !(m.messageId && exclude.has(m.messageId)) && !isBareWakeText(m.text, opts.assistantName)
    )
    .slice(-WINDOW_SIZE);
  if (window.length === 0) return empty;

  const matchers = tokens.map((t) => ({ token: t, rx: tokenMatcher(t) }));
  const hits = window.map((m) => {
    const text = stripAssistantSignature(m.text);
    return matchers.filter((x) => x.rx.test(text)).map((x) => x.token);
  });
  const df = new Map<string, number>();
  for (const list of hits) for (const tok of list) df.set(tok, (df.get(tok) || 0) + 1);

  const weight = (tok: string) => {
    const n = df.get(tok) || 1;
    return n > Math.max(2, window.length * MAX_DF_RATIO) ? 0 : 1 / Math.log2(1 + n);
  };
  const scored = window
    .map((m, i) => ({
      m,
      i,
      score: hits[i].reduce((sum, tok) => sum + weight(tok), 0),
    }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || b.i - a.i);

  if (scored.length === 0 || scored[0].score < MIN_SCORE)
    return { ...empty, score: scored[0]?.score || 0 };

  const top = scored[0];
  const second = scored.find((s) => s.m !== top.m && hits[s.i].join() !== hits[top.i].join());
  const related = scored
    .filter((s) => s.m !== top.m && s.score >= top.score * 0.8)
    .slice(0, 3)
    .map((s) => s.m);

  return {
    seed: top.m,
    related,
    score: top.score,
    secondScore: second?.score || 0,
    tokens,
    ambiguous: Boolean(second && second.score >= top.score * AMBIGUITY_RATIO),
  };
}
