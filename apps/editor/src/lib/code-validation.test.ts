import { describe, expect, it } from "vitest";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { savedCodeHeader } from "../testing/saved-code-header";
import { headerCodeMethods } from "./code-parent-members";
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

describe("async methods started without await or return", () => {
  const dropped = (line: number, column: number, length: number, call: string) => ["warning", "code.async_dropped", line, column, length,
    `Line ${line}: ${call}() is async and starts without await or return, so engine functions fail in it after its first wait. Await it in an async method, or return it.`];
  const made = (body: string, parent = "Actor", before = "") => `${before}export default class Made extends ${parent} {
${body}
  async later(seconds: number = 1) { await Engine.Timers.delay(seconds); }
  now() {}
}`;

  it.each([
    ["in a lifecycle method", made("  override beginPlay() { this.later(); }"), [dropped(2, 26, 10, "this.later")]],
    ["at its authored column, after a type", made("  override tick(delta: number) { const at: number = delta; if (at > 0) this.later(at); }"), [dropped(2, 72, 10, "this.later")]],
    ["in a handler's block", made("  opened = new EventDispatcher<[]>();\n  override beginPlay() { this.opened.bind(() => { this.later(); }); }"), [dropped(3, 51, 10, "this.later")]],
    ["in an arrow nested in an async method", made("  override async beginPlay() { [1].forEach((at) => { this.later(at); }); }"), [dropped(2, 54, 10, "this.later")]],
    ["behind a condition", made("  go(on: boolean) {\n    on && this.later();\n    on ? this.now() : this.later();\n  }"), [dropped(3, 11, 10, "this.later"), dropped(4, 23, 10, "this.later")]],
    ["of a private method and a function field", made("  _rest = async () => {};\n  async #wait() {}\n  go() {\n    this._rest();\n    this.#wait();\n  }"), [dropped(5, 5, 10, "this._rest"), dropped(6, 5, 10, "this.#wait")]],
    ["of functions of the source", made("  go() {\n    const rest = async () => {};\n    rest();\n    wait();\n  }", "Actor", "async function wait() {}\n"), [dropped(5, 5, 4, "rest"), dropped(6, 5, 4, "wait")]],
  ] as const)("warns %s, and the class still compiles", async (_case, source, expected) => {
    expect(await problems(source, "Actor")).toEqual({ compiled: true, diagnostics: expected });
  });

  it.each([
    ["awaited", "  override async beginPlay() { await this.later(); }"],
    ["returned", "  override tick() { return this.later(); }"],
    ["returned by an arrow function", "  opened = new EventDispatcher<[]>();\n  override beginPlay() { this.opened.bind(() => this.later()); }"],
    ["kept or passed on", "  go() { const first = this.later(); return Promise.all([first, this.later()]); }"],
    ["discarded with void", "  override beginPlay() { void this.later(); }"],
    ["started in an async method", "  override async beginPlay() { this.later(); await this.later(2); }"],
    ["not async", "  override beginPlay() { this.now(); this.log(\"hi\"); this.getActorLocation(); }"],
    ["an engine member that waits", "  override beginPlay() { this.tweenActorLocation({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 1); }"],
    ["another object's or a local of the same name", "  go(other: any, later: () => void) {\n    other.later();\n    later();\n    const made = { later() {}, run() { this.later(); } };\n    made.run();\n  }"],
  ] as const)("does not warn when the call is %s", async (_case, body) => {
    expect(await problems(made(body), "Actor")).toEqual({ compiled: true, diagnostics: [] });
  });

  const door = { name: "Door", parent: "Actor", source: `export default class Door extends Actor {
  override async beginPlay() { await this.open(); }
  async open() { await Engine.Timers.delay(1); }
  async shut() {}
}` };
  const child = `export default class Made extends Door {
  override beginPlay() {
    super.beginPlay();
    this.open();
    this.shut();
  }
  override shut() {}
}`;

  it("warns of a Code parent's async methods, and not of a synchronous override of one", async () => {
    expect(await problems(child, "Door", [door])).toEqual({ compiled: true, diagnostics: [dropped(3, 5, 15, "super.beginPlay"), dropped(4, 5, 9, "this.open")] });
  });

  it("knows a Code parent's async methods from its saved header, as an open Code tab does", async () => {
    const { meta } = await savedCodeHeader({ source: door.source }, "Actor", [], "Door");
    const asset = { path: "assets/Door.code.hasset", header: { type: "Code", name: "Door", parentClass: "Actor", payload: meta as unknown as Record<string, unknown> } };
    const { diagnostics } = compileCodeDocumentsWith(await loadCodeTools(), [{ path: "assets/Made.code.hasset", parentClassId: "Door", content: { source: child } }], {
      parentOf: (id) => id === "Made" ? "Door" : id === "Door" ? "Actor" : null,
      codeClassIds: new Set(["Made", "Door"]),
      headerMethods: (id) => id === "Door" ? headerCodeMethods(asset) : undefined,
    });
    expect(diagnostics.map((entry) => [entry.code, entry.bodyLine])).toEqual([["code.async_dropped", 4]]);
  });
});
