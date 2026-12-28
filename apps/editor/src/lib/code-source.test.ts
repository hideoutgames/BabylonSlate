import { describe, expect, it } from "vitest";
import { isCodeClassName, replaceSourceRange } from "./code-source";
import { loadCodeTools } from "./code-tools";

async function diagnose(source: string, parent = "Actor") {
  const tools = await loadCodeTools();
  return tools.analyze(source, parent).diagnostics.map(({ code, line, column }) => [code, line, column]);
}

describe("analyzeCodeSource diagnostics", () => {
  it.each([
    ["no default class", "const a = 1;\n", [["code.no_class", 1, 1]]],
    ["a default export that is not a class", "export default function f() {}\n", [["code.default_export", 1, 1]]],
    ["a second default export", "export default class A extends Actor {}\nexport default class B extends Actor {}\n", [["code.syntax", 2, 8]]],
    ["a named export", "export const speed = 1;\nexport default class A extends Actor {}\n", [["code.named_export", 1, 1]]],
    ["an import", "import x from \"y\";\nexport default class A extends Actor {}\n", [["code.import", 1, 1]]],
    ["an import() in a method", "export default class A extends Actor {\n  async beginPlay() { await import(\"https://example.com/m.js\"); }\n}\n", [["code.import", 2, 29]]],
    ["import.meta", "export default class A extends Actor {\n  url = import.meta.url;\n}\n", [["code.import", 2, 9]]],
    ["a missing extends", "export default class A {\n}\n", [["code.extends_missing", 1, 16]]],
    ["a tick setting declared as a field", "export default class A extends Actor {\n  tickInterval = 0.5;\n}\n", [["code.reserved_member", 2, 3]]],
    ["a syntax error", "export default class A extends Actor {\n  tick( {\n}\n", [["code.syntax", 4, 1]]],
    ["a TypeScript syntax error", "export default class A extends Actor {\n  speed: = 1;\n}\n", [["code.syntax", 2, 10]]],
    ["a constructor with a required parameter", "export default class A extends Actor {\n  constructor(speed: number) { super(); }\n}\n", [["code.constructor_params", 2, 15]]],
    ["a member named like the base API", "export default class A extends Actor {\n  ctx = 1;\n  log() {}\n}\n", [["code.reserved_member", 2, 3], ["code.reserved_member", 3, 3]]],
    ["two fields shown under one name", "export default class A extends Actor {\n  moveSpeed = 1;\n  move_speed = 2;\n}\n", [["code.variable_name", 3, 3]]],
    ["two methods shown under one name", "export default class A extends Actor {\n  doThing() {}\n  do_thing() {}\n}\n", [["code.function_name", 3, 3]]],
    ["a generator method", "export default class A extends Actor {\n  *steps() { yield 1; }\n}\n", [["code.generator", 2, 4]]],
    ["a class without a name", "export default class extends Actor {\n}\n", [["code.class_name", 1, 16]]],
    ["a class that extends an expression", "const Base = Actor;\nexport default class A extends (Base ?? Actor) {\n}\n", [["code.extends_expression", 2, 33]]],
  ])("reports %s", async (_label, source, expected) => {
    expect(await diagnose(source)).toEqual(expected);
  });

  it("accepts methods with names of their own, and generators and like-named methods graphs do not see", async () => {
    expect(await diagnose(`export default class A extends (Actor) {
  doThing() {}
  doThings() {}
  async wait() {}
  #doThing() {}
  *#steps() { yield 1; }
  static do_thing() {}
  static *all() { yield 1; }
}
`)).toEqual([]);
  });

  it("reads columns from the authored line where a stripped type stood before them", async () => {
    expect(await diagnose("export default class A<T extends object = {}> extends Pawn {\n  readonly ctx: number = 1;\n}\n")).toEqual([["code.reserved_member", 2, 12]]);
  });

  it("accepts a constructor whose parameters have defaults", async () => {
    expect(await diagnose("export default class A extends Actor {\n  constructor(speed = 2) { super(); }\n}\n")).toEqual([]);
  });
});

describe("analyzeCodeSource", () => {
  it("strips annotations, interfaces and generics line for line and reads the class", async () => {
    const tools = await loadCodeTools();
    const source = `interface Options {
  speed: number;
}
type Pair<T> = [T, T];
function first<T>(pair: Pair<T>): T { return pair[0]; }
export default class Door<T = number> extends Actor implements Options {
  speed: number = first<number>([3, 4]);
  private _secret = 1;
  #hidden = 2;
  static count = 0;
  open(by: number, label?: string): Promise<void> { return Promise.resolve(); }
  get angle(): number { return 0; }
}
`;
    const analysis = tools.analyze(source, "Actor");
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.stripped.split("\n")).toHaveLength(source.split("\n").length);
    expect(analysis.className).toBe("Door");
    expect(source.slice(analysis.classNameRange!.start, analysis.classNameRange!.end)).toBe("Door");
    expect(source.slice(analysis.extendsRange!.start, analysis.extendsRange!.end)).toBe("Actor");
    expect(analysis.fields.map((field) => [field.name, field.variable, field.annotation, field.computed, field.line])).toEqual([["speed", "Speed", "number", true, 7]]);
    expect(analysis.methods.map((method) => [method.name, method.params.map((param) => `${param.name}:${param.annotation}:${param.optional}`), method.returnAnnotation, method.line]))
      .toEqual([["open", ["by:number:false", "label:string:true"], "Promise<void>", 11]]);
  });

  it("reads the annotation of each parameter and field, whatever types, defaults, comments and letters come before it", async () => {
    const tools = await loadCodeTools();
    const analysis = tools.analyze(`export default class Launcher extends Actor {
  onDone: (() => void) | null = null;
  score: number = 0; // points, per round
  add(done: () => void, priority: number): void {}
  join(separator: string = "(", quote = "\\"", count: number = 1): void {}
  move(amount /* m/s, don't scale */: number, by: Map<string, (step: number) => void>, last: boolean): void {}
  färben(größe: number, farbe?: string): void {}
}
`, "Actor");
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.fields.map((field) => [field.name, field.annotation])).toEqual([["onDone", "(() => void) | null"], ["score", "number"]]);
    expect(analysis.methods.map((method) => [method.name, ...method.params.map((param) => `${param.name}${param.optional ? "?" : ""}: ${param.annotation}`)])).toEqual([
      ["add", "done: () => void", "priority: number"],
      ["join", "separator?: string", "quote?: ", "count?: number"],
      ["move", "amount: number", "by: Map<string, (step: number) => void>", "last: boolean"],
      ["färben", "größe: number", "farbe?: string"],
    ]);
  });

  it("reads a name from the code of its line, never from a comment, string or other member before it", async () => {
    const tools = await loadCodeTools();
    const source = `/** Door extends Actor. */ export default class Door extends Actor {
  /** The speed of the door. */ speed: number = 3;
  /* open(by) */ open(by: number): boolean { return by > 0; }
  hint = "count"; private step = 1; count: number = 2;
  /** The opened event. */ opened = new EventDispatcher<[by: number]>();
  /** Runs tick. */ tick(deltaSeconds: number): void { this.log("super.tick"); super.tick(deltaSeconds); }
}
`;
    const analysis = tools.analyze(source, "Actor");
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.classNameRange).toEqual({ start: source.indexOf("Door extends Actor {"), end: source.indexOf("Door extends Actor {") + 4 });
    expect(source.slice(analysis.extendsRange!.start)).toMatch(/^Actor \{/);
    expect(analysis.fields.map((field) => [field.name, field.annotation])).toEqual([["speed", "number"], ["hint", ""], ["step", ""], ["count", "number"]]);
    expect(analysis.methods.map((method) => [method.name, method.params.map((param) => `${param.name}: ${param.annotation}`), method.returnAnnotation]))
      .toEqual([["open", ["by: number"], "boolean"], ["tick", ["deltaSeconds: number"], "void"]]);
    expect(analysis.dispatchers.map((dispatcher) => dispatcher.values.map((value) => value.label))).toEqual([["by"]]);
    expect(analysis.superCalls).toEqual([{ name: "tick", line: 6, column: source.split("\n")[5]!.indexOf("super.tick(d") + 7 }]);
  });

  it("reads which methods are async, and literal parameter defaults", async () => {
    const tools = await loadCodeTools();
    const analysis = tools.analyze(`export default class Loader extends Actor {
  async load(count = 3, mode: "a" | "b" = "b", at = { x: 1 }, computed = Date.now()): Promise<number> { return count; }
  later(): Promise<number> { return Promise.resolve(1); }
  *steps() {}
}
`, "Actor");
    // Only the async keyword makes a method async; returning a Promise does not.
    expect(analysis.methods.map((method) => [method.name, method.isAsync])).toEqual([["load", true], ["later", false], ["steps", false]]);
    expect(analysis.methods[0]!.params.map((param) => [param.name, param.optional, param.defaultValue])).toEqual([
      ["count", true, 3], ["mode", true, "b"], ["at", true, { x: 1 }], ["computed", true, undefined],
    ]);
  });

  it("reads @sealed from a method's own doc comment and TypeScript's private keyword", async () => {
    const tools = await loadCodeTools();
    const analysis = tools.analyze(`export default class Door extends Actor {
  /**
   * Opens it.
   * @sealed
   */
  override open(): void {}
  /** @sealed */ protected async shut() {}
  /* @sealed is only a doc tag in a doc comment */
  lock() {}
  /** @sealed */
  // a line comment between does not detach it
  bolt() {}
  /** Mentions @sealedish and email@sealed.com only. */
  knock() {}
  private hide() {}
  /** @sealed */
  ring() {}
  ping() {}
}
`, "Actor");
    expect(analysis.methods.map((method) => [method.name, method.sealed === true, method.declaredPrivate === true])).toEqual([
      ["open", true, false], ["shut", true, false], ["lock", false, false], ["bolt", true, false], ["knock", false, false],
      ["hide", false, true], ["ring", true, false], ["ping", false, false],
    ]);
  });

  it("reads a static debugCommand as data, never as a field, and reports what is not a string literal", async () => {
    const tools = await loadCodeTools();
    const analysis = tools.analyze(`export default class Heal extends DebugCommand {
  static override debugCommand: DebugCommandInfo = { name: "heal", "description": \`Restores.\`, category: 3 };
  static other = { name: "x" };
}
`, "DebugCommand");
    expect(analysis.debugCommand).toEqual({ name: "heal", description: "Restores.", line: 2, column: 19 });
    expect(analysis.fields).toEqual([]);
    expect(analysis.diagnostics.map(({ code, message, line, column }) => [code, message, line, column]))
      .toEqual([["code.debug_command", "debugCommand.category must be a string literal.", 2, 106]]);
    expect(tools.analyze("export default class Plain extends DebugCommand {}\n", "DebugCommand").debugCommand).toBeNull();
  });
});

describe("the override keyword", () => {
  /** The class body's lines with `member` between them, stripped as the editor strips them. */
  const classWith = (member: string) => `export default class A extends Actor {\n  speed = 1;\n  ${member}\n  end = 2;\n}\n`;

  it.each([
    ["a method", "override beginPlay() {}"],
    ["an async method", "override async beginPlay() {}"],
    ["a method with a return type", "override evaluate(alpha: number): number { return alpha; }"],
    ["an accessibility modifier first", "public override beginPlay(): void {}"],
    ["a protected one", "protected override beginPlay() {}"],
    ["a static method", "static override make(): A { return new A(); }"],
    ["a getter", "override get label(): string { return \"\"; }"],
    ["a setter", "override set label(value: string) {}"],
    ["a generator", "override *steps() {}"],
    ["a field", "override speedLimit = 3;"],
    ["a typed field", "override speedLimit: number = 3;"],
    ["a readonly field", "override readonly speedLimit = 3;"],
    ["comments around it", "/* a */ override /* b */ beginPlay() {}"],
    ["the constructor", "override constructor() { super(); }"],
  ])("is stripped from %s with its line kept, and the result parses", async (_label, member) => {
    const tools = await loadCodeTools();
    const source = classWith(member);
    const analysis = tools.analyze(source, "Actor");
    expect(analysis.diagnostics.filter((entry) => entry.code === "code.syntax")).toEqual([]);
    const lines = analysis.stripped.split("\n");
    expect(lines).toHaveLength(source.split("\n").length);
    expect(lines[2]).not.toMatch(/\boverride\b/);
    // The members around it keep their lines.
    expect(analysis.members.map((entry) => [entry.name, entry.line])).toEqual(expect.arrayContaining([["speed", 2], ["end", 4]]));
  });

  it("records which members were written with override, modifiers and async included", async () => {
    const tools = await loadCodeTools();
    const analysis = tools.analyze(`export default class A extends Actor {
  override constructor() { super(); }
  override beginPlay() {}
  public override async tick(deltaSeconds: number): Promise<void> {}
  static override make() {}
  override get label() { return ""; }
  override speed: number = 2;
  destroyed() {}
  override
  plain() {}
  /* override */ commented() {}
  // override
  lineCommented() {}
  override() {}
  private override _hidden() {}
  label2 = "override";
}
`, "Actor");
    expect(analysis.members.map((member) => [member.name, member.kind, member.static, member.override, member.line, member.column])).toEqual([
      ["constructor", "constructor", false, true, 2, 12],
      ["beginPlay", "method", false, true, 3, 12],
      ["tick", "method", false, true, 4, 25],
      ["make", "method", true, true, 5, 19],
      ["label", "get", false, true, 6, 16],
      ["speed", "field", false, true, 7, 12],
      ["destroyed", "method", false, false, 8, 3],
      // TypeScript reads a modifier followed by a line break as a field of that name, and so does the strip.
      ["override", "field", false, false, 9, 3],
      ["plain", "method", false, false, 10, 3],
      ["commented", "method", false, false, 11, 18],
      ["lineCommented", "method", false, false, 13, 3],
      ["override", "method", false, false, 14, 3],
      ["_hidden", "method", false, true, 15, 20],
      ["label2", "field", false, false, 16, 3],
    ]);
  });
});

describe("Code source ranges", () => {
  it("renames the class and changes its extends at their written ranges, leaving the rest", async () => {
    const tools = await loadCodeTools();
    const source = "// Door\nexport default class Door<T = string> extends Actor { beginPlay() { super.beginPlay(); } }\n";
    const analysis = tools.analyze(source, "Actor");
    const renamed = replaceSourceRange(source, analysis.classNameRange!, "Gate");
    expect(renamed).toBe("// Door\nexport default class Gate<T = string> extends Actor { beginPlay() { super.beginPlay(); } }\n");
    const reparented = replaceSourceRange(renamed, tools.analyze(renamed, "Actor").extendsRange!, "Lockable");
    expect(reparented).toBe("// Door\nexport default class Gate<T = string> extends Lockable { beginPlay() { super.beginPlay(); } }\n");
    expect(tools.analyze(reparented, "Lockable").diagnostics).toEqual([]);
  });

  it("takes extends naming any class without a warning: the code names the parent", async () => {
    const tools = await loadCodeTools();
    expect(tools.analyze("export default class A extends Door {}\n", "Gate").diagnostics).toEqual([]);
  });

  it("takes only identifiers as Class Names", () => {
    expect(["Door", "_door2", "$x"].map(isCodeClassName)).toEqual([true, true, true]);
    expect(["2Door", "my door", "class", "", "Door-1"].map(isCodeClassName)).toEqual([false, false, false, false, false]);
  });
});

