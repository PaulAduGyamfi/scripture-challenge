import { answerPhrase, isAnswerAttempt } from "./answer-intent";
import { isChatter } from "./chatter";
import { namesStory } from "./matching";
import { answersRiddle } from "./riddle-matching";
import { isForeignName, keyWords, type Chapter, type Passage } from "./words";

// Model output proposes an identity and a passage only. A win needs either a complete approved
// description in the original message (never a substring or a model-supplied quotation), or the right
// passage plus the player's own words fitting it (pointsToPassage and fitsPassage).
export type Interpretation =
  { intent: "answer"; candidate: string; passages?: Chapter[] } | { intent: "ambiguous" | "not_a_guess" };
export interface Puzzle {
  game?: "riddle" | "emoji";
  answers: string[];
  evidence?: string[];
  passage?: Passage | null; // from the sheet's Reference; without it only approved descriptions win
}

function plain(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/'/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

// Normalize small, meaning-preserving differences only, retaining order and counts.
function description(text: string) {
  return plain(text)
    .replace(/\b(?:the|a|an)\b/g, " ")
    .replace(/\bthree\b/g, "3")
    .replace(/\bthirty\b/g, "30")
    .replace(/\bconstructed\b/g, "built")
    .replace(/\bdefeated\b/g, "beat")
    .replace(/\s+/g, " ")
    .trim();
}

function supportedDescription(message: string, evidence: string[]) {
  if (/[❌❎🚫🙄>|/]/u.test(message)) return false;
  const phrase = plain(message)
    .replace(/^(?:[a-z]+ sorry i mean|correction|e+i+|i think|i guess|maybe) /, "")
    .replace(/^(?:its|it is|is it|my answer is) /, "")
    .replace(/^(?:(?:the|that|dis|de) (?:one|man|guy|person|woman|lady|prophet) who) /, "")
    .replace(/ (?:o+|please|pls|i think)$/, "");
  return evidence.some(fact => {
    const key = description(fact);
    return key.split(" ").length >= 2 && description(phrase) === key;
  });
}

// More than half of the chapters the AI named must be the puzzle's, so listing every chapter about Joseph
// doesn't count. Other books don't matter: they're usually the same event told again (the Gospels, Chronicles).
function pointsToPassage(named: Chapter[] = [], passage: Passage): boolean {
  const books = new Set(passage.chapters.map(c => c.book));
  const same = named.filter(c => books.has(c.book));
  const right = same.filter(c => passage.chapters.some(p => p.book === c.book && p.chapter === c.chapter));
  return right.length * 2 > same.length;
}

const isLong = ({ chapters }: Passage): boolean =>
  chapters.some(a => chapters.filter(b => b.book === a.book).length > 2);

// Chosen by comparing made-up descriptions of 20 stories with each other (test/passage-answers.eval.test.ts)
const ENOUGH = 4.5; // for example "fish" and "swallowed", or a rare word and a common one
const OWN_WORD = 4; // at least, for a word of the listed answer itself

const PERSON = "one|man|men|guy|person|people|woman|women|lady|boy|girl|king|queen|prophet|he|she";
const ASKING = new RegExp(`(?<!\\b(?:${PERSON}) )\\b(?:who|what|when|where|how)\\b.*\\?`, "is");

// Do the player's own words fit the passage? Checked without the AI, so a wrong or tricked reply can't win.
function fitsPassage(message: string, puzzle: Puzzle, passage: Passage, named: boolean): boolean {
  if (/[<>{}]/.test(message) || ASKING.test(message) || isChatter(message)) return false;
  const riddle = puzzle.game === "riddle";
  // Commas are fine when telling a story, as long as every part is about it
  const parts = riddle ? [message] : message.split(/[,;\n]/).filter(part => /\w/.test(part));
  if (!parts.every(isAnswerAttempt)) return false;

  const said = [...new Set(keyWords(message))];
  const ownWords = new Set([...puzzle.answers, ...(puzzle.evidence ?? [])].flatMap(keyWords));
  const fits = (w: string) => ownWords.has(w) || passage.words.has(w);
  // One word is too broad ("Joseph"), and so are words found all over the Bible ("the king's son")
  const matched = said.filter(fits);
  const weight = (w: string) => Math.max(passage.weight(w), ownWords.has(w) ? OWN_WORD : 0);
  if (matched.length < 2 || matched.reduce((sum, w) => sum + weight(w), 0) < ENOUGH) return false;
  if (said.some(w => isForeignName(w, passage) && !ownWords.has(w))) return false;
  if (said.some(w => /\d/.test(w) && !fits(w))) return false; // a different number
  if (!parts.every(part => keyWords(part).some(fits))) return false;
  // A long reference like Genesis 6-9 holds several stories, so there the AI must have named the right one
  if (!riddle) return named || !isLong(passage);
  return fitsRiddle(message, said, puzzle.answers, passage, named);
}

// "The sinew of the thigh" -> sinew, "five smooth stones" -> stones
const mainWord = (answer: string): string => keyWords(answer.split(/\bof\b/i)[0] ?? "").at(-1) ?? "";

// A chapter has many people and things in it, so a riddle needs the right one
function fitsRiddle(
  message: string,
  said: string[],
  answers: string[],
  passage: Passage,
  named: boolean
): boolean {
  const shared = answers
    .map(text => ({ text, answer: keyWords(text) }))
    .filter(({ answer }) => answer.some(w => said.includes(w)));
  if (shared.length === 0) return named; // described without naming it: "the man who built the ark"
  return shared.some(({ text, answer }) => {
    const extra = said.filter(w => !answer.includes(w));
    if (extra.length === 0) return false;
    // All of it, plus true details that aren't other people
    if (named && answer.every(w => said.includes(w)))
      return extra.every(w => passage.words.has(w) && !passage.names.has(w) && !/\d/.test(w));
    // The thing itself and whose it was: "the sinew of Jacob" for "the sinew of the thigh"
    const owned = /\bof\b|(?<!\bit)['’]s\b/i.test(message);
    return owned && said.includes(mainWord(text)) && extra.every(w => passage.names.has(w));
  });
}

// In the right area but too broad: "Joseph" for the cupbearer and the baker, "sinew" for the sinew of the thigh.
// Never for a message that has the whole answer in it, or a list of names could be used to find it.
function isClose(message: string, puzzle: Puzzle): boolean {
  if (!isAnswerAttempt(message) || ASKING.test(message) || isChatter(message)) return false;
  const { passage } = puzzle;
  const said = keyWords(answerPhrase(message));
  if (passage && said.some(w => isForeignName(w, passage))) return false;
  const answers = puzzle.answers.map(text => ({ text, answer: keyWords(text) }));
  if (answers.some(({ answer }) => answer.every(w => said.includes(w)))) return false;
  const isName = (w: string) => passage?.names.has(w) ?? false;
  const isTelling = (w: string) => !passage || passage.weight(w) >= 1; // not "king"

  if (puzzle.game !== "riddle")
    return said.some(w => isName(w) || answers.some(({ answer }) => answer.includes(w) && isTelling(w)));
  // Anything else said makes a riddle guess a different thing: "dead sea" for the Red Sea
  return answers.some(
    ({ text, answer }) =>
      said.every(w => answer.includes(w) || isName(w)) &&
      said.some(w => w === mainWord(text) || (answer.includes(w) && isName(w)))
  );
}

export function verifyInterpretation(
  message: string,
  puzzle: Puzzle,
  result: Interpretation | "not_a_guess"
) {
  if (result === "not_a_guess") return result;
  if (result.intent !== "answer")
    return result.intent === "ambiguous" && isClose(message, puzzle) ? "close" : result.intent;
  const id = plain(result.candidate);
  if (!id) return "not_a_guess";
  const accepted =
    puzzle.answers.some(a => plain(a) === id) ||
    (puzzle.game === "riddle" && answersRiddle(result.candidate, puzzle.answers)) ||
    (puzzle.game === "emoji" && namesStory(result.candidate, puzzle.answers));
  const supported = supportedDescription(message, puzzle.evidence ?? []);
  if (accepted && supported) return "verified";
  const { passage } = puzzle;
  if (passage && pointsToPassage(result.passages, passage) && fitsPassage(message, puzzle, passage, accepted))
    return "verified";
  if (isClose(message, puzzle)) return "close";
  return accepted || supported ? "unverified" : "wrong";
}
