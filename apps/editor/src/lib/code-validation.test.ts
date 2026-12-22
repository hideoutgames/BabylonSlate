import { describe, expect, it } from "vitest";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { codeTemplateSource } from "./code-template";
import { loadCodeTools } from "./code-tools";
import { codeOverrideFix } from "./code-validation";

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
}`, false, [["error", "code.super_member", 3, 11, 4, "Line 3: Actor has no Jump. Call a member it has, or remove the super call."]]],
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
}`, false, [["error", "code.override_missing", 2, 12, 3, "Line 2: Actor has no Fly. Remove override, or rename the member."]]],
    ["override on another engine base's member, which never runs", "Actor", `export default class Made extends Actor {
  override activate() {}
}`, false, [["error", "code.foreign_member", 2, 12, 8, "Line 2: Actor has no On Activate; it will never run."]]],
    ["override on a static member, which no parent declares", "Actor", `export default class Made extends Actor {
  static override beginPlay() {}
}`, false, [["error", "code.override_missing", 2, 19, 9, "Line 2: Actor has no static Begin Play. Remove override, or rename the member."]]],
    ["override on a field no parent has", "Actor", `export default class Made extends Actor {
  override speed = 2;
}`, false, [["error", "code.override_missing", 2, 12, 5, "Line 2: Actor has no Speed. Remove override, or rename the member."]]],
    ["an override without the keyword", "Actor", `export default class Made extends Actor {
  beginPlay() {}
  async tick(deltaSeconds: number) {}
}`, false, [
      ["error", "code.override_keyword", 2, 3, 9, "Line 2: beginPlay overrides Actor's beginPlay; mark it override."],
      ["error", "code.override_keyword", 3, 9, 4, "Line 3: tick overrides Actor's tick; mark it override."],
    ]],
    ["a field named like a parent's member, which no field can replace, with or without override", "Actor", `export default class Made extends Actor {
  tick = 1;
  override beginPlay = 2;
}`, false, [
      ["error", "code.member_hidden", 2, 3, 4, "Line 2: tick hides Actor's tick; a field cannot replace it, so rename it."],
      ["error", "code.member_hidden", 3, 12, 9, "Line 3: beginPlay hides Actor's beginPlay; a field cannot replace it, so rename it."],
    ]],
    ["override on the constructor", "Actor", `export default class Made extends Actor {
  override constructor() {
    super();
  }
}`, false, [["error", "code.override_constructor", 2, 12, 11, "Line 2: A constructor never overrides its parent's; remove override."]]],
    ["a marked override below a divided non-null value", "Actor", `export default class Made extends Actor {
  hits?: number;
  half(): number { return this.hits! / 2; }
  override beginPlay() {}
}`, true, []],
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
}`, "Actor")).diagnostics.map((entry) => [entry[0], entry[5]])).toEqual([["error", "Line 2: physicsTick overrides Actor's physicsTick; mark it override."]]);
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
      ["error", "code.override_keyword", 2, 3, 16, "Line 2: getActorLocation overrides Actor's getActorLocation; mark it override."],
      ["error", "code.override_missing", 4, 12, 28, "Line 4: Actor has no Get Component Relative Location. Remove override, or rename the member."],
    ]);
    // A field of that name hides it, marked or not: a field cannot replace a parent's member.
    expect((await problems(`export default class Made extends Actor {
  getActorLocation = 1;
  override setActorLocation = 2;
}`, "Actor")).diagnostics.map((entry) => [entry[0], entry[1], entry[2]])).toEqual([["error", "code.member_hidden", 2], ["error", "code.member_hidden", 3]]);
  });

  it("checks a Code parent's methods: an unmarked override and override of what it lacks are errors", async () => {
    const door = { name: "Door", parent: "Actor", source: `export default class Door extends Actor {
  open(): number { return 1; }
}` };
    expect((await problems(`export default class Made extends Door {
  open(): number { return 2; }
  override shut() {}
}`, "Door", [door])).diagnostics).toEqual([
      ["error", "code.override_keyword", 2, 3, 4, "Line 2: open overrides Door's open; mark it override."],
      ["error", "code.override_missing", 3, 12, 4, "Line 3: Door has no Shut. Remove override, or rename the member."],
    ]);
  });
});

describe("a sealed Code parent method", () => {
  it("cannot be replaced by a Code child, with or without override, and super still reaches it", async () => {
    const door = { name: "Door", parent: "Actor", source: `export default class Door extends Actor {
  /** @sealed */
  open(): number { return 1; }
  shut(): number { return 2; }
}` };
    expect(await problems(`export default class Made extends Door {
  override open(): number { return 2; }
  override shut(): number { return super.open() + super.shut(); }
}`, "Door", [door])).toEqual({ compiled: false, diagnostics: [
      ["error", "code.override_sealed", 2, 12, 4, "Line 2: open is sealed in Door (@sealed), so it cannot be overridden. Rename this method, or remove @sealed there."],
    ] });
    expect((await problems(`export default class Made extends Door {
  open(): number { return 2; }
}`, "Door", [door])).diagnostics.map((entry) => entry[1])).toEqual(["code.override_sealed"]);
  });
});

describe("the Add override fix", () => {
  it("writes override before the member's other modifiers, after its access and static ones, so the class compiles", async () => {
    const source = `export default class Made extends Door {
  beginPlay() {}
  async tick(deltaSeconds: number) { void deltaSeconds; }
  protected async open() {}
}`;
    const door = { name: "Door", parent: "Actor", source: "export default class Door extends Actor {\n  async open() {}\n}" };
    const found = (await problems(source, "Door", [door])).diagnostics;
    expect(found.map((entry) => [entry[0], entry[1], entry[2]])).toEqual([
      ["error", "code.override_keyword", 2], ["error", "code.override_keyword", 3], ["error", "code.override_keyword", 4],
    ]);
    // Each fix from the problem's own line and column, applied in turn.
    let fixed = source;
    for (const entry of [...found].reverse()) fixed = codeOverrideFix(fixed, entry[2] as number, entry[3] as number) ?? fixed;
    expect(fixed).toBe(`export default class Made extends Door {
  override beginPlay() {}
  override async tick(deltaSeconds: number) { void deltaSeconds; }
  protected override async open() {}
}`);
    expect(await problems(fixed, "Door", [door])).toEqual({ compiled: true, diagnostics: [] });
    expect(codeOverrideFix("class A {\n  static debugCommand = {};\n}", 2, 10)).toBe("class A {\n  static override debugCommand = {};\n}");
    // Nothing to do where override is written, or where the position names no member.
    expect(codeOverrideFix("class A {\n  override run() {}\n}", 2, 12)).toBeNull();
    expect(codeOverrideFix("class A {}", 5, 1)).toBeNull();
  });
});

describe("reparenting a Code asset", () => {
  it("is an edit of extends: reports what the new Parent never calls, and clears when changed back", async () => {
    const actorSource = codeTemplateSource("Made", "Actor");
    const moved = actorSource.replace("extends Actor {", "extends GameInstance {");
    expect(await problems(moved, "GameInstance")).toEqual({ compiled: false, diagnostics: [
      ["error", "code.foreign_member", 7, 12, 9, "Line 7: Game Instance has no Begin Play; it will never run."],
      ["error", "code.super_member", 8, 11, 9, "Line 8: Game Instance has no Begin Play. Call a member it has, or remove the super call."],
      ["error", "code.foreign_member", 15, 12, 9, "Line 15: Game Instance has no Destroyed; it will never run."],
      ["error", "code.super_member", 16, 11, 9, "Line 16: Game Instance has no Destroyed. Call a member it has, or remove the super call."],
    ] });
    const back = moved.replace("extends GameInstance {", "extends Actor {");
    expect(back).toBe(actorSource);
    expect(await problems(back, "Actor")).toEqual({ compiled: true, diagnostics: [] });
  });
});
