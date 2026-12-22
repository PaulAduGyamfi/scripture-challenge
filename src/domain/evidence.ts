// Model output proposes an identity only. Require a complete approved description
// in the original message, never a substring or a model-supplied quotation.
export type Interpretation =
  { intent: "answer"; candidate: string } | { intent: "ambiguous" | "not_a_guess" };
type Puzzle = { answers: string[]; evidence?: string[] };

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

export function verifyInterpretation(
  message: string,
  puzzle: Puzzle,
  result: Interpretation | "not_a_guess"
) {
  if (result === "not_a_guess") return result;
  if (result.intent !== "answer") return result.intent;
  const id = plain(result.candidate);
  if (!id) return "not_a_guess";
  const accepted = puzzle.answers.some(a => plain(a) === id);
  const supported = supportedDescription(message, puzzle.evidence ?? []);
  if (!accepted) return supported ? "unverified" : "wrong";
  return supported ? "verified" : "unverified";
}
