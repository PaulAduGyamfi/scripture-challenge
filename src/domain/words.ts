// Turning messages, answers and Bible chapters into comparable words

// Different words for the same thing, mostly where Bible translations differ. Shared by every question,
// so only add words that always mean the same thing in a Bible story. The first is the one compared.
const SYNONYMS = [
  ["cupbearer", "butler"],
  ["baker", "chef"],
  ["prison", "jail", "prisoner", "imprisoned", "jailed", "dungeon"],
  ["sinew", "tendon"],
  ["fish", "whale"],
  ["donkey", "ass"],
  ["pig", "swine"],
  ["snake", "serpent"],
  ["boat", "ship"],
  ["tomb", "grave", "sepulchre"],
  ["demon", "devil"],
  ["robe", "coat"],
  ["build", "built", "builded"],
  ["speak", "spoke", "spake", "talk", "talked"],
  ["thief", "robber", "thieves"],
  ["baby", "babe", "infant"],
  ["bread", "loaf", "loaves"],
  ["sycamore", "sycomore"],
  ["forget", "forgot", "forgat"],
  // The New Testament of the King James Version spells these differently
  ["noah", "noe"],
  ["elijah", "elias"],
  ["elisha", "eliseus"],
  ["isaiah", "esaias"],
  ["jeremiah", "jeremias", "jeremy"],
  ["jonah", "jonas"],
  ["hosea", "osee"],
];
const FIRST = new Map(SYNONYMS.flatMap(([first = "", ...others]) => others.map(w => [w, first] as const)));

const NUMBERS = new Map(
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty"
    .split(" ")
    .map((word, i) => [word, String(i)])
);
for (const [i, word] of ["thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"].entries())
  NUMBERS.set(word, String(30 + 10 * i));

export const digits = (word: string): string => NUMBERS.get(word) ?? word; // "five" -> "5"

// "butler" -> "cupbearer", "whales" -> "fish"
export const canonical = (word: string): string =>
  FIRST.get(word) ?? FIRST.get(word.replace(/s$/, "")) ?? word;

export const joinWords = (text: string): string => text.replace(/\bcup[ -]bearer/gi, "cupbearer");

// Endings don't matter when checking a word against a chapter: "dreaming" and "dreams" -> "dream"
function root(word: string): string {
  if (word === "thrice") return "3";
  const same = digits(canonical(word));
  const stem = same.replace(/(?:ing|ed|es|s|e)$/, "");
  return stem.length >= 3 ? canonical(stem) : same;
}

// Words that say nothing about which story is meant
const EMPTY = new Set(
  (
    "a an the and or but if so of in on at to by for from with into out up down as than then there here " +
    "i me my we us our you your he him his she her they them their it its this that these those " +
    "who whom whose which what when where why how is was were are be been am do does did done has have had " +
    "will would can could should not no yes yeah one some any all very too also just really only about after " +
    "before while because said says say get got go went came come make made man men guy person people woman " +
    "good great nice well morning afternoon evening night day today tomorrow happy bless amen church family see know " +
    "lady story bible book god lord thing think guess maybe sure definitely answer please pls sorry ok oh oo eii lol haha"
  ).split(" ")
);

// The meaningful words of a text, as roots
export function keyWords(text: string): string[] {
  const words = joinWords(text.normalize("NFKC").toLowerCase())
    .replace(/[’‘]/g, "'")
    .replace(/'s\b/g, "")
    .replace(/'/g, "")
    .match(/[a-z]+|\d+/g);
  return (words ?? []).filter(w => !EMPTY.has(w)).map(root);
}

// The chapters a story or riddle is about, from its sheet Reference. Built by src/bible.ts.
export interface Chapter {
  book: string;
  chapter: number;
}
export interface Passage {
  chapters: Chapter[];
  words: ReadonlySet<string>; // roots of every word in them
  names: ReadonlySet<string>; // the people and places among those words
  allNames: ReadonlySet<string>; // people and places anywhere in the Bible
  // How much a word says about where in the Bible we are: near 0 for "king", 7 for one in a single chapter
  weight: (word: string) => number;
}

// Someone or somewhere from a different part of the Bible, like Moses in a story from Genesis 40
export const isForeignName = (word: string, passage: Passage): boolean =>
  passage.allNames.has(word) && !passage.words.has(word);
