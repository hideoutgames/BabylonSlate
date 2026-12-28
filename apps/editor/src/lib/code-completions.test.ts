import { describe, expect, it } from "vitest";
import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { codeCompletions, completingInText } from "../components/code-completion";
import { codeHeaderForSave } from "../services/code-compiler";
import { codeCompletionSource } from "./code-completions";
import { codeParentMembers } from "./code-parent-members";
import { loadCodeTools } from "./code-tools";

const NO_PARENTS = { members: [], ancestors: [] };

/** A parsed TypeScript state with the caret where `|` is. */
function stateAt(marked: string): { state: EditorState; pos: number } {
  const pos = marked.indexOf("|");
  const state = EditorState.create({ doc: marked.replace("|", ""), extensions: [javascript({ typescript: true })] });
  ensureSyntaxTree(state, state.doc.length, 5_000);
  return { state, pos };
}

/** The Code tab's completions at `|`. */
async function complete(marked: string): Promise<CompletionResult | null> {
  const { state, pos } = stateAt(marked);
  return await codeCompletionSource(null, NO_PARENTS)(new CompletionContext(state, pos, false));
}

async function labels(marked: string): Promise<string[]> {
  return (await complete(marked))?.options.map((option) => option.label) ?? [];
}

describe("completingInText", () => {
  it.each([
    ["// see this.|", true], ["/* this.| */", true], ['const a = "this.|";', true], ["const a = 'this.|", true],
    ["const a = `this.| ${b}`;", true], ["const a = /this.|/;", true],
    ["const a = `at ${this.|}`;", false], ["this.|", false], ["// done\nthis.|", false], ["/* x */ this.|", false], ['"a" + this.|', false],
  ])("%s is text: %s", (marked, text) => {
    expect(completingInText(stateAt(marked))).toBe(text);
  });
});

describe("Engine and Math in a Code tab's completions", () => {
  it("offer Engine and Math while a name is typed in an expression", async () => {
    const result = await complete("export default class Door extends Actor {\n  beginPlay() {\n    Eng|\n  }\n}\n");
    expect(result?.from).toBe("export default class Door extends Actor {\n  beginPlay() {\n    ".length);
    expect(result?.options).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Engine", type: "namespace", detail: "Engine functions" }),
      expect.objectContaining({ label: "Math", type: "namespace" }),
    ]));
    // Accepting writes the name alone.
    expect(result?.options.find((option) => option.label === "Engine")?.apply).toBeUndefined();
    expect(await labels("const total = 1 + Ma|")).toContain("Math");
    expect(await labels("export default class Door extends Actor {\n  speed = Eng|\n}\n")).toContain("Engine");
  });

  it("leave members, text, types and member declarations alone", async () => {
    for (const marked of [
      "export default class Door extends Actor {\n  beginPlay() {\n    x.Eng|\n  }\n}\n",
      "export default class Door extends Actor {\n  beginPlay() {\n    this.ctx?.Eng|\n  }\n}\n",
      'export default class Door extends Actor {\n  beginPlay() {\n    this.log("Eng|");\n  }\n}\n',
      "export default class Door extends Actor {\n  beginPlay() {\n    // Eng|\n  }\n}\n",
      "/* Eng| */\n",
      "let speed: Eng|",
      "export default class Door extends Actor {\n  Eng|\n}\n",
    ]) expect(await labels(marked), marked).not.toContain("Engine");
  });

  it("are not in an Execute Script body's completions, which have no engine API", () => {
    const { state, pos } = stateAt("const value = Eng|");
    const result = codeCompletions(new CompletionContext(state, pos, false), "typescript", ["delta"]);
    expect(result?.options.map((option) => option.label)).toEqual(expect.arrayContaining(["delta", "value"]));
    expect(result?.options.map((option) => option.label)).not.toContain("Engine");
  });
});

const ENEMY_BASE = `export default class EnemyBase extends Actor {
  health: number = 100;
  _armor = 2;
  #shield = 1;
  static count = 0;
  takeDamage(amount: number): void { this.health -= amount; }
  reset() {}
  _hidden() {}
  #secret() {}
  static make() {}
}`;
const BOSS = `export default class Boss extends EnemyBase {
  health = 500;
  roar(times: number) {}
  reset() {}
}`;

/** The project's Code assets as the registry lists them once saved: headers only, as for closed tabs. */
async function savedAssets() {
  const saved = async (stem: string, source: string, parent: string) => {
    const { parentClass, meta } = await codeHeaderForSave({ source }, parent, [], stem);
    return { path: `assets/${stem}.code.hasset`, header: { type: "Code", name: stem, parentClass, payload: meta as unknown as Record<string, unknown> } };
  };
  const enemy = await saved("EnemyBase", ENEMY_BASE, "Actor");
  // Boss's extends resolves against EnemyBase's saved header.
  const { parentClass, meta } = await codeHeaderForSave({ source: BOSS }, "Actor", [enemy], "Boss");
  return [enemy, { path: "assets/Boss.code.hasset", header: { type: "Code", name: "Boss", parentClass, payload: meta as unknown as Record<string, unknown> } }];
}

/** `this.` completion in a class of Parent `parent` whose source is `marked`. */
async function thisCompletion(marked: string, parent: string) {
  const { state, pos } = stateAt(marked);
  // A bare `this.` does not parse: the Code tab reads the class from the last source that did, as here.
  const analysis = (await loadCodeTools()).analyze(marked.replace("|", "x;"), parent);
  const result = await codeCompletionSource(analysis, codeParentMembers(parent, await savedAssets()))(new CompletionContext(state, pos, false));
  return { state, pos, result: result! };
}

describe("this. completion in a child of a Code class", () => {
  const GRUNT = "export default class Grunt extends EnemyBase {\n  speed = 3;\n  charge(target: Actor) {}\n  override beginPlay() {\n    this.|\n  }\n}\n";

  it("lists the Code parent's public fields and methods after the class's own and before the base API and engine members", async () => {
    const { result } = await thisCompletion(GRUNT, "EnemyBase");
    const at = (label: string) => result.options.findIndex((option) => option.label === label);
    const option = (label: string) => result.options.find((entry) => entry.label === label);
    expect(option("speed")).toMatchObject({ type: "property", boost: 10 });
    expect(option("charge")).toMatchObject({ type: "method", boost: 10 });
    expect(option("health")).toMatchObject({ type: "property", detail: "EnemyBase: number", boost: 5 });
    expect(option("takeDamage")).toMatchObject({ type: "method", detail: "EnemyBase (amount: number)", boost: 5 });
    expect(option("reset")).toMatchObject({ type: "method", detail: "EnemyBase ()", boost: 5 });
    expect(option("self")?.boost).toBeUndefined();
    expect(option("getActorLocation")?.boost).toBe(-1);
    expect(at("speed")).toBeLessThan(at("health"));
    expect(at("takeDamage")).toBeLessThan(at("self"));
    expect(at("self")).toBeLessThan(at("getActorLocation"));
    // Private and static members are not the child's to call.
    for (const hidden of ["_armor", "#shield", "shield", "count", "_hidden", "#secret", "secret", "make"]) {
      expect(result.options.map((entry) => entry.label), hidden).not.toContain(hidden);
    }
  });

  it("walks the whole Code chain, the nearest declaration winning, and lets the class's own win over both", async () => {
    const { result } = await thisCompletion("export default class Elite extends Boss {\n  reset() {}\n  override beginPlay() {\n    this.|\n  }\n}\n", "Boss");
    const byLabel = (label: string) => result.options.filter((option) => option.label === label);
    expect(byLabel("health")).toEqual([expect.objectContaining({ detail: "Boss", boost: 5 })]);
    expect(byLabel("roar")).toEqual([expect.objectContaining({ detail: "Boss (times: number)" })]);
    expect(byLabel("takeDamage")).toEqual([expect.objectContaining({ detail: "EnemyBase (amount: number)" })]);
    expect(byLabel("reset")).toEqual([expect.objectContaining({ boost: 10 })]);
    expect(byLabel("reset")[0]?.detail).toBeUndefined();
  });

  it("leaves a class of an engine base alone: its own, the base API and the engine members", async () => {
    const { result } = await thisCompletion("export default class Door extends Actor {\n  open() {}\n  override beginPlay() {\n    this.|\n  }\n}\n", "Actor");
    const labels = result.options.map((option) => option.label);
    expect(labels).toEqual(expect.arrayContaining(["open", "self", "log", "getActorLocation"]));
    expect(labels).not.toContain("health");
    expect(labels).not.toContain("takeDamage");
  });

  it("writes a method's call with the caret inside the parentheses only when it takes arguments, and a field's name alone", async () => {
    const { state: start, pos, result } = await thisCompletion(GRUNT, "EnemyBase");
    const accept = (label: string) => {
      let state = start;
      const option = result.options.find((entry) => entry.label === label)!;
      if (!option.apply) return `${label} (name only)`;
      const view = { get state() { return state; }, dispatch: (spec: Parameters<typeof state.update>[0]) => { state = state.update(spec).state; } };
      (option.apply as (view: unknown, completion: unknown, from: number, to: number) => void)(view, option, result.from, pos);
      const line = state.doc.lineAt(state.selection.main.head);
      const caret = state.selection.main.head - line.from;
      return `${line.text.slice(0, caret)}|${line.text.slice(caret)}`.trim();
    };
    expect(accept("takeDamage")).toBe("this.takeDamage(|)");
    expect(accept("reset")).toBe("this.reset()|");
    expect(accept("charge")).toBe("this.charge(|)");
    expect(accept("health")).toBe("health (name only)");
    expect(accept("speed")).toBe("speed (name only)");
  });
});
