import { describe, expect, it } from "vitest";
import { passageOf } from "../src/bible";
import { verifyInterpretation } from "../src/domain/evidence";

// Whatever the AI calls it, however it's worded, and on stories no rule was written for
describe("naming part of the answer", () => {
  const STORIES = [
    ["The jawbone of a donkey", "Judges 15", "jawbone", "Samson", "Elijah"],
    ["The bronze serpent", "Numbers 21:4-9", "serpent", "Moses", "Eve"],
    ["The scarlet cord", "Joshua 2", "cord", "Rahab", "Delilah"],
    ["The widow's jar of oil", "2 Kings 4:1-7", "oil", "Elisha", "Aaron"],
    ["The basket of bulrushes", "Exodus 2:1-10", "basket", "Pharaoh", "Peter"],
    ["The mantle of the prophet", "2 Kings 2:1-14", "mantle", "Elijah", "Ruth"],
  ] as const;
  const verdict = (guess: string, answer: string, reference: string, intent: "ambiguous" | "not_a_guess") =>
    verifyInterpretation(
      guess,
      { game: "riddle", answers: [answer], passage: passageOf(reference) },
      { intent }
    );

  describe.each(STORIES)("%s", (answer, reference, thing, owner, stranger) => {
    it.each([
      thing,
      `the ${thing}!!`,
      `it's the ${thing} for sure`,
      `definitely the ${thing}`,
      `${owner}'s ${thing}`,
      `the ${thing} of ${owner}`,
    ])("is 👀 for %s", guess => {
      expect(verdict(guess, answer, reference, "not_a_guess")).toBe("close");
      expect(verdict(guess, answer, reference, "ambiguous")).toBe("close");
    });
    it.each([
      `${stranger}'s ${thing}`,
      `my ${thing} is at home`,
      `not the ${thing}`,
      `good morning ${owner}`,
      `${owner} are you coming to church?`,
    ])("is nothing for %s", guess =>
      expect(verdict(guess, answer, reference, "not_a_guess")).toBe("not_a_guess")
    );
  });

  it("needs the thing, not a word describing it", () =>
    expect(verdict("bronze", "The bronze serpent", "Numbers 21:4-9", "not_a_guess")).toBe("not_a_guess"));
  it("knows a well of water from well done", () => {
    expect(verdict("the Samaritan's well", "Jacob's well", "John 4", "not_a_guess")).toBe("close");
    expect(verdict("well done", "Jacob's well", "John 4", "not_a_guess")).toBe("not_a_guess");
  });
  it("is one wrong guess, not several, when it's one name", () =>
    expect(verdict("maybe Miriam", "The bronze serpent", "Numbers 21:4-9", "ambiguous")).toBe("wrong"));
});
