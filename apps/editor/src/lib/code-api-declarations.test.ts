import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { ASSET_TYPES } from "@haptic/core";
import { codeNodeApi, codeNodeApiMath } from "./code-api";
import { engineApiDeclarations, engineMemberDeclarations } from "./code-api-declarations";
import { codeApiMembersOf } from "./code-api-members";
import { codeIdeEngineApi } from "./code-ide-engine-api";
import { loadDocumentationIndex } from "./documentation-index";
import { docsNodeKey } from "@haptic/build-config/docs-index-format";

/** Type-checks `source` against the declarations; the problems' messages. */
function check(source: string): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), "haptic-api-types-"));
  const members = new Map(["Actor", "ActorComponent", "SceneLayerActorSwitcher"].map((base) => [base, codeApiMembersOf(base).map((member) => ({
    name: member.name, kind: member.kind, async: member.async, readOnly: member.readOnly, fn: member.fn,
  }))]));
  writeFileSync(path.join(dir, "haptic.d.ts"), engineApiDeclarations(codeNodeApi(), codeNodeApiMath(), ASSET_TYPES) +
    engineMemberDeclarations(members, ASSET_TYPES) +
    // What the base class declarations will say, merging each base's engine members.
    "declare class Actor { readonly self: any; }\ninterface Actor extends ActorEngineMembers {}\n");
  writeFileSync(path.join(dir, "door.ts"), source);
  const program = ts.createProgram([path.join(dir, "haptic.d.ts"), path.join(dir, "door.ts")], {
    strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, lib: ["lib.es2022.d.ts"], types: [],
  });
  return ts.getPreEmitDiagnostics(program).map((entry) => ts.flattenDiagnosticMessageText(entry.messageText, "\n"));
}

describe("the node API's IDE types", () => {
  it("type loadAsset's result by its type argument, as the node functions taking that asset type accept it", () => {
    expect(check(`
const rock = Engine.Assets.loadAsset<Texture>("assets/Rock.texture.hasset#rock");
Engine.Material.setMaterialTextureParameter(null, "Albedo", rock);
const hero = Engine.Assets.loadAsset<Class>("assets/Hero.class.hasset#hero");
async function spawn() { const actor = await Engine.Actor.spawnActor(hero); return actor; }
const at: { x: number; y: number; z: number } = Engine.Transform.getActorLocation();
const half: number = Math.lerp(0, 10, 0.5) + Math.floor(2.5);
Engine.GlobalEvents.call<{ Points: number }>("assets/Scored.globalevent.hasset#scored", { Points: 3 });
const unbind: () => void = Engine.GlobalEvents.bind<{ Points: number }>("assets/Scored.globalevent.hasset#scored", (fields) => { const points: number = fields.Points; void points; });
void spawn; void at; void half; void unbind;
`)).toEqual([]);
  });

  it("type a Palette Color as its reference, which the Color Palettes functions read", () => {
    expect(check(`
const tint = Engine.ColorPalettes.makePaletteColor("Brand", "Primary");
const ids: { paletteId: string; swatchId: string } = tint;
const read = Engine.ColorPalettes.getPaletteColor(tint);
const color: { x: number; y: number; z: number; w: number } = read.color;
const valid: boolean = read.isValid;
void ids; void color; void valid;
`)).toEqual([]);
    expect(check(`Engine.ColorPalettes.getPaletteColor({ x: 1, y: 0, z: 0, w: 1 });`))
      .toEqual([expect.stringMatching(/'x' does not exist in type 'HapticPaletteColor'/)]);
  });

  it("type the engine members a class has on this", () => {
    expect(check(`
class Mover extends Actor {
  step(): number {
    this.setActorLocation({ x: 1, y: 2, z: 3 });
    const at: { x: number; y: number; z: number } = this.getActorLocation();
    this.addActorWorldOffset(at);
    return this.getDistanceTo(this.self);
  }
}
void Mover;
`)).toEqual([]);
    expect(check(`
class Wrong extends Actor { step() { this.setActorLocation("here"); this.getComponentRelativeLocation(); } }
void Wrong;
`)).toEqual([
      expect.stringMatching(/Argument of type 'string' is not assignable/),
      expect.stringMatching(/Property 'getComponentRelativeLocation' does not exist on type 'Wrong'/),
    ]);
  });

  it("let a call leave out only trailing parameters, and take undefined for a defaulted one a required one follows", () => {
    expect(check(`
Engine.Transform.setActorLocation(undefined, { x: 1, y: 2, z: 3 });
Engine.Material.setMaterialFloatParameter(null, undefined, 0.5);
Engine.Physics.addImpulse(undefined, { x: 0, y: 0, z: 1 });
Engine.Actor.destroyActor();
class Mover extends Actor { step() { this.setActorLocation({ x: 1, y: 2, z: 3 }); this.addImpulse({ x: 0, y: 0, z: 1 }); } }
void Mover;
`)).toEqual([]);
    // Leaving the Target out would pass the location as the Target.
    expect(check(`Engine.Transform.setActorLocation({ x: 1, y: 2, z: 3 });`)).toEqual([expect.stringMatching(/Expected 2 arguments, but got 1/)]);
    expect(check(`Engine.Material.setMaterialFloatParameter(null, 0.5);`)).toEqual([expect.stringMatching(/Expected 3 arguments, but got 2/)]);
  });

  it("type a Global Event's fields as the code declares them", () => {
    expect(check(`
Engine.GlobalEvents.call<{ Points: number }>("assets/Scored.globalevent.hasset#scored", { Points: "three" });
`)).toEqual([expect.stringMatching(/Type 'string' is not assignable to type 'number'/)]);
  });

  it("type Engine.Input's bindings and reads: each handler's input, the state an axis has, and the key names", () => {
    expect(check(`
const stop: () => void = Engine.Input.bindAction("assets/Jump.inputaction.hasset#jump", {
  started: (input) => { const pressed: boolean = input.value; void pressed; },
  released: async (input) => { const seconds: number = input.lastHeldSeconds + input.heldSeconds; void seconds; },
});
Engine.Input.bindAxis<HapticVector2>({ Name: "Move", Asset: "move" }, { held: (input) => { const x: number = input.value.x; void x; } });
Engine.Input.bindAnyKey((input) => { const key: HapticKey = input.key; void key; });
Engine.Input.bindGamepadConnected((pad) => { const index: number = pad.index; void index; });
Engine.Input.bindTouch({ moved: (touch) => { const dx: number = touch.delta.x + touch.touch.Finger; void dx; }, ended: (touch) => { const c: boolean = touch.cancelled; void c; } });
const jump = Engine.Input.getActionValue("assets/Jump.inputaction.hasset#jump");
const flags: boolean = jump.value && jump.started && jump.held && jump.released;
const steer: number = Engine.Input.getAxisValue<number>("assets/Steer.input.hasset#steer").value;
const down: boolean = Engine.Input.isKeyDown("Space") || Engine.Input.isKeyDown("Gamepad1Button0");
const keys: HapticKey[] = Engine.Input.getPressedKeys();
void stop; void flags; void steer; void down; void keys;
`)).toEqual([]);
    expect(check(`
Engine.Input.isKeyDown("space");
Engine.Input.bindAction("assets/Jump.inputaction.hasset#jump", { pressed: () => {} });
`)).toEqual([
      expect.stringMatching(/Argument of type '"space"' is not assignable to parameter of type 'HapticKey'/),
      expect.stringMatching(/'pressed' does not exist in type 'HapticInputPhaseHandlers<boolean>'/),
    ]);
  });

  it("refuse an asset of another type where a node function takes a Texture", () => {
    const problems = check(`
const click = Engine.Assets.loadAsset<Audio>("assets/Click.audio.hasset#click");
Engine.Material.setMaterialTextureParameter(null, "Albedo", click);
`);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/not assignable to parameter of type 'Texture'/);
  });

  it("type each arithmetic function by its arguments: numbers give a number, a vector (alone or with a number) its own type", () => {
    expect(check(`
const n: number = Engine.Math.add(1, 2) + Engine.Math.subtract(5, 1) * Engine.Math.multiply(2, 3) / Engine.Math.divide(8, 2);
const v3: { x: number; y: number; z: number } = Engine.Math.add({ x: 1, y: 2, z: 3 }, { x: 1, y: 1, z: 1 });
const scaled: { x: number; y: number; z: number } = Engine.Math.multiply({ x: 1, y: 2, z: 3 }, 2);
const halved: { x: number; y: number } = Engine.Math.divide(2, { x: 4, y: 8 });
const flipped: number = Engine.Math.negate(3);
const flippedVector: { x: number; y: number; z: number; w: number } = Engine.Math.negate({ x: 1, y: 2, z: 3, w: 4 });
const viaMath: number = Math.add(1, 2);
void n; void v3; void scaled; void halved; void flipped; void flippedVector; void viaMath;
`)).toEqual([]);
    // A Vector2 never comes back where a Vector3 is wanted, and mixing two vector sizes is no form at all.
    expect(check(`const wrong: { x: number; y: number; z: number } = Engine.Math.add({ x: 1, y: 2 }, { x: 1, y: 2 });`))
      .toEqual([expect.stringMatching(/Property 'z' is missing/)]);
    expect(check(`Engine.Math.add({ x: 1, y: 2 }, { x: 1, y: 2, z: 3 });`)).toHaveLength(1);
  });

  it.each(["add", "subtract", "multiply", "divide", "negate"])("declares Engine.Math.%s's forms as the runtime returns them", (name) => {
    const fn = codeNodeApi().functions.find((entry) => entry.namespace === "Math" && entry.name === name)!;
    const run = new Function(`return ${fn.source}`)() as (ctx: unknown, ...args: unknown[]) => unknown;
    const sample: Record<string, unknown> = { Float: 2, Vector2: { x: 1, y: 2 }, Vector3: { x: 1, y: 2, z: 3 }, Vector4: { x: 1, y: 2, z: 3, w: 4 } };
    const kind = (value: unknown) => typeof value === "number" ? "Float"
      : value && typeof value === "object" ? ("w" in value ? "Vector4" : "z" in value ? "Vector3" : "Vector2") : typeof value;
    expect(fn.overloads!.length).toBe(name === "negate" ? 4 : 10);
    for (const overload of fn.overloads!) {
      expect(kind(run(null, ...overload.params.map((type) => sample[type])))).toBe(overload.returns);
    }
  });

  it.each([
    ["Transform", "setActorLocation", "transform.setLocation"],
    ["Physics", "lineTrace", "physics.lineTrace"],
    ["Timers", "delay", "timers.delay"],
  ])("writes Engine.%s.%s's JSDoc from its node page: the summary, then each described pin", async (namespace, name, id) => {
    const declarations = (await codeIdeEngineApi()).declarations;
    const page = (await loadDocumentationIndex()).nodes[docsNodeKey("script", id)]!;
    const fn = codeNodeApi().functions.find((entry) => entry.namespace === namespace && entry.name === name)!;
    // The comment right above the function's declaration in its namespace, one line or several.
    const block = new RegExp(`readonly ${namespace}: \\{[\\s\\S]*?/\\*\\*((?:(?!\\*/)[\\s\\S])*)\\*/\\n\\s+${name}\\(`).exec(declarations);
    const lines = block![1]!.split("\n").map((line) => line.trim().replace(/^\* ?/, "")).filter(Boolean);
    expect(lines[0]).toBe(page.summary);
    expect(lines[0]).not.toBe(fn.title);
    // A pin row with a Description becomes the @param of the parameter it is.
    const described = Object.entries(page.pins).filter(([key]) => key.startsWith("in:"));
    expect(lines.slice(1).length).toBe(described.length);
    if (id === "physics.lineTrace") expect(lines).toContain(`@param channel ${page.pins["in:Channel"]}`);
  });
});
