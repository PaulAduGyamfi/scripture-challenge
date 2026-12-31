// Numbers in words and figures, so "five thousand", "5,000" and "5000" are the same
const NUMBERS = new Map(
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty"
    .split(" ")
    .map((word, i) => [word, i])
);
for (const [i, word] of ["thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"].entries())
  NUMBERS.set(word, 30 + 10 * i);
const OLD = new Map([
  ["twice", 2],
  ["thrice", 3],
  ["threescore", 60],
  ["fourscore", 80],
]);

export const digits = (word: string): string => String(NUMBERS.get(word) ?? word); // "five" -> "5"

const valueOf = (word = ""): number | undefined =>
  /^\d+$/.test(word) ? Number(word) : (NUMBERS.get(word) ?? OLD.get(word));

// ["five", "thousand", "men"] -> ["5000", "men"], ["an", "hundred", "and", "twenty"] -> ["an", "120"]
export function joinNumbers(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length;) {
    let total = 0; // the finished thousands
    let part: number | null = null; // what's being counted now
    let last = Infinity; // the last value added, so "two three" stays two numbers
    let next = i;
    while (next < words.length) {
      const and = part !== null && words[next] === "and" && last >= 20 ? 1 : 0; // "a hundred and twenty"
      const word = words[next + and];
      const value = valueOf(word);
      if (word === "hundred" && !and && (part ?? 1) < 100) {
        part = (part ?? 1) * 100;
        last = 100;
      } else if (word === "thousand" && !and && last !== 1000) {
        total += (part ?? 1) * 1000;
        part = 0;
        last = 1000;
      } else if (
        value !== undefined &&
        (part === null ||
          (value < last &&
            (last >= 100 || value < 10 || (value < 20 && (last === 60 || last === 80))) &&
            last >= 20))
      ) {
        part = (part ?? 0) + value;
        last = value;
      } else break;
      next += and + 1;
    }
    if (part === null) out.push(words[i++] ?? "");
    else {
      // "one of them" isn't a count
      out.push(next === i + 1 && words[i] === "one" ? "one" : String(total + part));
      i = next;
    }
  }
  return out;
}

const ORDINALS = new Set(
  "second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth".split(" ")
);
const isNumber = (word: string): boolean => /^\d+$/.test(word) || ORDINALS.has(word);

// "Fed five thousand" and "five loaves" fit the feeding of the 5,000; "two thousand" and "twelve loaves" don't,
// although the verses have a two and a twelve. The number has to count the same thing. Both sides are words with
// their numbers joined (allWords in words.ts); isThing says whether a word can be what's counted.
export function numbersFit(said: string[], texts: string[][], isThing: (word: string) => boolean): boolean {
  return said.every((n, i) => {
    if (!isNumber(n)) return true;
    const near = texts.flatMap(t => t.flatMap((w, k) => (w === n ? [t.slice(k + 1, k + 4)] : [])));
    if (near.length === 0) return false;
    const thing = said[i + 1] ?? "";
    if (!isThing(thing) || !texts.some(t => t.includes(thing))) return true;
    return near.some(words => words.includes(thing));
  });
}
