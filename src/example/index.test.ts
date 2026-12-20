import { describe, expect, it } from "vitest";
import { countWords } from "./index.js";

// Tests go through the entry point, never ./lib/impl.js.
describe("countWords", () => {
  it.each([
    ["", 0],
    ["one", 1],
    ["  two   words  ", 2],
    ["Don't stop, it's 9 o'clock!", 5],
  ])("counts %j as %i words", (sentence, words) => {
    expect(countWords(sentence)).toBe(words);
  });
});
