import { describe, expect, it } from "vitest";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { codeSourceForParent } from "./code-source";
import { codeTemplateSource } from "./code-template";
import { loadCodeTools } from "./code-tools";

/** The diagnostics a Code asset of `parent` compiles with, as Play and the Code tab report them. */
async function problems(source: string, parent: string, ancestors: Array<{ name: string; parent: string; source: string }> = []) {
  const tools = await loadCodeTools();
  const docs = [{ name: "Made", parent, source }, ...ancestors];
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  const { bundles, diagnostics } = compileCodeDocumentsWith(tools, docs.map((doc) => ({
    path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent,
    content: { source: doc.source, tickEnabled: true, tickInterval: 0, defaults: {} },
  })), { parentOf: (id) => parents.get(id) ?? null, codeClassIds: new Set(parents.keys()) });
  return {
    compiled: bundles.some((bundle) => bundle.classId === "Made"),
    diagnostics: diagnostics.filter((entry) => entry.assetGuid === "assets/Made.code.hasset")
      .map((entry) => [entry.severity, entry.code, entry.bodyLine, entry.bodyColumn, entry.bodyLength, entry.message]),
  };
}

describe("Code members against the Parent", () => {
  it.each([
    ["a super call of a member no parent has", "Actor", `export default class Made extends Actor {
  beginPlay() {
    super.jump();
  }
}`, false, [["error", "code.super_member", 3, 11, 4, "Line 3: Actor has no Jump."]]],
    ["a member of another engine base", "Actor", `export default class Made extends Actor {
  activate() {
    this.log("never");
  }
}`, false, [["error", "code.foreign_member", 2, 3, 8, "Line 2: Actor has no On Activate; it will never run."]]],
    ["an override taking more parameters than the engine passes", "Actor", `export default class Made extends Actor {
  tick(deltaSeconds: number, scale: number) {
    this.log(deltaSeconds * scale);
  }
}`, true, [["warning", "code.override_params", 2, 3, 4, "Line 2: tick takes 2 parameters, but the engine passes 1 to Tick; the rest are undefined."]]],
    ["optional extra parameters, private members and ordinary methods", "CustomEasingCurve", `export default class Made extends CustomEasingCurve {
  evaluate(alpha: number, power = 2): number {
    return this._shape(alpha, power);
  }
  _activate() {}
  #abort() {}
  _shape(alpha: number, power: number): number {
    return super._shape?.(alpha) ?? alpha ** power;
  }
  open(): string {
    return "ordinary";
  }
}`, true, []],
  ] as const)("reports %s", async (_case, parent, source, compiled, expected) => {
    expect(await problems(source, parent)).toEqual({ compiled, diagnostics: expected });
  });

  it("lets super reach a Code parent's public methods and the base's own, and an inherited member keep its name", async () => {
    const door = { name: "Door", parent: "Actor", source: `export default class Door extends Actor {
  open(): number { return 1; }
  run() {}
}` };
    expect(await problems(`export default class Made extends Door {
  beginPlay() {
    super.beginPlay();
    super.log(super.open());
  }
  run() {
    super.run();
  }
}`, "Door", [door])).toEqual({ compiled: true, diagnostics: [] });
    // The Code parent's own `run` is still another base's member, where it is declared.
    expect((await problems(door.source, "Actor")).diagnostics.map((entry) => entry[1])).toEqual(["code.foreign_member"]);
  });
});

describe("reparenting a Code asset", () => {
  it("rewrites only extends, then reports what the new Parent never calls, and clears when changed back", async () => {
    const tools = await loadCodeTools();
    const actorSource = codeTemplateSource("Made", "Actor");
    const moved = codeSourceForParent(actorSource, tools.analyze(actorSource, "Actor"), "GameInstance");
    expect(moved).toBe(actorSource.replace("extends Actor {", "extends GameInstance {"));
    expect(await problems(moved, "GameInstance")).toEqual({ compiled: false, diagnostics: [
      ["error", "code.foreign_member", 2, 3, 9, "Line 2: Game Instance has no Begin Play; it will never run."],
      ["error", "code.foreign_member", 10, 3, 9, "Line 10: Game Instance has no Destroyed; it will never run."],
      ["error", "code.super_member", 3, 11, 9, "Line 3: Game Instance has no Begin Play."],
      ["error", "code.super_member", 11, 11, 9, "Line 11: Game Instance has no Destroyed."],
    ] });
    const back = codeSourceForParent(moved, tools.analyze(moved, "GameInstance"), "Actor");
    expect(back).toBe(actorSource);
    expect(await problems(back, "Actor")).toEqual({ compiled: true, diagnostics: [] });
  });
});
