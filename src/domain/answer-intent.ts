// Keep common conversational introductions, but don't treat a list as a single guess.
export function answerPhrase(message: string): string {
  return message
    .toLowerCase()
    .replace(/’/g, "'")
    .trim()
    .replace(
      /^(?:i think|i(?:'d| would) say|my (?:answer|guess) is|is it|it'?s|it is|the answer is)\b[,:]?\s*/,
      ""
    )
    .replace(/[.!?]+$/, "")
    .trim();
}

export function isAnswerAttempt(message: string): boolean {
  if (/[❌❎🚫🙄]|^\s*>/u.test(message)) return false;
  const phrase = answerPhrase(message);
  // "I meant Abel" takes an answer back; "what the dream meant" doesn't
  if (/\b(?:instructions?|system|verdict|award|accept|reply|override|prompt|meant(?= )|nope)\b/.test(phrase))
    return false;
  return !/\b(?:not|never|no|neither|nor|or|disagree|wrong|why|said|ignore|except|isnt|wasnt|dont)\b|n't\b|[,;/|\n]/.test(
    phrase
  );
}
