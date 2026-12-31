import { describe, expect, it } from "vitest";
import { CompletionContext, type Completion, type CompletionResult } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { codeNodeApi } from "./code-api";
import { codeFunctionDescription } from "./code-api-completions";
import { codeCompletionSource } from "./code-completions";

/** The Code tab's completions at the end of `doc`, through its completion source. */
async function complete(doc: string): Promise<CompletionResult | null> {
  const state = EditorState.create({ doc });
  return await codeCompletionSource(null)(new CompletionContext(state, state.doc.length, false));
}

function option(result: CompletionResult | null, label: string): Completion {
  const found = result?.options.find((entry) => entry.label === label);
  expect(found, label).toBeDefined();
  return found!;
}

describe("node API completions in a Code tab", () => {
  it("list the namespaces after Engine.", async () => {
    const result = await complete("  beginPlay() {\n    Engine.");
    expect(result?.from).toBe(27);
    const labels = result?.options.map((entry) => entry.label) ?? [];
    expect(labels).toEqual(expect.arrayContaining(["Actor", "Transform", "Math", "Physics", "Audio", "Timers"]));
    expect(labels).not.toContain("Flow");
    expect(option(result, "Timers")).toMatchObject({ type: "namespace", detail: expect.stringMatching(/^\d+ functions$/) });
  });

  it("list a namespace's functions with their signature and description", async () => {
    const result = await complete("Engine.Transform.setA");
    expect(result?.from).toBe("Engine.Transform.".length);
    expect(option(result, "setActorLocation")).toMatchObject({
      type: "function",
      // A required Location follows, so the Target is written: undefined for Self.
      detail: "(target: Actor | undefined, location: Vector3, teleport?: Bool) => void",
    });
    expect(option(result, "getActorLocation").detail).toBe("(target?: Actor) => Vector3");
    expect(typeof option(result, "getActorLocation").info).toBe("function");
    expect(option(await complete("Engine.Timers."), "delay").detail).toBe("(duration: Float) => Promise<void>");
    expect(await complete("Engine.Nowhere.")).toBeNull();
  });

  it("describe a node's function with its documentation page's summary, a hand-written one with its own", async () => {
    const fn = codeNodeApi().functions.find((entry) => entry.id === "transform.getLocation")!;
    expect(fn.description).toBe("");
    await expect(codeFunctionDescription(fn)).resolves.toBe("Returns an actor's location as a vector.");
    const handWritten = codeNodeApi().functions.find((entry) => entry.handWritten && entry.description)!;
    await expect(codeFunctionDescription(handWritten)).resolves.toBe(handWritten.description);
    await expect(codeFunctionDescription({ id: "no.such.node", description: "", title: "No Such Node" })).resolves.toBe("No Such Node");
  });

  it("list JavaScript's Math members and the engine's additions after Math.", async () => {
    const result = await complete("const x = Math.");
    const labels = result?.options.map((entry) => entry.label) ?? [];
    expect(labels).toEqual(expect.arrayContaining(["PI", "floor", "max", "lerp", "clamp", "normalizeVector3", "combineRotators"]));
    expect(option(result, "max").detail).toBe("JavaScript");
    expect(option(result, "lerp").detail).toBe("(a: Float, b: Float, alpha: Float) => Float");
    // One entry per name: JavaScript's own win.
    expect(labels.filter((label) => label === "max")).toHaveLength(1);
  });

  it("list loadAsset with its signature, and the asset types inside its type argument", async () => {
    expect(option(await complete("Engine.Assets.load"), "loadAsset").detail).toBe("(reference: String, type?: String) => T");
    const types = await complete("const rock = Engine.Assets.loadAsset<Te");
    expect(types?.from).toBe("const rock = Engine.Assets.loadAsset<".length);
    expect(types?.options.map((entry) => entry.label)).toEqual(expect.arrayContaining(["Class", "Texture", "Audio", "Material"]));
  });

  it("list Engine.Input's bindings and reads beside its node functions", async () => {
    const result = await complete("Engine.Input.");
    const labels = result?.options.map((entry) => entry.label) ?? [];
    expect(labels).toEqual(expect.arrayContaining([
      "bindAction", "bindAxis", "bindAnyKey", "bindGamepadConnected", "bindGamepadDisconnected", "bindTouch",
      "getActionValue", "getAxisValue", "isKeyDown", "getPressedKeys", "getCursorPosition",
    ]));
    expect(option(result, "bindAction").detail).toBe("(action: String | InputType, handlers: any) => () => void");
    expect(option(result, "isKeyDown").detail).toBe("(key: Key) => Bool");
  });

  it("leave other members to the rest of the source", async () => {
    expect((await complete("this.Engine."))?.options.some((entry) => entry.label === "Actor")).toBeFalsy();
    expect((await complete("this.ctx."))?.options.some((entry) => entry.label === "delay")).toBe(true);
  });

  it("write a call with the caret between its parentheses", async () => {
    const specs: unknown[] = [];
    const view = { dispatch: (spec: unknown) => specs.push(spec) } as unknown as EditorView;
    const lerp = option(await complete("Math.le"), "lerp");
    (lerp.apply as (view: EditorView, completion: Completion, from: number, to: number) => void)(view, lerp, 5, 7);
    const random = option(await complete("Math."), "random");
    (random.apply as (view: EditorView, completion: Completion, from: number, to: number) => void)(view, random, 5, 5);
    expect(specs).toEqual([
      { changes: { from: 5, to: 7, insert: "lerp()" }, selection: { anchor: 10 }, userEvent: "input.complete" },
      { changes: { from: 5, to: 5, insert: "random()" }, selection: { anchor: 13 }, userEvent: "input.complete" },
    ]);
  });
});
