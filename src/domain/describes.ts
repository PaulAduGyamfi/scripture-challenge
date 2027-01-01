import { answerPhrase, isAnswerAttempt } from "./answer-intent";
import { isChatter } from "./chatter";
import { allWords, keyWords, type Passage } from "./words";

// Many riddles are about someone or something without a name ("The blind man at Bethsaida"), and there are many
// right ways to say who that is. So instead of comparing wording, this checks the meaning in two steps: is it the
// same kind of person or thing, and is everything else said true in the riddle's own verses?

// Where the kind of person or thing ends and the details start: "The blind man | at Bethsaida"
const DETAILS =
  /\b(?:of|at|in|on|from|who|whom|which|that|with|under|between|to|for|by|called|when|during|after|before|whose|where|and)\b|[,(]/i;
const FILLER = new Set(["a", "an", "the", "very", "certain", "this", "that", "some", "just"]);
const NAMELESS = new Set(["unknown", "unnamed", "nameless", "anonymous", "unidentified"].flatMap(allWords));
const SAME_KIND: [RegExp, string][] = [
  [/\b(?:youth|lad|teenager)\b/g, "young man"],
  [/\b(?:guy|fellow|fella|dude|gentleman)\b/g, "man"],
  [/\b(?:lady|female)\b/g, "woman"],
];
// The Gospels often just say "he" for him
const JESUS = allWords("Jesus")[0];
const PEOPLE = new Set(
  "man woman boy girl child king queen servant soldier widow prophet leper criminal thief slave".split(" ")
);

const sameKind = (text: string): string =>
  SAME_KIND.reduce((result, [word, kind]) => result.replace(word, kind), text.toLowerCase());
const wordsOf = (text: string): string[] => allWords(text).filter(w => !FILLER.has(w));

interface Guess {
  words: string[];
  details: string[];
  owned: (kind: string) => boolean; // "the blind man's father" is about the father
}

function read(message: string): Guess | null {
  if (/[<>{}]/.test(message) || isChatter(message)) return null;
  // One comma is fine before more about the same person: "young man fled, leaving his cloth"
  const phrase = sameKind(answerPhrase(message)).replace(/,(?= *(?:who|leaving|when|after|and)\b)/, "");
  if (!isAnswerAttempt(phrase)) return null;
  const owners = new Set([...phrase.matchAll(/([a-z]+)['’]s?\b/g)].flatMap(m => allWords(m[1] ?? "")));
  return { words: wordsOf(phrase), details: [...new Set(keyWords(phrase))], owned: kind => owners.has(kind) };
}

// Everything up to the last word of the kind, if all of it was said: "naked young man | who fled"
function subject(words: string[], kind: string[]): string[] | null {
  const end = Math.max(...kind.map(w => words.indexOf(w)));
  return kind.every(w => words.includes(w)) ? words.slice(0, end + 1) : null;
}

function fits(guess: Guess, answer: string, passage: Passage): boolean {
  const listed = sameKind(answer);
  const whole = wordsOf(listed.split(DETAILS)[0] ?? "");
  const isName = (w: string) => passage.allNames.has(w);
  // "Joseph's silver cup" is also "the silver cup", but "David and Goliath" isn't just David
  const unowned = whole.filter(w => !isName(w));
  const kinds = [whole, ...(unowned.length > 1 ? [unowned] : [])];
  if (!whole.length || /\band\b|&/.test(listed.replace(/\(.*?\)/g, ""))) return false;

  const own = new Set(keyWords(listed));
  const isTrue = (w: string) => own.has(w) || passage.words.has(w);
  const person = whole.find(w => PEOPLE.has(w));

  // "An unknown man", "the young unnamed man": right when the answer is a man the Bible doesn't name
  const nameless = guess.words.some(w => NAMELESS.has(w));
  const named =
    whole.at(-1) !== person ? whole.some(isName) : isName(whole[0] ?? "") && /\w the \w/.test(listed);
  const rest = guess.words.filter(w => !NAMELESS.has(w));
  if (nameless && (!person || named)) return false;
  if (nameless && person && rest.includes(person) && rest.every(w => whole.includes(w))) return true;

  const tells = (kind: string[], strict: boolean): boolean => {
    const about = subject(rest, kind);
    if (!about || guess.owned(kind.at(-1) ?? "")) return false;
    // What comes before must describe them too: "naked young man", not "the mother of the blind man"
    if (!about.every(w => kind.includes(w) || (keyWords(w).length > 0 && isTrue(w) && !isName(w))))
      return false;
    // Nothing else said: enough for "young man", but not for "man"
    if (rest.every(w => kind.includes(w))) return !strict && kind.length > 1 && !kind.some(isName);

    const details = guess.details.filter(w => !kind.includes(w) && !NAMELESS.has(w));
    const right = details.filter(isTrue);
    // Words from elsewhere in the chapter say nothing either way, unless it's someone else's name
    const unproven = details.filter(w => !isTrue(w) && !passage.chapterWords.has(w));
    const saysOwnNames = [...own].filter(isName).every(w => guess.details.includes(w));
    if (
      details.some(
        w => isName(w) && !isTrue(w) && w !== JESUS && !(saysOwnNames && passage.chapterWords.has(w))
      )
    )
      return false;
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

// Needs exact verses: a whole chapter can have several blind men in it
export function describesAnswer(message: string, answers: string[], passage?: Passage | null): boolean {
  if (!passage || passage.broad) return false;
  const guess = read(message);
  return !!guess && answers.some(answer => fits(guess, answer, passage));
}
