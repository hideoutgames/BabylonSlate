import { describe, expect, it } from "vitest";
import { codeClassNameOfId, isCodeClassName } from "./code-class-name";

describe("Code class names", () => {
  it("takes only identifiers as Class Names", () => {
    expect(["Door", "_door2", "$x"].map(isCodeClassName)).toEqual([true, true, true]);
    expect(["2Door", "my door", "class", "", "Door-1"].map(isCodeClassName)).toEqual([false, false, false, false, false]);
  });

  it("declares the class of an id that is no identifier under a leading underscore", () => {
    expect(["Sliding_Door", "2D_Door", "new"].map(codeClassNameOfId)).toEqual(["Sliding_Door", "_2D_Door", "_new"]);
  });
});
