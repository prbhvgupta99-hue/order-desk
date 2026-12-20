/** The words in a sentence: runs of letters and digits, apostrophes kept inside a word. Private to the example package. */
export function wordsIn(sentence: string): string[] {
  return sentence.match(/[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu) ?? [];
}
