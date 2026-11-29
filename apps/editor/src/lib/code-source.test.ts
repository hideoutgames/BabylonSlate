import { describe, expect, it } from "vitest";
import { compileCodeAsset } from "./code-compile";
import { codeLifecycleFor } from "./code-template";
import { hasCodeSourceErrors, isCodeClassName, renameCodeExtends, replaceSourceRange } from "./code-source";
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
    ["a missing extends", "export default class A {\n}\n", [["code.extends_missing", 1, 16]]],
    ["extends that is not the Parent", "export default class A extends Pawn {}\n", [["code.extends_parent", 1, 32]]],
    ["a syntax error", "export default class A extends Actor {\n  tick( {\n}\n", [["code.syntax", 4, 1]]],
    ["a TypeScript syntax error", "export default class A extends Actor {\n  speed: = 1;\n}\n", [["code.syntax", 2, 10]]],
    ["a constructor with a required parameter", "export default class A extends Actor {\n  constructor(speed: number) { super(); }\n}\n", [["code.constructor_params", 2, 15]]],
    ["a member named like the base API", "export default class A extends Actor {\n  ctx = 1;\n  log() {}\n}\n", [["code.reserved_member", 2, 3], ["code.reserved_member", 3, 3]]],
    ["two fields shown under one name", "export default class A extends Actor {\n  moveSpeed = 1;\n  move_speed = 2;\n}\n", [["code.variable_name", 3, 3]]],
  ])("reports %s", async (_label, source, expected) => {
    expect(await diagnose(source)).toEqual(expected);
  });

  it("reads columns from the authored line where a stripped type stood before them", async () => {
    expect(await diagnose("export default class A<T extends object = {}> extends Pawn {}\n")).toEqual([["code.extends_parent", 1, 55]]);
  });

  it("accepts a constructor whose parameters have defaults", async () => {
    expect(await diagnose("export default class A extends Actor {\n  constructor(speed = 2) { super(); }\n}\n")).toEqual([]);
  });

  it("reports lifecycle methods that the Parent's lifecycle never runs", async () => {
    const tools = await loadCodeTools();
    const analysis = tools.analyze("export default class Match extends GameInstance {\n  beginPlay() {}\n  init() {}\n}\n", "GameInstance");
    const result = compileCodeAsset({
      analysis, path: "assets/Match.code.hasset", classId: "Match", className: "Match", parentClassId: "GameInstance",
      payload: { source: "x" }, lifecycle: codeLifecycleFor("GameInstance"), isActor: false, ancestors: [], graphId: "code:assets/Match.code.hasset",
    });
    expect(result.entry).toBeNull();
    expect(result.diagnostics).toEqual([{
      code: "code.lifecycle_parent", line: 2, column: 3,
      message: "beginPlay never runs for this Parent: its lifecycle is init, tick, end.",
    }]);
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
});

describe("Code source edits from the Inspector", () => {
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

  it("makes extends naming another class than the Parent a warning only", async () => {
    const tools = await loadCodeTools();
    const { diagnostics } = tools.analyze("export default class A extends Door {}\n", "Gate");
    expect(diagnostics).toEqual([expect.objectContaining({ code: "code.extends_parent", severity: "warning" })]);
    expect(hasCodeSourceErrors(diagnostics)).toBe(false);
  });

  it("renames the default class's extends for a renamed Parent, and nothing else", () => {
    expect(renameCodeExtends("// extends Door\nexport default class A<T extends Door> extends Door {\n  x = Door;\n}\n", "Door", "Gate"))
      .toBe("// extends Door\nexport default class A<T extends Door> extends Gate {\n  x = Door;\n}\n");
    expect(renameCodeExtends("export default class A extends Doorway {}\n", "Door", "Gate")).toBe("export default class A extends Doorway {}\n");
  });

  it("takes only identifiers as Class Names", () => {
    expect(["Door", "_door2", "$x"].map(isCodeClassName)).toEqual([true, true, true]);
    expect(["2Door", "my door", "class", "", "Door-1"].map(isCodeClassName)).toEqual([false, false, false, false, false]);
  });
});

