import { answerPhrase, isAnswerAttempt } from "./answer-intent";
import { isChatter } from "./chatter";
import { describesAnswer, saysWho } from "./describes";
import { namesStory } from "./matching";
import { answersRiddle } from "./riddle-matching";
import {
  countsFit,
  isForeignName,
  keyWords,
  withVerses,
  type Passage,
  type Verse,
  type Verses,
} from "./words";

// Model output proposes an identity and a passage only. A win needs either a complete approved
// description in the original message (never a substring or a model-supplied quotation), or the right
// verses plus the player's own words fitting them (storyTold and fitsPassage).
export type Interpretation =
  { intent: "answer"; candidate: string; passages?: Verses[] } | { intent: "ambiguous" | "not_a_guess" };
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

// The AI often gives only a story's key verses, so once it's the right story, the player's words may also come from
// this many verses before and after them. More than 5 helped little (test/unseen-answers.eval.test.ts).
const AROUND = 5;

// The part of the puzzle's passage that tells what the player described, or null if it's told elsewhere.
// A chapter can hold several stories, so being in the same chapter isn't enough.
function storyTold(
  message: string,
  described: Verses[] = [],
  puzzle: Puzzle,
  passage: Passage,
  named: boolean
): Passage | null {
  // Other books don't matter: they're usually the same event told again (the Gospels, Chronicles)
  const books = new Set(passage.ranges.map(r => r.book));
  const same = described.filter(d => books.has(d.book));
  const right = same.filter(d => passage.ranges.some(r => overlaps(d, r, named)));
  // More than half of the verses, so listing every chapter about Joseph doesn't count. A story can start a few
  // verses before the reference, in the chapter before it.
  const count = (list: Verses[]) => list.reduce((sum, v) => sum + (v.to ?? 1) - (v.from ?? 1) + 1, 0);
  if (count(right) * 2 <= count(same)) return null;
  if (!passage.broad) return passage;

  // The sheet only gives chapters, so look at just the verses the AI gave. They must be where the listed answer
  // is told: Cana is in John 2:1-11, but not with the money changers in 2:13-22.
  const inside =
    (around = 0) =>
    (v: Verse) =>
      right.some(
        d =>
          d.book === v.book &&
          d.chapter === v.chapter &&
          v.verse >= (d.from ?? 1) - around &&
          v.verse <= (d.to ?? 200) + around
      );
  const story = withVerses(passage.verses.filter(inside()), passage);
  const tellsAnswer = puzzle.answers.some(answer => {
    const known = keyWords(answer).filter(w => passage.words.has(w) && passage.weight(w) >= 1);
    return known.length > 0 && known.every(w => story.words.has(w));
  });
  // Or the player said part of it, other than a name: "butler" for the cupbearer and the baker, if the AI only
  // gave the verses about the butler
  const said = keyWords(message);
  const saidPart = puzzle.answers.some(answer =>
    keyWords(answer).some(
      w => said.includes(w) && story.words.has(w) && !passage.allNames.has(w) && passage.weight(w) >= 2
    )
  );
  if (!named && !tellsAnswer && !saidPart) return null;
  return withVerses(passage.verses.filter(inside(AROUND)), passage);
}

function overlaps(told: Verses, r: Passage["ranges"][number], named: boolean): boolean {
  if (r.book !== told.book || r.chapter !== told.chapter) return false;
  if (named || !r.from) return true;
  if (!told.from) return false;
  const [end, last] = [r.to ?? r.length, Math.min(told.to ?? told.from, r.length)];
  const shared = Math.min(end, last) - Math.max(r.from, told.from) + 1;
  return shared > 0 && shared * 2 >= Math.min(end - r.from, last - told.from) + 1; // half of the shorter one
}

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
  const own = [...puzzle.answers, ...(puzzle.evidence ?? [])];
  const ownWords = new Set(own.flatMap(keyWords));
  const fits = (w: string) => ownWords.has(w) || passage.words.has(w);
  const weight = (w: string) => Math.max(passage.weight(w), ownWords.has(w) ? OWN_WORD : 0);
  const total = (words: string[]) => words.reduce((sum, w) => sum + weight(w), 0);
  // One word is too broad ("Joseph"), and so are words found all over the Bible ("the king's son")
  const matched = said.filter(fits);
  // Words from the rest of the chapter point to another story in it
  const elsewhere = said.filter(w => !fits(w) && passage.chapterWords.has(w) && weight(w) >= 2);
  if (matched.length < 2 || total(matched) - total(elsewhere) < ENOUGH) return false;
  if (said.some(w => isForeignName(w, passage) && !ownWords.has(w))) return false;
  if (!countsFit(message, own, passage)) return false;
  if (!parts.every(part => keyWords(part).some(fits))) return false;
  return !riddle || fitsRiddle(message, said, puzzle.answers, passage, named);
}

// "The sinew of the thigh" -> sinew, "five smooth stones" -> stones
const mainWord = (answer: string): string => keyWords(answer.split(/\bof\b/i)[0] ?? "").at(-1) ?? "";

// A passage has many people and things in it, so a riddle needs the right one
function fitsRiddle(
  message: string,
  said: string[],
  answers: string[],
  passage: Passage,
  named: boolean
): boolean {
  // Described without naming it, as in "the man who built the ark": only if the AI named it from that
  if (!answers.some(text => keyWords(text).some(w => said.includes(w)))) return named;
  return answers.some(text => {
    const answer = keyWords(text);
    const extra = said.filter(w => !answer.includes(w));
    if (extra.length === 0) return false;
    // All of it, plus true details that aren't other people
    if (named && answer.every(w => said.includes(w)))
      return extra.every(w => passage.words.has(w) && !passage.names.has(w) && !/\d/.test(w));
    // The thing itself and whose it was: "the sinew of Jacob" for "the sinew of the thigh". The owner must be
    // in the same verse as the thing, and can't replace another one: Abel's offering isn't Cain's.
    const thing = mainWord(text);
    const owned = /\bof\b|(?<!\bit)['’]s\b/i.test(message);
    const isOwner = (w: string) =>
      passage.names.has(w) && passage.verses.some(v => v.key.includes(w) && v.key.includes(thing));
    return (
      owned && said.includes(thing) && !answer.some(w => passage.allNames.has(w)) && extra.every(isOwner)
    );
  });
}

// Someone from another part of the Bible, so a list of names can't be used to find the answer
const namesOthers = (message: string, passage: Passage | null | undefined): boolean =>
  !!passage && keyWords(answerPhrase(message)).some(w => isForeignName(w, passage));

// In the right area but too broad: "Joseph" for the cupbearer and the baker, "sinew" for the sinew of the thigh.
// Never for a message that has the whole answer in it, or a list of names could be used to find it.
function isClose(message: string, puzzle: Puzzle): boolean {
  const { passage } = puzzle;
  if (!isAnswerAttempt(message) || ASKING.test(message) || isChatter(message)) return false;
  if (namesOthers(message, passage)) return false;
  const said = keyWords(answerPhrase(message));
  const answers = puzzle.answers.map(text => ({ text, answer: keyWords(text) }));
  if (answers.some(({ answer }) => answer.every(w => said.includes(w)))) return false;
  const isName = (w: string) => passage?.names.has(w) ?? false;
  const isTelling = (w: string) => !passage || passage.weight(w) >= 1; // not "king"

  if (puzzle.game !== "riddle")
    return said.some(w => isName(w) || answers.some(({ answer }) => answer.includes(w) && isTelling(w)));
  // The oil in "the widow's jar of oil", but not "golden" for the golden calf
  const isLaterThing = (w: string, text: string) =>
    !!passage && passage.weight(w) >= 1 && text.split(/\bof\b/i).some(part => keyWords(part).at(-1) === w);
  // Anything else said makes a riddle guess a different thing: "dead sea" for the Red Sea
  return answers.some(
    ({ text, answer }) =>
      said.every(w => answer.includes(w) || isName(w)) &&
      said.some(w => w === mainWord(text) || isLaterThing(w, text) || (answer.includes(w) && isName(w)))
  );
}

// Nothing but words of the answer and names from its passage, with a thing among them: it's a guess, whatever the AI
// called it. A name alone could be chat ("good morning Joseph"). Only used for 👀: a listed answer has already won.
function isPartOfAnswer(message: string, { answers, passage }: Puzzle): boolean {
  const said = keyWords(answerPhrase(message));
  const isName = (w: string) => passage?.allNames.has(w) ?? false;
  return answers.some(text => {
    const answer = keyWords(text);
    return (
      said.some(w => answer.includes(w) && !isName(w)) &&
      said.every(w => answer.includes(w) || passage?.names.has(w))
    );
  });
}

// Did the AI name the answer?
export function isAccepted(candidate: string, puzzle: Puzzle): boolean {
  const id = plain(candidate);
  if (!id) return false;
  return (
    puzzle.answers.some(a => plain(a) === id) ||
    (puzzle.game === "riddle" &&
      (answersRiddle(candidate, puzzle.answers) ||
        // However the AI words it: "the youth who fled naked" for "The young man at the arrest"
        describesAnswer(candidate, puzzle.answers, puzzle.passage))) ||
    (puzzle.game === "emoji" && namesStory(candidate, puzzle.answers))
  );
}

export function verifyInterpretation(
  message: string,
  puzzle: Puzzle,
  result: Interpretation | "not_a_guess"
) {
  if (result === "not_a_guess") return result;
  if (result.intent !== "answer") {
    const several = result.intent === "ambiguous";
    if ((several || isPartOfAnswer(message, puzzle)) && isClose(message, puzzle)) return "close";
    // One meaningful word can't be several guesses
    return several && isAnswerAttempt(message) && keyWords(message).length === 1 ? "wrong" : result.intent;
  }
  if (!plain(result.candidate)) return "not_a_guess";
  const accepted = isAccepted(result.candidate, puzzle);
  const supported = supportedDescription(message, puzzle.evidence ?? []);
  if (accepted && supported) return "verified";
  const { passage } = puzzle;
  const story = passage && storyTold(message, result.passages, puzzle, passage, accepted);
  if (story && fitsPassage(message, puzzle, story, accepted)) return "verified";
  // The AI found the right story without knowing it, but the player's words don't prove it: no points, and no 🤔
  const namesSomeone = keyWords(answerPhrase(message)).some(
    w =>
      passage?.allNames.has(w) && !passage.names.has(w) && !puzzle.answers.some(a => keyWords(a).includes(w))
  );
  const found =
    story && (puzzle.game === "emoji" || accepted || !namesSomeone) && !namesOthers(message, passage);
  // Right, with a detail the verses don't have: "Young man seized by Roman soldiers"
  const saysAnswer = accepted && saysWho(message, puzzle.answers, passage);
  if (found || saysAnswer || isClose(message, puzzle)) return "close";
  return accepted || supported ? "unverified" : "wrong";
}
