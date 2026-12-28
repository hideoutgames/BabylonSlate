/** The words of a typed search, in lower case; none for a blank one. */
export function searchWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** Whether lower-case `text` holds every word of a search, in any order and anywhere in it. */
export function holdsSearchWords(text: string, words: readonly string[]): boolean {
  return words.every((word) => text.includes(word));
}
