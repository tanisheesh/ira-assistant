/**
 * Detects short Hinglish/English "reply to this" nudges and follow-ups to Ira's own answer
 * by token sets rather than one brittle regex ("isko bata", "reply to this", "jawab de",
 * "bata de na", "?? send", "aur detail me samjha" …).
 */

const NUDGE_VERBS = new Set(
  "send bhej bhejo bhejde bhejdo bata batao batade batado batana answer reply jawab bol bolo boldo bolde tell respond handle samjha samjhao".split(
    " "
  )
);

const NUDGE_FILLER = new Set(
  "isko usko inko unko ise use isse usse iska uska this that him her them it please pls plz na yaar bhai bro ira de do kar karo karde kardo to ka ki ke jaldi zara ab abhi jara ok okay haan sun suno toh bhi".split(
    " "
  )
);

const FOLLOW_UP_WORDS = new Set(
  "aur more detail details detailed elaborate explain samjha samjhao samjhana kyun kyu why matlab meaning example examples continue phir fir then and also aage further deeper simple simply short shorter".split(
    " "
  )
);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** True for pure "reply to this / isko bata / ?? send" style nudges (no new content). */
export function isReplyNudge(command: string): boolean {
  const raw = command.trim();
  if (!raw) return false;
  if (/^[?!.\s]+$/.test(raw)) return true;
  const tokens = tokenize(raw);
  if (tokens.length === 0 || tokens.length > 7) return false;
  let hasVerb = false;
  for (const tok of tokens) {
    if (NUDGE_VERBS.has(tok)) hasVerb = true;
    else if (!NUDGE_FILLER.has(tok)) return false;
  }
  return hasVerb;
}

/** True when the owner is asking Ira to continue/elaborate her previous answer. */
export function isFollowUpCommand(command: string): boolean {
  const tokens = tokenize(command);
  if (tokens.length === 0 || tokens.length > 8) return false;
  return tokens.some((t) => FOLLOW_UP_WORDS.has(t));
}

export const QUESTION_OR_REQUEST_RX =
  /(\?|\b(?:bhej|bata|batao|konsa|kaunsa|konse|kaunse|kaise|kab|kitna|kitne|kahan|kaha|kidhar|kyun|kyu|kaun|kisne|kisko|chahiye|guardrail|tech\s*stack|stack|llm|model|explain|tell\s+me|send\s+me|kya\s+(?:hai|hua|use|kar|scene)|how|what|when|where|why|who|which|can\s+you|could\s+you)\b)/i;

export function looksLikeQuestionOrRequest(text: string): boolean {
  return QUESTION_OR_REQUEST_RX.test(text);
}
