// Other ways to write a listed riddle answer that mean exactly the same, worked out from its shape, so the
// sheet doesn't need "the wife of Lot" next to "Lot's wife". They're compared like listed answers.

// Notes about the answer, not another name for it: "Lamech (descendant of Cain)", "Joab (killing Amasa)"
const NOTE = /^(?:(?!king\b)[a-z]+ing|and|or|descendant|son|daughter)\b|\b(?:was|is|were|are)\b/i;

// "The bronze serpent (Nehushtan)" -> without the brackets, with them read out, and "Nehushtan" itself.
// In the middle they replace the word before them: "The log (tree) at Marah" -> "The tree at Marah".
export function withoutBrackets(answer: string): string[] {
  const m = /^(.*?)\s*\(([^)]*)\)?\s*(.*)$/.exec(answer);
  if (!m) return [answer];
  const [, before = "", inside = "", after = ""] = m;
  const plain = `${before} ${after}`.trim();
  const name = inside.replace(/^also called /i, "").replace(/ in the KJV$/i, "");
  if (!name || NOTE.test(name)) return [plain];
  if (after) return [plain, `${before} ${name} ${after}`, `${before.replace(/\S+$/, "")}${name} ${after}`];
  // "Ruth and the wife of Uriah (Bathsheba)" is two people, and Bathsheba only one of them
  return / and /.test(before) ? [plain] : [plain, name];
}

const MAX_LISTED = 4; // names in any order, up to 24 ways
function orders(items: string[]): string[][] {
  if (items.length < 2) return [items];
  return items.flatMap((item, i) => orders(items.filter((_, k) => k !== i)).map(rest => [item, ...rest]));
}

function reworded(answer: string): string[] {
  const forms: string[] = [];
  const owned = /^(?:(?:the|an?) )?([\w-]+)['’]s? (.+)$/i.exec(answer);
  if (owned) {
    const [, owner = "", thing = ""] = owned;
    forms.push(`${thing} of ${owner}`, `${owner.replace(/s$/, "")}s ${thing}`); // "jobs wife"
    // "the son of the widow of Nain" for "The widow's son at Nain"
    const [, head, place] = /^(.+?) ((?:at|in|from|on) .+)$/.exec(thing) ?? [];
    if (head) forms.push(`${head} of ${owner} ${place}`);
  }
  const [, start = "", list = ""] = /^(.* of )?(.*)$/i.exec(answer) ?? [];
  const items = list.split(/\s*,\s*(?:and )?|\s+and\s+/i).filter(Boolean);
  // "The pillar of fire and cloud", "Meshach, Abednego and Shadrach"
  if (items.length > 1 && items.length <= MAX_LISTED)
    forms.push(...orders(items).map(order => start + order.join(" and ")));
  return forms;
}

const cache = new Map<string, string[]>();
export function answerForms(answer: string): string[] {
  let forms = cache.get(answer);
  if (!forms) {
    const plain = [answer, ...withoutBrackets(answer)];
    forms = [...new Set([...plain, ...plain.flatMap(reworded)])];
    if (cache.size < 5000) cache.set(answer, forms);
  }
  return forms;
}

// The sheet separates different answers with commas, which also cuts one answer that is a list of names:
// "Shadrach, Meshach and Abednego". Returns that whole answer, or null for answers that are alternatives. Only
// single names count as a list, because "The two spies, Joshua and Caleb" is two ways to say the same thing.
export function wholeList(cell: string): string | null {
  const parts = cell.split(",").map(p => p.trim());
  const last = (parts.pop() ?? "").replace(/^and /i, "and ");
  if (!parts.length || !(/\w and \w/.test(last) || (parts.length > 1 && /^and \w/.test(last)))) return null;
  const isName = (p: string) => /^[A-Z][\w'’-]*$/.test(p) && !last.toLowerCase().includes(p.toLowerCase());
  return parts.every(isName) ? cell.trim() : null;
}
