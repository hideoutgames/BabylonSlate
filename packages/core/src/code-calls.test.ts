import { describe, expect, it } from "vitest";
import { codeNameFinder, findCodeCalls, findCodeMemberModifiers, findCodeNames, namesCodeClass, renameCodeClassName } from "./code-calls";

describe("renameCodeClassName", () => {
  it.each([
    ["spawnActor(Flower);", "spawnActor(Rose);"],
    ["class A extends Flower {\n  near: Flower | null = null;\n  all = new Map<string, Flower>();\n}", "class A extends Rose {\n  near: Rose | null = null;\n  all = new Map<string, Rose>();\n}"],
    ["const kinds = [Flower, ...Flower];", "const kinds = [Rose, ...Rose];"],
    ["pick(day ? Flower : Weed);", "pick(day ? Rose : Weed);"],
    ["log(`${Flower} Flower`);", "log(`${Rose} Flower`);"],
    // A shorthand property keeps its key.
    ["place({ Flower, size: 2 });", "place({ Flower: Rose, size: 2 });"],
  ])("renames the class in %j", (source, renamed) => {
    expect(renameCodeClassName(source, "Flower", "Rose")).toBe(renamed);
  });

  it.each([
    'log("Flower"); // Flower\n/* Flower */',
    "garden.Flower(1); FlowerBed;",
    "const sizes = { Flower: 2 };",
    "class A extends Actor {\n  size = 1\n  Flower = 2;\n  private Flower?: number;\n}",
    // The source's own class, and a declaration the new name would mean instead.
    "class Flower extends Actor {}\nspawnActor(Flower);",
    "const Rose = 1; spawnActor(Flower);",
    // A name the source declares, imports or exports is its own, not the Class.
    "const Flower = 1; spawnActor(Flower);",
    "import { Flower } from \"./garden\";\nspawnActor(Flower);",
    "export { Flower };",
    // Names that are never the Class: an enum's member, a label, a private member.
    "enum Kind { Weed, Flower }",
    "class A extends Actor {\n  #Flower = 1;\n  run() { Flower: for (;;) { break Flower; } return this.#Flower; }\n}",
    // The new name is taken without a declaring word before it: a parameter, a destructured variable, a type's use.
    "function plant(Rose: number) { return Flower; }",
    "const { Rose } = garden; spawnActor(Flower);",
    "let next: Rose | null = null; spawnActor(Flower);",
    // No name code can write.
    ["spawnActor(Flower);", "3D_Rose"],
  ] as Array<string | [string, string]>)("leaves %j alone", (entry) => {
    const [source, to] = typeof entry === "string" ? [entry, "Rose"] : entry;
    expect(renameCodeClassName(source, "Flower", to)).toBe(source);
  });

  it("says whether a source names the Class, so that a caller can report a name it could not follow", () => {
    expect(namesCodeClass("function plant(Rose: number) { return Flower; }", "Flower")).toBe(true);
    expect(namesCodeClass("let near: Flower | null = null;", "Flower")).toBe(true);
    for (const source of [
      'log("Flower"); // Flower',
      "garden.Flower(1); FlowerBed; const sizes = { Flower: 2 };",
      "class Flower extends Actor {}\nspawnActor(Flower);",
      "const Flower = 1; spawnActor(Flower);",
    ]) expect(namesCodeClass(source, "Flower"), source).toBe(false);
  });
});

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

describe("codeNameFinder", () => {
  it("finds a name as code on its line, past comments, strings and columns before it", () => {
    const line = '/* size */ hint = "size"; #size = 1; size = this.#size;';
    const find = codeNameFinder(`\n${line}\n`);
    expect(find("size", 2, 1)).toBe(1 + line.indexOf(" size = this") + 1);
    expect(find("#size", 2, 1)).toBe(1 + line.indexOf("#size"));
    expect(find("#size", 2, 40)).toBe(1 + line.lastIndexOf("#size"));
    expect(find("size", 1, 1)).toBe(-1);
    expect(find("missing", 2, 1)).toBe(-1);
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
