// The checks an AI answer to !ask must pass before it reaches the group (ADR 0002): the prose rules,
// and the spoiler guard that keeps answers to the open games out of it.
import { chaptersIn, citationsIn, overlaps, type VerseRef } from "./bible";
import { findBook, mightBeReference, quotesVerse } from "./matching";

export const MAX_ANSWER = 500; // characters of AI prose; the quoted verses come on top

// What the open games would give away: verses for the acronym puzzle and the Midday Review,
// answers and references for the Bible Riddle and Emoji Bible (and the Word Search's reference),
// and the Word Search words nobody has found yet
export interface OpenGames {
  verses: (VerseRef & { text: string; clue: string })[];
  stories: { answers: string[]; reference?: string }[];
  words?: string[];
}

// Naming this many unfound Word Search words gives the game away. One isn't enough on its own, or
// everyday words like LOVE and PEACE would block most answers while the Word Search is open.
export const WORDS_THAT_SPOIL = 2;

// Why the prose can't be posted, or null. `cited` are the references that passed the Bible check.
export function proseProblem(answer: string, cited: VerseRef[]): string | null {
  if (!answer.trim()) return "the answer was empty";
  if (answer.length > MAX_ANSWER) return `the answer was longer than ${MAX_ANSWER} characters`;
  if (/https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|org|net|io|co|ly|me)\b/i.test(answer)) return "it had a link";
  if (answer.includes("@")) return "it had an @";
  if (/\+?\d[\d\s().-]{6,}\d/.test(answer)) return "it had a phone number";
  const unlisted = citationsIn(answer).filter(ref => !cited.some(c => overlaps(c, ref)));
  if (unlisted.length) return "the answer named a verse that isn't in refs";
  return null;
}

const SMALL_WORDS = new Set(["the", "a", "an", "and", "of", "in", "on", "to", "his", "her", "s"]);
const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .split(/[^a-z]+/)
    .filter(w => w && !SMALL_WORDS.has(w));

// "Genesis 6-9", "1 Samuel 17", "Jonah 1:1-17", "Genesis 6:1-9:17" as a book and the chapters it covers
function chapterSpan(reference: string): { book: string; from: number; to: number } | null {
  const m = reference.trim().match(/^(.+?)\s+(\d+)(?::\d+(?:\s*[-–]\s*(?:(\d+):)?\d+)?|\s*[-–]\s*(\d+))?$/);
  const book = m && findBook(m[1]!);
  if (!m || !book) return null;
  return { book, from: Number(m[2]), to: Number(m[3] ?? m[4] ?? m[2]) };
}

// True if the question names a reference while a verse is open to guess. All of these get the same reply,
// right or wrong, so asking about "John 3:16" can't be used to check it as a guess.
export const asksByReference = (open: OpenGames, question: string): boolean =>
  open.verses.length > 0 && mightBeReference(question);

// True if the answer would give away an open game: it cites, quotes or names the chapter of an open
// verse, names a Riddle or Emoji answer, names a chapter of that story or of the Word Search's
// reference, or names several of the unfound Word Search words. A chapter counts whether it comes
// with a verse ("John 3:3") or not ("Psalm 23", "John chapter 3"). `answer` is everything that would be
// posted: the prose and the text of the quoted verses.
export function spoils(open: OpenGames, answer: string, cited: VerseRef[]): boolean {
  const refs = [...cited, ...citationsIn(answer)];
  const chapters = [...refs, ...chaptersIn(answer)];
  for (const v of open.verses) {
    if (refs.some(r => overlaps(r, v))) return true;
    if (chapters.some(c => c.book === v.book && c.chapter === v.chapter)) return true;
    if (quotesVerse(answer, v.text) || quotesVerse(answer, v.clue)) return true;
  }
  const said = new Set(words(answer));
  const named = (phrase: string) => words(phrase).length > 0 && words(phrase).every(w => said.has(w));
  for (const story of open.stories) {
    if (story.answers.some(named)) return true;
    const span = story.reference ? chapterSpan(story.reference) : null;
    if (span && chapters.some(c => c.book === span.book && c.chapter >= span.from && c.chapter <= span.to))
      return true;
  }
  return (open.words ?? []).filter(named).length >= WORDS_THAT_SPOIL;
}
