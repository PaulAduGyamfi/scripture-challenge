import { closeEnough } from "./matching";

const numbers = new Map(
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty"
    .split(" ")
    .map((word, i) => [word, String(i)])
);
for (const [i, word] of ["thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"].entries())
  numbers.set(word, String(30 + 10 * i));

// Only omit reviewed modifiers. Colours, titles, and relationships often identify the answer.
const optional = new Set(["smooth", "wooden", "burning"]);
const countRequired = new Set([
  "days",
  "years",
  "months",
  "weeks",
  "hours",
  "minutes",
  "nights",
  "times",
  "cubits",
  "pieces",
  "seconds",
  "kings",
  "chronicles",
  "corinthians",
  "thessalonians",
  "peter",
]);
// An extra owner must be compatible with the object, not just any possessive.
const owners = new Map([
  ["stone", "david"],
  ["ark", "noah"],
  ["staff", "moses"],
  ["coat", "joseph"],
]);

function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\b([a-z]+)'s\b/g, "$1")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .trim();
}

// Strip only common framing. Every remaining word must belong to the same answer.
function guessPhrase(text: string): string {
  return (
    text
      // Only discard an earlier guess when the player explicitly corrects it.
      .replace(/^(?:[a-z]+ (?:sorry i mean|i meant)|not [a-z]+ (?:it is|it)|correction) /, "")
      .replace(
        /^(?:i think|i guess|i believe|i m guessing|im guessing|i would say|i d say|maybe|please) /,
        ""
      )
      .replace(
        /^(?:is it|could it be|they re|they are|it is|its|it|my guess is|(?:my )?answer(?: is)?|the answer is) /,
        ""
      )
      .replace(/ (?:please|pls|i think|final answer|for sure|i guess|o+|oo+h+)$/, "")
  );
}

function tokens(phrase: string): string[] {
  return phrase
    .split(" ")
    .filter(w => w && !["the", "a", "an"].includes(w))
    .map(w => numbers.get(w) ?? w);
}

function sameWord(actual: string, expected: string): boolean {
  if (actual === expected) return true;
  if (/\d/.test(actual + expected)) return false;
  if (actual.replace(/(.)\1{2,}/g, "$1") === expected) return true;
  if (expected.endsWith("s") && !/(ss|us|is|moses)$/.test(expected) && actual + "s" === expected) return true;
  return closeEnough(actual, expected, 6);
}

function matches(guess: string[], answer: string[], possessive: boolean): boolean {
  if (!answer.length || !guess.length) return false;
  const head = answer.at(-1) ?? "";
  const owner = owners.get(head.replace(/s$/, ""));
  let i = possessive && guess[0] === owner && answer[0] !== owner ? 1 : 0;
  let matched = false;
  for (const [j, word] of answer.entries()) {
    const current = guess[i];
    if (word === "and") {
      if (current === "and" || current === "n") i++;
      continue;
    }
    if (current && sameWord(current, word)) {
      matched = true;
      i++;
      continue;
    }
    if (j + 1 < answer.length && optional.has(word)) continue;
    // Quantities can be omitted for objects, but never replace a conflicting count.
    const next = answer[j + 1];
    if (/^\d+$/.test(word) && next && !/^\d+$/.test(next) && (j === 0 || answer[j - 1] === "and")) {
      const end = answer.indexOf("and", j + 1);
      const noun = end === -1 ? head : answer[end - 1];
      if (noun && (noun.endsWith("s") || noun === "fish" || noun === "men") && !countRequired.has(noun))
        continue;
    }
    return false;
  }
  return matched && i === guess.length;
}

export function answersRiddle(message: string, answers: string[]): boolean {
  if (/[❌❎🚫]|^\s*>/u.test(message)) return false;
  const raw = normalize(message);
  const phrase = guessPhrase(raw);
  const possessive = /\b[a-z]+['’]s\b/i.test(message.replace(/\bit['’]s\b/gi, ""));
  const guess = tokens(phrase);
  return answers.some(answer => {
    const full = normalize(answer);
    if (!full) return false;
    if (raw === full || phrase === full) return true;
    if (/[|/]/.test(message)) return false;
    if (/^[a-z]( [a-z]){2,}$/.test(phrase) && phrase.replaceAll(" ", "") === full) return true;
    const expected = tokens(full);
    if (matches(guess, expected, possessive)) return true;
    // Repeated guesses are common in chat. Compare both halves before dropping one.
    const half = guess.length / 2;
    return (
      Number.isInteger(half) &&
      guess.slice(0, half).every((w, i) => w === guess[i + half]) &&
      matches(guess.slice(0, half), expected, possessive)
    );
  });
}
