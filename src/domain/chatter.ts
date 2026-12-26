// Everyday chat that is never a Riddle or Emoji Bible guess, so it isn't worth an AI call.
// The WHOLE message has to be made of these: "amen! the man who built the ark" is still a guess.
const PHRASES = [
  "good (?:morning|afternoon|evening|night|day)",
  "happy (?:birthday|sunday|sabbath|new year)",
  "god bless(?: you)?",
  "(?:praise|thank|bless) (?:god|the lord|jesus)",
  "thank(?:s| you)(?: (?:so|very) much)?",
  "see (?:you|ya|u)(?: (?:soon|later|tomorrow|there))?",
  "well done|you(?:re| are) welcome|no problem|of course",
  "a+me+n+|hall?elujah|hosanna",
  "(?:ha){2,}h?|(?:he){2,}h?|l(?:o+l)+|lmao+|rofl|e+i+",
  "hi+|hey+|hello+|bye+|goodnight|morning|welcome|congrats|congratulations",
  "ok(?:ay)?|yes+|yeah|yep|no+|nope|wow+|nice|great|cool|sure|true|please|pls|sorry",
  "everyone|everybody|all|family|fam|church|team|guys|friends|brothers|sisters",
  "and|to|you|so|very|much|too|again|o+",
];
const ONLY_CHATTER = new RegExp(`^(?:(?:${PHRASES.join("|")})(?: |$))+$`);
const MAX_GUESS = 140; // a name or a short description; anything longer is conversation

export function isChatter(text: string): boolean {
  if (text.length > MAX_GUESS) return true;
  const plain = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’‘]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return !/\p{L}/u.test(plain) || ONLY_CHATTER.test(plain);
}
