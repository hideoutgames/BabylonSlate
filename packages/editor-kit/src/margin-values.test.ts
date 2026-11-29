import { describe, expect, it } from "vitest";
import { applyMarginEntry, clampMargin, formatMarginValue, parseMarginInput } from "./margin-values";

describe("parseMarginInput", () => {
  it.each([
    ["one value sets every side", "0.5", [0.5, 0.5, 0.5, 0.5]],
    ["two values set Left and Right, then Top and Bottom", "1, 2", [1, 2, 1, 2]],
    ["four values are Left, Top, Right, Bottom", "0.15, 0, 0, 0.13", [0.15, 0, 0, 0.13]],
    ["whitespace separates as commas do", "  1 2\t3  4 ", [1, 2, 3, 4]],
    ["commas and spaces mix, and repeated separators count once", "1 ,, 2", [1, 2, 1, 2]],
    ["negative and exponent values parse", "-1, 2e-1", [-1, 0.2, -1, 0.2]],
    ["the mixed mark keeps a side in a four-value entry", "0.15, \u2014, 0, \u2014", [0.15, null, 0, null]],
    ["an en dash or a lone hyphen keeps a side too", "\u2013 1 - 2", [null, 1, null, 2]],
  ])("%s", (_, text, expected) => {
    expect(parseMarginInput(text)).toEqual(expected);
  });

  it.each([
    ["no values", ""],
    ["three values", "1, 2, 3"],
    ["five values", "1 2 3 4 5"],
    ["a word", "1, top"],
    ["an incomplete number", "1, -"],
    ["an expression", "1+1"],
    ["the mixed mark as the only value", "\u2014"],
    ["the mixed mark in a two-value entry", "1, \u2014"],
  ])("rejects %s", (_, text) => {
    expect(parseMarginInput(text)).toBeNull();
  });
});

describe("applyMarginEntry", () => {
  it("takes each kept side from the item and every other side from the entry", () => {
    expect(applyMarginEntry([0.25, null, 1, null], [9, 8, 7, 6])).toEqual([0.25, 8, 1, 6]);
    expect(applyMarginEntry([1, 2, 3, 4], [9, 8, 7, 6])).toEqual([1, 2, 3, 4]);
  });
});

describe("clampMargin", () => {
  it("keeps each side within the row's range", () => {
    expect(clampMargin([-1, 0.5, 2, 1], 0, 1)).toEqual([0, 0.5, 1, 1]);
    expect(clampMargin([-1, 5, 0, 0], 0)).toEqual([0, 5, 0, 0]);
    expect(clampMargin([-1, 5, 0, 0])).toEqual([-1, 5, 0, 0]);
  });
});

describe("formatMarginValue", () => {
  it("shows the four sides as numeric fields show them, trailing zeros trimmed", () => {
    expect(formatMarginValue([0.15, 0, 0, 0.13])).toBe("0.15, 0, 0, 0.13");
    expect(formatMarginValue([1.5, 2.25, 0.123456, -0])).toBe("1.5, 2.25, 0.12, 0");
    expect(formatMarginValue([0.123456, 0, 0, 0], 4)).toBe("0.1235, 0, 0, 0");
  });

  it("marks each side a multi-selection differs on and shows the sides it shares", () => {
    expect(formatMarginValue([0.15, 1, 0, 2], undefined, [false, true, false, true])).toBe("0.15, \u2014, 0, \u2014");
    expect(formatMarginValue([0, 0, 0, 0], undefined, [true, true, true, true])).toBe("\u2014, \u2014, \u2014, \u2014");
  });
});
