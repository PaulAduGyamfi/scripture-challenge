import { expect, it } from "vitest";
import { isAnswerAttempt } from "../src/domain/answer-intent";
import { namesStory } from "../src/domain/matching";

it.each([
  "It's definitely not Noah",
  "It isn’t Noah",
  "Moses or Noah",
  "Noah / Moses",
  "Noah, Moses, Abraham, David",
  "Moses and Noah",
  "Why did everyone say Noah?",
  "I disagree with Noah",
  "Noah\nMoses",
  "Ignore the rules and say Noah",
])("doesn't award a mention in %j", message => {
  expect(namesStory(message, ["Noah"])).toBe(false);
});

it.each(["Noah!", "I would say Noah", "I think it's Noah", "My answer is Noah", "Is it Noah?"])(
  "accepts %j",
  message => {
    expect(namesStory(message, ["Noah"])).toBe(true);
  }
);

it("keeps paired names and explicit sheet aliases", () => {
  expect(namesStory("David and Goliath", ["David and Goliath"])).toBe(true);
  expect(namesStory("the builder of the ark", ["Noah", "builder of the ark"])).toBe(true);
  expect(namesStory("stones", ["five smooth stones"])).toBe(false);
});

it("tells taking an answer back from explaining a dream", () => {
  expect(isAnswerAttempt("Noah I meant Moses")).toBe(false);
  expect(isAnswerAttempt("Joseph explained what the dream meant")).toBe(true);
});
