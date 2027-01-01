// Turning messages, answers and Bible verses into comparable words
import { joinNumbers, numbersFit } from "./numbers";

// Different names for the same thing in any Bible story, so one can stand for the other in an exact answer.
// The first is the one compared.
const SAME = [
  ["cupbearer", "butler"],
  ["prison", "jail"],
  ["sinew", "tendon"],
  ["donkey", "ass"],
  ["pig", "swine"],
  ["snake", "serpent"],
  ["boat", "ship"],
  ["tomb", "grave", "sepulchre"],
  // Bible translations use different words for these
  ["cloak", "mantle"],
  ["staff", "rod"],
  ["bronze", "brass", "brazen"],
  ["curtain", "veil"],
  ["lampstand", "candlestick"],
  ["scepter", "sceptre"],
  ["rooster", "cock"],
  ["sandal", "shoe"],
  ["cherubim", "cherub"],
  ["medium", "witch"],
  ["jailer", "jailor"],
  ["magician", "sorcerer"],
  ["paralytic", "paralyzed", "paralysed"],
  ["unrighteous", "unjust"],
  ["unforgiving", "unmerciful"],
  ["slothful", "lazy"],
  ["grateful", "thankful"],
  // The New Testament of the King James Version spells these differently
  ["noah", "noe"],
  ["elijah", "elias"],
  ["elisha", "eliseus"],
  ["isaiah", "esaias"],
  ["jeremiah", "jeremias", "jeremy"],
  ["jonah", "jonas"],
  ["hosea", "osee"],
];
// Related words, only for checking a description against its passage. They can't replace each other in an
// answer: a whale is Jonah's fish, but not one of the two fish.
const RELATED = [
  ["prison", "prisoner", "imprisoned", "jailed", "dungeon"],
  ["baker", "chef"],
  ["fish", "whale"],
  ["demon", "devil"],
  ["robe", "coat"],
  ["build", "built", "builded"],
  ["speak", "spoke", "spake", "talk", "talked"],
  ["thief", "robber", "thieves"],
  ["baby", "babe", "infant"],
  ["bread", "loaf", "loaves"],
  ["sycamore", "sycomore"],
  ["forget", "forgot", "forgat"],
  ["fled", "flee", "fleeing", "fugitive", "escape", "escaped"],
  ["naked", "nude", "unclothed"],
  ["spit", "spat"],
];
const firsts = (groups: string[][]) =>
  new Map(groups.flatMap(([first = "", ...others]) => others.map(w => [w, first] as const)));
const sameAs = firsts(SAME);
const relatedTo = firsts(RELATED);

// "butler" -> "cupbearer", "tendons" -> "sinew"
export const canonical = (word: string): string =>
  sameAs.get(word) ?? sameAs.get(word.replace(/s$/, "")) ?? word;

export const joinWords = (text: string): string =>
  text
    .replace(/\bcup[ -]bearer/gi, "cupbearer")
    .replace(/\bax[e]?[ -]?head/gi, "axe head")
    .replace(/\ben-dor\b/gi, "endor")
    .replace(/\bmagi\b/gi, "wise men")
    .replace(/\bborn (blind|lame|deaf)\b/gi, "$1 from birth");

// Endings don't matter when checking a word against a passage: "dreaming" and "dreams" -> "dream",
// "Midianites" -> "midian"
const roots = new Map<string, string>();
function root(word: string): string {
  let found = roots.get(word);
  if (found === undefined) {
    const first = (w: string) => relatedTo.get(canonical(w)) ?? canonical(w);
    const same = first(word);
    const stem = same.replace(/(?:ites?|ing|ed|es|s|e)$/, "");
    found = stem.length >= 3 ? first(stem) : same;
    if (roots.size < 50_000) roots.set(word, found); // the whole Bible has about 13,000 different words
  }
  return found;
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
    "lady story bible book god lord thing think guess maybe sure surely probably certainly definitely answer please pls sorry ok oh oo eii lol haha " +
    "dont doesnt didnt cant wont isnt wasnt"
  ).split(" ")
);

// Every word of a text in order, with numbers as one figure: "five thousand" -> "5000"
function split(text: string): string[] {
  const words = joinWords(text.normalize("NFKC").toLowerCase())
    .replace(/[’‘]/g, "'")
    // A well of water, unlike "well done"
    .replace(/(\b(?:the|a)|'s) well\b/g, "$1 waterwell")
    .replace(/\b(?:ran|run|runs|running) (?:away|off)\b/g, "fled")
    .replace(/'s\b/g, "")
    .replace(/'/g, "")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .match(/[a-z]+|\d+/g);
  return joinNumbers(words ?? []);
}

export const allWords = (text: string): string[] => split(text).map(root);

// The meaningful words of a text, as roots
export const keyWords = (text: string): string[] =>
  split(text)
    .filter(w => !EMPTY.has(w))
    .map(root);

// The verses a story or riddle is about, from its sheet Reference, or a guess, from the AI
export interface Verses {
  book: string;
  chapter: number;
  from?: number; // both missing when only the chapter is known
  to?: number;
}
export interface Verse {
  book: string;
  chapter: number;
  verse: number;
  all: string[]; // every word in order, as roots
  key: string[]; // the meaningful ones
  names: string[]; // the people and places
}
// Built from a sheet Reference by src/bible.ts
export interface Passage {
  ranges: (Verses & { length: number })[]; // with how many verses the chapter has
  broad: boolean; // some of the reference is whole chapters, which can hold other stories too
  verses: Verse[];
  words: ReadonlySet<string>;
  names: ReadonlySet<string>;
  chapterWords: ReadonlySet<string>; // every word of the chapters, also outside the verses
  allNames: ReadonlySet<string>; // people and places anywhere in the Bible
  // How much a word says about where in the Bible we are: near 0 for "king", 7 for one in a single chapter
  weight: (word: string) => number;
}

export const withVerses = (verses: Verse[], rest: Omit<Passage, "verses" | "words" | "names">): Passage => ({
  ...rest,
  verses,
  words: new Set(verses.flatMap(v => v.key)),
  names: new Set(verses.flatMap(v => v.names)),
});

// Someone or somewhere from a different part of the Bible, like Moses in a story from Genesis 40
export const isForeignName = (word: string, passage: Passage): boolean =>
  passage.allNames.has(word) && !passage.chapterWords.has(word);

// Does every number in the message count the same thing in the passage, or in one of these texts?
export const countsFit = (message: string, texts: string[], passage: Passage): boolean =>
  numbersFit(
    allWords(message),
    [...passage.verses.map(v => v.all), ...texts.map(allWords)],
    w => keyWords(w).length > 0
  );
