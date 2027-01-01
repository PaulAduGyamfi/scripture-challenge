import { withoutBrackets } from "./answer-forms";
import { answerPhrase, isAnswerAttempt } from "./answer-intent";
import { isChatter } from "./chatter";
import { splitReference } from "./matching";
import { answersRiddle } from "./riddle-matching";
import { BOOKS, type Guess as Ref } from "../types";
import { allWords, countsFit, keyWords, type Passage } from "./words";

// Many riddles are about someone or something without a name ("The blind man at Bethsaida"), and there are many
// right ways to say who that is. So instead of comparing wording, this checks the meaning in two steps: is it the
// same kind of person or thing, and is everything else said true in the riddle's own verses?

// Where the kind of person or thing ends and the details start: "The blind man | at Bethsaida"
const DETAILS =
  /\b(?:of|at|in|on|from|who|whom|which|that|with|under|between|to|for|by|called|when|during|after|before|whose|where|and)\b|[,(]/i;
const FILLER = new Set(
  ["a", "an", "the", "very", "certain", "this", "that", "some", "just"].flatMap(allWords)
);
const NAMELESS = new Set(["unknown", "unnamed", "nameless", "anonymous", "unidentified"].flatMap(allWords));
const SAME_KIND: [RegExp, string][] = [
  [/\b(?:youth|lad|teenager)\b/g, "young man"],
  [/\b(?:guy|fellow|fella|dude|gentleman)\b/g, "man"],
  [/\b(?:lady|female)\b/g, "woman"],
];
// The Gospels often just say "he" for him
const JESUS = allWords("Jesus")[0];
// Clear enough on their own: "the eunuch" for "The Ethiopian eunuch", unlike "the king" or "the woman"
const ROLES = "centurion eunuch jailer paralytic invalid medium criminal guest captain"
  .split(" ")
  .flatMap(allWords);
const PEOPLE = new Set([
  ...ROLES,
  ..."man woman boy girl child king queen servant soldier widow prophet leper thief slave"
    .split(" ")
    .flatMap(allWords),
]);
// A name of its own, unlike a people: "Eglon king of Moab", not "Samaritan woman"
const OF_A_PEOPLE = /(?:ite|ian|itan|ish|ess)s?$/i;

// "The Bible doesn't name the young man" and "the young man is not named" say he's unnamed. The "not" in them
// would otherwise take the answer back.
const NOT = "(?:n't| not| never)";
const IN_THE_BIBLE = "(?: (?:in|by) (?:the )?(?:bible|scripture|gospel))?$";
const sayUnnamed = (phrase: string): string =>
  phrase
    .replace(new RegExp(`^(?:the )?bible (?:do(?:es)?${NOT}|never) name `), "unnamed ")
    .replace(new RegExp(`^(.+?),? (?:who )?(?:is|was)${NOT} named${IN_THE_BIBLE}`), "unnamed $1")
    .replace(new RegExp(`^(.+?)${NOT} named${IN_THE_BIBLE}`), "unnamed $1")
    .replace(
      new RegExp(`^(.+) whose name (?:(?:we|i|they) do${NOT} know|is${NOT} (?:known|given)|is unknown)$`),
      "unnamed $1"
    );

const sameKind = (text: string): string =>
  SAME_KIND.reduce((result, [word, kind]) => result.replace(word, kind), text.toLowerCase());
const wordsOf = (text: string): string[] => allWords(text).filter(w => !FILLER.has(w));

interface Guess {
  words: string[];
  details: string[];
  places: Set<string>; // "in Gethsemane", unlike "the young man Judas"
  owned: (kind: string) => boolean; // "the blind man's father" is about the father
}

function read(message: string): Guess | null {
  if (/[<>{}]/.test(message) || isChatter(message)) return null;
  // One comma is fine before more about the same person: "young man fled, leaving his cloth"
  const phrase = sayUnnamed(sameKind(answerPhrase(message))).replace(
    /,(?= *(?:who|leaving|when|after|and)\b)/,
    ""
  );
  if (!isAnswerAttempt(phrase)) return null;
  const owners = new Set([...phrase.matchAll(/([a-z]+)['’]s?\b/g)].flatMap(m => allWords(m[1] ?? "")));
  const places = [...phrase.matchAll(/\b(?:in|at|near|from) (?:the )?([a-z-]+)/g)];
  return {
    words: wordsOf(phrase),
    details: [...new Set(keyWords(phrase))],
    places: new Set(places.flatMap(m => allWords(m[1] ?? ""))),
    owned: kind => owners.has(kind),
  };
}

// Everything up to the last word of the kind, if all of it was said: "naked young man | who fled"
function subject(words: string[], kind: string[]): string[] | null {
  const end = Math.max(...kind.map(w => words.indexOf(w)));
  return kind.every(w => words.includes(w)) ? words.slice(0, end + 1) : null;
}

// Does the Bible name the person? "Eglon king of Moab", "King Ahaz", "Joshua the high priest", or any listed answer
// that is just a name: "Nebuchadnezzar, The king of Babylon"
function isNamed(answers: string[], passage: Passage): boolean {
  return answers.some(answer => {
    const [first = "", ...rest] = answer.trim().split(/\s+/);
    const isName = (w: string) => !OF_A_PEOPLE.test(w) && allWords(w).some(r => passage.allNames.has(r));
    if (/^(?:the|an?)$/i.test(first)) return false;
    if (/['’]s?$/.test(first)) return false; // "Pilate's wife"
    return isName(first) || (PEOPLE.has(first.toLowerCase()) && isName(rest[0] ?? ""));
  });
}

function fits(guess: Guess, answer: string, passage: Passage, named: boolean): boolean {
  const listed = sameKind(answer);
  const whole = wordsOf(listed.split(DETAILS)[0] ?? "").filter(w => !NAMELESS.has(w));
  const isName = (w: string) => passage.allNames.has(w);
  // "Joseph's silver cup" is also "the silver cup", but "David and Goliath" isn't just David
  const unowned = whole.filter(w => !isName(w));
  const kinds = [whole, ...(unowned.length > 1 || ROLES.includes(unowned[0] ?? "") ? [unowned] : [])];
  if (!whole.length || /\band\b|&/.test(listed.replace(/\(.*?\)/g, ""))) return false;

  const own = new Set(keyWords(listed));
  const isTrue = (w: string) => own.has(w) || passage.words.has(w);
  // Not the owner: "A soldier's spear" is about the spear
  const owners = new Set([...listed.matchAll(/([a-z]+)['’]/g)].flatMap(m => allWords(m[1] ?? "")));
  const person = whole.find(w => PEOPLE.has(w) && !owners.has(w));

  // "An unknown man", "the young unnamed man": right when the answer is a man the Bible doesn't name
  const nameless = guess.words.some(w => NAMELESS.has(w));
  const rest = guess.words.filter(w => !NAMELESS.has(w));
  // "The unnamed Sabbath-breaker" is a man without the sheet saying so
  if (nameless && !named && wordsOf(listed).some(w => NAMELESS.has(w)) && rest.join() === "man")
    return !person || person === "man";
  // The answer must be one person: "The four lepers of Samaria" isn't "an unknown leper"
  const several = (listed.match(/[a-z]+s\b/g) ?? []).some(w => person && allWords(w).includes(person));
  if (nameless && (!person || named || several)) return false;
  if (nameless && person && rest.includes(person) && rest.every(w => whole.includes(w))) return true;

  const tells = (kind: string[], strict: boolean): boolean => {
    const about = subject(rest, kind);
    if (!about || guess.owned(kind.at(-1) ?? "")) return false;
    // What comes before must describe them too: "naked young man", not "the mother of the blind man"
    if (!about.every(w => kind.includes(w) || (keyWords(w).length > 0 && isTrue(w) && !isName(w))))
      return false;
    // Nothing else said: enough for "young man", but not for "man"
    if (rest.every(w => kind.includes(w)))
      return kind.length > 1 ? !strict && !kind.some(isName) : ROLES.includes(kind[0] ?? "");

    const details = guess.details.filter(w => !kind.includes(w) && !NAMELESS.has(w));
    const right = details.filter(isTrue);
    // Words from elsewhere in the chapter say nothing either way, but someone else's name is wrong
    const unproven = details.filter(w => !isTrue(w) && !passage.chapterWords.has(w));
    const isPlace = (w: string) => guess.places.has(w) && passage.chapterWords.has(w);
    if (details.some(w => isName(w) && !isTrue(w) && w !== JESUS && !isPlace(w))) return false;
    if (!right.some(w => !isName(w)) || unproven.length > right.length) return false;
    return !strict || (unproven.length === 0 && right.length > 1);
  };
  // One word ("church") or a name several people share ("Zedekiah") says less, so the details must all be right,
  // unless the whole answer was said
  const complete = [...own].every(w => guess.details.includes(w));
  if (kinds.some(kind => tells(kind, !complete && (kind.length === 1 || kind.some(isName))))) return true;
  // "The man who followed at the arrest" for the young man, if the verses have only one man
  const count = passage.verses.flatMap(v => v.all).filter(w => w === person).length;
  return !!person && whole.length > 1 && count === 1 && tells([person], true);
}

// "King David" for David. In the New Testament "King Saul" would be someone else, and there are no apostles in the Old.
const TITLE =
  /^(?:the )?(king|queen|prophet|prophetess|judge|priest|apostle|disciple|saint|st\.?) ([a-z-]+)$/;
const NEW_ONLY = new Set(["apostle", "disciple", "saint", "st", "st."]);
function titled(message: string, answers: string[], passage: Passage): boolean {
  const [, title = "", name = ""] = TITLE.exec(answerPhrase(message)) ?? [];
  if (!name || !answers.some(a => a.toLowerCase() === name)) return false;
  const old = passage.ranges.every(r => BOOKS.findIndex(b => b === r.book) < BOOKS.indexOf("Matthew"));
  return old ? !NEW_ONLY.has(title) : !(title === "king" && name === "saul");
}

// Needs exact verses: a whole chapter can have several blind men in it
export function describesAnswer(message: string, answers: string[], passage?: Passage | null): boolean {
  if (!passage || passage.broad) return false;
  if (titled(message, answers, passage)) return true;
  const guess = read(message);
  const named = isNamed(answers, passage);
  return (
    !!guess &&
    answers
      .flatMap(withoutBrackets)
      // "The seven golden lampstands" isn't "The golden lampstand"
      .some(answer => countsFit(message, [answer], passage) && fits(guess, answer, passage, named))
  );
}

export const tellsVerse = (passage: Passage | null | undefined, { book, chapter, verse }: Ref): boolean =>
  !!passage?.verses.some(v => v.book === book && v.chapter === chapter && v.verse === verse);

// The listed answer, or any true description of the same person or thing, with or without the riddle's verse
export function solvesRiddle(text: string, answers: string[], passage?: Passage | null): boolean {
  const said = splitReference(text);
  return [text, said && tellsVerse(passage, said.guess) ? said.rest : ""].some(
    t => !!t && (answersRiddle(t, answers) || describesAnswer(t, answers, passage))
  );
}

// Says the whole kind of person or thing, like "young man", whatever else it says about them
export function saysWho(message: string, answers: string[], passage?: Passage | null): boolean {
  const guess = passage ? read(message) : null;
  return (
    !!guess &&
    answers.flatMap(withoutBrackets).some(answer => {
      const kind = wordsOf(sameKind(answer).split(DETAILS)[0] ?? "").filter(w => !NAMELESS.has(w));
      return kind.length > 1 && !!subject(guess.words, kind) && !guess.owned(kind.at(-1) ?? "");
    })
  );
}
