import { describe, expect, it } from "vitest";
import { findCodeCalls, findCodeMemberModifiers, findCodeNames } from "./code-calls";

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

describe("reading a slash, a line break and a name as TypeScript does", () => {
  // `beginPlay` and its call are found only where the method above them ends on the line and at the brace it should.
  it.each([
    ["a division", "return this.hits / this.shots;", 5],
    ["a non-null value divided", "return this.hits! / this.shots;", 5],
    ["a call's and an element's non-null result divided", "return this.at(1)! / this.all[0]! / 2;", 5],
    ["stepped values divided", "return this.shots++ / 2 + this.hits-- / 2;", 5],
    ["members named like keywords divided", "return this.in / this.of;", 5],
    ["a non-null value divided in a template", "return `${this.hp! / this.max} HP`;", 5],
    ["a negated regular expression holding quotes and a brace", "return !/[\"'`{]/.test(this.label);", 5],
    ["a regular expression after a sign", "return \"+\"+/[`{]/.source;", 5],
    ["a template line continued with a backslash", "return `one \\\ntwo`;", 6],
    ["a string line continued with a backslash and a Windows line break", "return \"one \\\r\ntwo\";", 6],
  ])("after %s", (_case, body, line) => {
    const source = `class Made {\n  a() {\n    ${body}\n  }\n  override beginPlay() { Engine.Assets.loadAsset("assets/Rock#rock"); }\n}`;
    expect(findCodeMemberModifiers(source, [{ name: "beginPlay", line, fromColumn: 1 }])).toEqual([{ modifiers: ["override"], line, column: 12 }]);
    expect(findCodeCalls(source, "Engine.Assets.loadAsset").map((call) => call.arguments[0]!.literal)).toEqual(["assets/Rock#rock"]);
  });

  it("names what a source reads in any script, not what it declares or its comments and strings mention", () => {
    const names = findCodeNames([
      "// Sends out the class Enemy.",
      "export default class Größe extends Actor {",
      "  label = \"class Door\";",
      "  override beginPlay() { spawn(Враг, Enemy, Door, this.敵); new Größe(); }",
      "}",
    ].join("\n"));
    expect(["Враг", "Enemy", "Door", "敵", "Größe"].filter((name) => names.has(name))).toEqual(["Враг", "Enemy", "Door"]);
  });

  // Reading any of these again from each character would take minutes: the test's time limit is the check.
  it.each(["!", "/", "\\", "é", "x!/", "x++/", "[/", "`${"])("reads 400,000 characters of %j in one pass", (unit) => {
    expect(findCodeNames(`${unit.repeat(400_000 / unit.length)}\nlast`).has("last")).toBe(true);
  });
});
