import { describe, expect, it } from "vitest";
import { openErrorSummary } from "./open-errors";

describe("openErrorSummary", () => {
  it.each([
    [["FT_Hero"], "1 error in FT_Hero"],
    [["FT_Hero", "FT_Hero"], "2 errors in FT_Hero"],
    [["Main", "FT_Hero", "Main"], "3 errors in Main (2), FT_Hero (1)"],
    [["A", "B", "C"], "3 errors in A (1), B (1), C (1)"],
    [["A", "B", "C", "D", "E", "D"], "6 errors in A (1), B (1), C (1) and 2 more"],
  ])("names where %j are", (names, summary) => {
    expect(openErrorSummary(names)).toBe(summary);
  });

  it("says nothing without errors", () => expect(openErrorSummary([])).toBeNull());
});
