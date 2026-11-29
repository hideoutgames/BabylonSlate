import { describe, expect, it } from "vitest";
import { findCodeMemberModifiers } from "./code-calls";

describe("findCodeMemberModifiers", () => {
  it("reads the modifiers before each member name from the tokens, never from comments, strings or other lines", () => {
    const source = [
      "class A extends B {",
      "  public override async tick(deltaSeconds: number) {}",
      "  /* override */ commented() {}",
      "  // override",
      "  lineCommented() {}",
      "  override",
      "  plain() {}",
      "  label = \"override\"; override *steps() {}",
      "  static override make() {}",
      "  override /* why */ get size() { return 1; }",
      "}",
    ].join("\n");
    const found = findCodeMemberModifiers(source, [
      { name: "tick", line: 2, fromColumn: 1 },
      { name: "commented", line: 3, fromColumn: 1 },
      { name: "lineCommented", line: 5, fromColumn: 1 },
      { name: "plain", line: 7, fromColumn: 1 },
      { name: "steps", line: 8, fromColumn: 10 },
      { name: "make", line: 9, fromColumn: 1 },
      { name: "size", line: 10, fromColumn: 1 },
      { name: "missing", line: 2, fromColumn: 1 },
    ]);
    expect(found).toEqual([
      { modifiers: ["async", "override", "public"], line: 2, column: 25 },
      { modifiers: [], line: 3, column: 18 },
      { modifiers: [], line: 5, column: 3 },
      // TypeScript reads a modifier followed by a line break as a field of that name.
      { modifiers: [], line: 7, column: 3 },
      { modifiers: ["override"], line: 8, column: 33 },
      { modifiers: ["override", "static"], line: 9, column: 19 },
      { modifiers: ["get", "override"], line: 10, column: 26 },
      null,
    ]);
  });
});
