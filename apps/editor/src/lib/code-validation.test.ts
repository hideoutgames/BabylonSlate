import { describe, expect, it } from "vitest";
import { compileCodeDocumentsWith } from "../services/code-compiler";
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
  override beginPlay() {
    super.jump();
  }
}`, false, [["error", "code.super_member", 3, 11, 4, "Line 3: Actor has no Jump."]]],
    ["a member of another engine base", "Actor", `export default class Made extends Actor {
  activate() {
    this.log("never");
  }
}`, false, [["error", "code.foreign_member", 2, 3, 8, "Line 2: Actor has no On Activate; it will never run."]]],
    ["an override taking more parameters than the engine passes", "Actor", `export default class Made extends Actor {
  override tick(deltaSeconds: number, scale: number) {
    this.log(deltaSeconds * scale);
  }
}`, true, [["warning", "code.override_params", 2, 12, 4, "Line 2: tick takes 2 parameters, but the engine passes 1 to Tick; the rest are undefined."]]],
    ["optional extra parameters, private members and ordinary methods", "CustomEasingCurve", `export default class Made extends CustomEasingCurve {
  override evaluate(alpha: number, power = 2): number {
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
  override run() {}
}` };
    expect(await problems(`export default class Made extends Door {
  override beginPlay() {
    super.beginPlay();
    super.log(super.open());
  }
  override run() {
    super.run();
  }
}`, "Door", [door])).toEqual({ compiled: true, diagnostics: [] });
    // The Code parent's own `run` is still another base's member, where it is declared.
    expect((await problems(door.source, "Actor")).diagnostics.map((entry) => entry[1])).toEqual(["code.foreign_member"]);
  });
});

describe("the override keyword against the Parent", () => {
  it.each([
    ["override on a member no parent has", "Actor", `export default class Made extends Actor {
  override fly() {}
}`, false, [["error", "code.override_missing", 2, 12, 3, "Line 2: Actor has no Fly."]]],
    ["override on another engine base's member, which never runs", "Actor", `export default class Made extends Actor {
  override activate() {}
}`, false, [["error", "code.foreign_member", 2, 12, 8, "Line 2: Actor has no On Activate; it will never run."]]],
    ["override on a static member, which no parent declares", "Actor", `export default class Made extends Actor {
  static override beginPlay() {}
}`, false, [["error", "code.override_missing", 2, 19, 9, "Line 2: Actor has no static Begin Play."]]],
    ["override on a field no parent has", "Actor", `export default class Made extends Actor {
  override speed = 2;
}`, false, [["error", "code.override_missing", 2, 12, 5, "Line 2: Actor has no Speed."]]],
    ["an override without the keyword", "Actor", `export default class Made extends Actor {
  beginPlay() {}
  async tick(deltaSeconds: number) {}
}`, true, [
      ["warning", "code.override_keyword", 2, 3, 9, "Line 2: beginPlay overrides Actor's beginPlay; mark it override."],
      ["warning", "code.override_keyword", 3, 9, 4, "Line 3: tick overrides Actor's tick; mark it override."],
    ]],
    ["override on the constructor", "Actor", `export default class Made extends Actor {
  override constructor() {
    super();
  }
}`, false, [["error", "code.override_constructor", 2, 12, 11, "Line 2: A constructor never overrides its parent's; remove override."]]],
    ["private members and ordinary methods with or without it", "Actor", `export default class Made extends Actor {
  _beginPlay() {}
  #tick() {}
  open() {}
  static make() {}
}`, true, []],
  ] as const)("reports %s", async (_case, parent, source, compiled, expected) => {
    expect(await problems(source, parent)).toEqual({ compiled, diagnostics: expected });
  });

  it("accepts override on physicsTick, which no template writes, and asks for it without", async () => {
    expect(await problems(`export default class Made extends Actor {
  override physicsTick(deltaSeconds: number) { void deltaSeconds; }
}`, "Actor")).toEqual({ compiled: true, diagnostics: [] });
    expect((await problems(`export default class Made extends Actor {
  physicsTick(deltaSeconds: number) { void deltaSeconds; }
}`, "Actor")).diagnostics.map((entry) => entry[5])).toEqual(["Line 2: physicsTick overrides Actor's physicsTick; mark it override."]);
    // A base without physics steps has none to override.
    expect((await problems(`export default class Made extends GameInstance {
  override physicsTick(deltaSeconds: number) { void deltaSeconds; }
}`, "GameInstance")).diagnostics.map((entry) => entry[1])).toEqual(["code.foreign_member"]);
  });

  it("treats the engine members a base gives this as members it overrides", async () => {
    // getActorLocation is Engine.Transform.getActorLocation on this actor: a method of that name replaces it for this class.
    expect((await problems(`export default class Made extends Actor {
  getActorLocation() { return { x: 0, y: 0, z: 0 }; }
  override setActorLocation(location: unknown) { void location; }
  override getComponentRelativeLocation() {}
}`, "Actor")).diagnostics).toEqual([
      ["warning", "code.override_keyword", 2, 3, 16, "Line 2: getActorLocation overrides Actor's getActorLocation; mark it override."],
      ["error", "code.override_missing", 4, 12, 28, "Line 4: Actor has no Get Component Relative Location."],
    ]);
    // A field of that name too, as TypeScript's noImplicitOverride reads it.
    expect((await problems(`export default class Made extends Actor {
  getActorLocation = 1;
  override setActorLocation = 2;
}`, "Actor")).diagnostics.map((entry) => [entry[1], entry[2]])).toEqual([["code.override_keyword", 2]]);
  });

  it("checks a Code parent's methods: an unmarked override warns, override of what it lacks is an error", async () => {
    const door = { name: "Door", parent: "Actor", source: `export default class Door extends Actor {
  open(): number { return 1; }
}` };
    expect((await problems(`export default class Made extends Door {
  open(): number { return 2; }
  override shut() {}
}`, "Door", [door])).diagnostics).toEqual([
      ["warning", "code.override_keyword", 2, 3, 4, "Line 2: open overrides Door's open; mark it override."],
      ["error", "code.override_missing", 3, 12, 4, "Line 3: Door has no Shut."],
    ]);
  });
});

describe("reparenting a Code asset", () => {
  it("is an edit of extends: reports what the new Parent never calls, and clears when changed back", async () => {
    const actorSource = codeTemplateSource("Made", "Actor");
    const moved = actorSource.replace("extends Actor {", "extends GameInstance {");
    expect(await problems(moved, "GameInstance")).toEqual({ compiled: false, diagnostics: [
      ["error", "code.foreign_member", 7, 12, 9, "Line 7: Game Instance has no Begin Play; it will never run."],
      ["error", "code.super_member", 8, 11, 9, "Line 8: Game Instance has no Begin Play."],
      ["error", "code.foreign_member", 15, 12, 9, "Line 15: Game Instance has no Destroyed; it will never run."],
      ["error", "code.super_member", 16, 11, 9, "Line 16: Game Instance has no Destroyed."],
    ] });
    const back = moved.replace("extends GameInstance {", "extends Actor {");
    expect(back).toBe(actorSource);
    expect(await problems(back, "Actor")).toEqual({ compiled: true, diagnostics: [] });
  });
});
