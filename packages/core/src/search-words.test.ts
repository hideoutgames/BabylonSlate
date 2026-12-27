import { expect, it } from "vitest";
import { holdsSearchWords, searchWords } from "./search-words";

it("finds text that holds every typed word in any order", () => {
  const found = (query: string) => holdsSearchWords("3d timeline clip", searchWords(query));
  expect([found("Timeline  Clip 3D "), found("clip line"), found("timeline sound"), found("  ")]).toEqual([true, true, false, true]);
});
