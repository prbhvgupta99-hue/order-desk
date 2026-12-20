/**
 * Example package: a copy-me template for a deep module (see src/README.md). Delete it when you no longer need it.
 * This root file is an entry point; lib/ holds the implementation, which no other package can import.
 */
import { wordsIn } from "./lib/impl.js";

/** How many words a sentence has, counting runs of letters and digits; punctuation and extra spaces don't count. */
export function countWords(sentence: string): number {
  return wordsIn(sentence).length;
}
