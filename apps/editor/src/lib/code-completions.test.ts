import { describe, expect, it } from "vitest";
import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { codeCompletions } from "../components/code-completion";
import { codeCompletionSource } from "./code-completions";

const NO_PARENTS = { members: [], ancestorMethods: [] };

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
