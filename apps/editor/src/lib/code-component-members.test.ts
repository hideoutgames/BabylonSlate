/**
 * An engine component's variables and functions on its reference in Code, by the names its graph nodes have, compiled
 * with the real Code compiler and run headlessly beside the graph API calls those nodes make.
 */
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { CompletionContext } from "@codemirror/autocomplete";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, ENGINE_COMPONENT_CLASS_IDS, UNITS_PER_METRE, type SerializedComponent, type SerializedGraph } from "@haptic/core";
import { ActorComponent, CODE_COMPONENT_CLASSES, CODE_ENGINE_CLASSES, ENGINE_CLASS_SCRIPT_APIS, EngineObject } from "@haptic/object-model";
import type { RawInputEvent } from "@haptic/input";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { camelCaseName } from "@haptic/scripting";
import { codeGraphCompileClasses, compileCodeDocumentsWith } from "../services/code-compiler";
import { classHeaderContextForSave } from "../services/class-header-latency";
import { headerMetaForSave } from "../services/project-document-meta";
import { compileGraphDocuments } from "../services/script-compiler";
import { codeApiMembers, codeObjectMembersOf } from "./code-api-members";
import { codeCompletionSource, scriptContextMemberNames } from "./code-completions";
import { codeIdeEngineApiNow } from "./code-ide-engine-api";
import { codeIdeTypesInput, hapticDts, ideTsconfig } from "./code-ide-types";
import { docsCodeBlock } from "../testing/code-docs-examples";
import { codeObjectManifest, codeObjectManifestText } from "./code-object-manifest";
import { loadCodeTools } from "./code-tools";

type CodeDoc = { name: string; parent: string; source: string };

async function compileCode(docs: readonly CodeDoc[], graphClasses: readonly string[] = []) {
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  return compileCodeDocumentsWith(await loadCodeTools(), docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent, content: { source: doc.source } })), {
    parentOf: (id) => parents.get(id) ?? (graphClasses.includes(id) ? "Actor" : null),
    codeClassIds: new Set(parents.keys()),
    parentCatalog: {
      codeClasses: new Map(docs.map((doc) => [doc.name, [{ classId: doc.name, path: `assets/${doc.name}.code.hasset` }]])),
      graphClasses: new Set(graphClasses),
    },
  });
}

/** An Actor (or `parent`) class whose Begin Play is `body`, compiled; its problems as [severity, code, line, message]. */
async function compileBody(body: string, parent = "Actor", members = "") {
  const { bundles, diagnostics } = await compileCode([{ name: "User", parent, source: `export default class User extends ${parent} {
  ${members}
  override async beginPlay() {
${body}
  }
}` }]);
  return { bundles, problems: diagnostics.map((entry) => [entry.severity, entry.code, entry.bodyLine, entry.message]) };
}

/** Plays a scene (or a Scene Layer) holding one actor `user` with `components`. */
async function play(bundles: readonly ScriptBundleEntry[], components: readonly SerializedComponent[], where: "scene" | "layer" = "scene", classId = "User") {
  const commands: CommandMessage[] = [];
  const actors = [createActor("user", "User", { classId, components: [...components] })];
  const scene = createDefaultScene();
  if (where === "layer") scene.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command), playSceneGuid: "scene",
    playScene: where === "scene" ? { ...scene, actors } : scene,
    ...(where === "layer" ? { sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors } } } : {}),
  });
  await runtime.loadScripts(bundles.map((script) => ({ ...script, assetGuid: script.assetGuid.replace(/\W/g, "-") })));
  await runtime.realizePlayWorld();
  runtime.start();
  return {
    runtime,
    logs: () => commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []),
    reports: () => commands.flatMap((command) => command.type === "diagnostic" ? [[command.severity, command.code, command.bodyLine, command.message]] : []),
    logged: () => commands.filter((command) => command.type === "log" && command.category === "Script").length,
  };
}

async function ticks(runtime: RuntimeDriver, count: number) {
  for (let index = 0; index < count; index++) {
    runtime.tick();
    for (let turn = 0; turn < 12; turn++) await Promise.resolve();
  }
}

const component = (id: string, classId: string, properties: Record<string, unknown> = {}): SerializedComponent => ({ id, classId, properties });

describe("engine classes in Code", () => {
  it("are named by their class id, a leading 2D before Component", () => {
    const names = new Map([...CODE_COMPONENT_CLASSES].map(([name, classId]) => [classId, name]));
    expect(names.get("MovementComponent")).toBe("MovementComponent");
    expect(names.get("Light2DComponent")).toBe("Light2DComponent");
    expect(names.get("2DTextComponent")).toBe("Text2DComponent");
    expect(names.get("2DRichTextComponent")).toBe("RichText2DComponent");
    // Every engine component has a name of its own that JavaScript can write.
    expect([...names.keys()].sort()).toEqual(["ActorComponent", ...ENGINE_COMPONENT_CLASS_IDS].sort());
    expect(new Set(names.values()).size).toBe(names.size);
    for (const name of names.values()) expect(name).toMatch(/^[A-Za-z]\w*$/);
  });

  it("are values every function that takes a class accepts, and its result has the component's members", async () => {
    const { bundles, problems } = await compileBody(`    const found = Engine.Component.getComponent(this.self, MovementComponent);
    found.maxSpeed = 1;
    const own = this.getComponent(MovementComponent);
    this.log(own === found, own.maxSpeed, Engine.Component.hasComponent(this.self, Text2DComponent));
    this.log(Engine.Component.getFirstComponentOfType(MovementComponent) === found, Engine.Component.getAllComponentsOfType(MovementComponent)[0].maxSpeed);
    this.log(Engine.Casting.castToObject(found, MovementComponent) === found, Engine.Casting.castToObject(found, AudioComponent));
    const added = Engine.Component.addComponent(this.self, AudioComponent);
    added.volume = 0.5;
    this.log(added.volume);`);
    expect(problems).toEqual([]);
    const { runtime, logs, reports } = await play(bundles, [component("move", "MovementComponent")]);
    try {
      await ticks(runtime, 2);
      expect(reports()).toEqual([]);
      expect(logs()).toEqual(["true 1 false", "true 1", "true null", "0.5"]);
    } finally {
      runtime.stop();
    }
  });

  it("are values for actors too, the class's own Parent and own class included, and a default actor's reference has its component's members", async () => {
    const { bundles, problems } = await compileBody(`    const lamp: any = await Engine.Actor.spawnActor(LightActor);
    const found = Engine.Casting.castToObject(lamp, LightActor);
    this.log(found === lamp, Engine.Casting.castToObject(lamp, Text3DActor), Engine.Casting.castToObject(lamp, Actor) === lamp, this.castMade());`, "Actor", `made: Class | null = null;
  castMade() { return Engine.Casting.castToObject(this.self, User) === this.self; }`);
    expect(problems).toEqual([]);
    const label = await compileBody(`    const title = Engine.Actor.getActorOfClass(Text2DActor);
    title.text = "Hi";
    this.log(title.text, title.isActorHiddenInGame(), Engine.Component.getComponent(title, Text2DComponent).text);`);
    expect(label.problems).toEqual([]);
    const world = await play(bundles, []);
    const scene = createDefaultScene();
    scene.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
    const logs: string[] = [];
    const layered = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playSceneGuid: "scene", playScene: { ...scene, actors: [createActor("user", "User", { classId: "User" })] },
      onCommand: (command) => { if (command.type === "log") logs.push(command.message); },
      sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors: [createActor("title", "Title", { classId: "2DTextActor", components: [component("text", "2DTextComponent")] })] } },
    });
    try {
      await ticks(world.runtime, 4);
      expect(world.reports()).toEqual([]);
      expect(world.logs()).toEqual(["true null true true"]);
      await layered.loadScripts(label.bundles.map((script) => ({ ...script, assetGuid: "user" })));
      await layered.realizePlayWorld();
      layered.start();
      await ticks(layered, 2);
      expect(logs).toEqual(["Hi false Hi"]);
    } finally {
      world.runtime.stop();
      layered.stop();
    }
  });

  it("are a field's starting value, on an object of a graph child Class too", async () => {
    const { bundles, problems } = await compileBody("    this.log(this.wanted === MovementComponent, this.none, this.getComponent(this.wanted).maxSpeed);", "Actor",
      "wanted: Class<ActorComponent> | null = MovementComponent;\n  none: Class<Actor> | null = null;");
    expect(problems).toEqual([]);
    const child: SerializedGraph = { nodes: [], edges: [], components: [component("movement", "MovementComponent", { maxSpeed: 123 })] };
    const graphs = compileGraphDocuments([{ path: "assets/Child.class.hasset", content: child, parentClassId: "User" }], { codeClasses: codeGraphCompileClasses(bundles) });
    const { runtime, logs, reports } = await play([...bundles, ...graphs], child.components!, "scene", "Child");
    await ticks(runtime, 2);
    expect(logs()).toEqual(["true null 123"]);
    expect(reports()).toEqual([]);
    runtime.stop();
  });

  it("name an engine class: no project class takes one, and none can be extended", async () => {
    const taken = await compileCode([{ name: "Slider", parent: "Actor", source: "export default class Slider2DComponent extends Actor {\n}" }]);
    expect(taken.diagnostics.map((entry) => entry.message)).toEqual(["Line 1: Slider2DComponent is an engine class; give the class another name."]);
    const extended = await compileCode([{ name: "Fast", parent: "Actor", source: "export default class Fast extends Slider2DComponent {\n}" }]);
    expect(extended.diagnostics.map((entry) => entry.message)).toEqual([
      "Line 1: A Code class cannot extend Slider2DComponent; choose an engine base a Class can extend, or another Code asset.",
    ]);
  });

  it("passed as text are an error that names the value to write; ctx, which takes text, is left alone", async () => {
    const { problems, bundles } = await compileBody(`    Engine.Component.getComponent(this.self, "2DSliderComponent");
    this.hasComponent("User");
    this.ctx.getComponent(this.self, "MovementComponent");
    Engine.Actor.getActorOfClass("2DTextActor");
    Engine.Actor.getActorOfClass("Front-Door");`);
    expect(problems).toEqual([
      ["error", "code.class_text", 4, "Line 4: getComponent takes a class, not its name as text: write Slider2DComponent without quotes."],
      ["error", "code.class_text", 5, "Line 5: hasComponent takes a class, not its name as text: write User without quotes."],
      ["error", "code.class_text", 7, "Line 7: getActorOfClass takes a class, not its name as text: write Text2DActor without quotes."],
    ]);
    expect(bundles).toEqual([]);
  });
});

describe("a component reference's members", () => {
  it("are every variable and function of its graph nodes, with no name taken twice", () => {
    expect([...codeApiMembers().collisions]).toEqual([]);
    for (const classId of ENGINE_COMPONENT_CLASS_IDS) {
      const api = ENGINE_CLASS_SCRIPT_APIS.find((entry) => entry.classId === classId);
      const members = new Map(codeObjectMembersOf(classId).map((member) => [member.name, member]));
      for (const variable of api?.variables ?? []) {
        expect(members.get(camelCaseName(variable.name)), `${classId}.${variable.name}`).toMatchObject({ kind: "property", title: variable.name, ...(variable.getOnly ? { readOnly: true } : {}) });
        expect(members.get(camelCaseName(variable.name))!.set === undefined).toBe(variable.getOnly === true);
      }
      for (const fn of api?.functions ?? []) {
        expect(members.get(camelCaseName(fn.name)), `${classId}.${fn.name}`).toMatchObject({ kind: "method", title: fn.name });
      }
      // Every component's own too.
      expect(members.has("setVisibility")).toBe(true);
    }
    expect(codeObjectMembersOf("LightComponent").map((member) => member.name)).toContain("setLightIntensity");
  });

  // The docs' Component Members page is made from it; rerun with HAPTIC_UPDATE_NODE_API_MANIFEST=1 after changing it.
  it("are those the committed manifest lists", () => {
    const text = codeObjectManifestText(codeObjectManifest()), file = path.join(import.meta.dirname, "code-object-manifest.json");
    if (process.env.HAPTIC_UPDATE_NODE_API_MANIFEST === "1") writeFileSync(file, text);
    expect(readFileSync(file, "utf8")).toBe(text);
    const slider = (JSON.parse(text) as ReturnType<typeof codeObjectManifest>).find((entry) => entry.name === "Slider2DComponent")!;
    expect(slider.members).toEqual(expect.arrayContaining([
      { title: "Value", name: "value", type: "Float" }, { title: "Focused", name: "focused", type: "Bool", readOnly: true },
      { title: "Set Value", name: "setValue", type: "Bool", params: [{ name: "value", type: "Float" }] },
    ]));
  });

  it("move a character as the graph nodes do: a jump, input and a limit, read-only state and one output", async () => {
    const code = await compileBody(`    const movement = Engine.Component.getComponent(this.self, MovementComponent);
    movement.jumpSpeed = 700;
    this.log(movement.jumpSpeed, movement.isGrounded, JSON.stringify(movement.convertInput({ x: 0, y: 1 }, 90)));
    movement.jump();
    movement.setMovementInput({ x: 1, y: 0, z: 0 });
    try { movement.velocity = { x: 0, y: 9, z: 0 }; } catch (error) { this.log(String(error)); }`);
    expect(code.problems).toEqual([["warning", "code.component_read_only", 9, "Line 9: velocity is read-only on Movement; assigning it stops the method with an error."]]);
    // What the Set, Get and Call nodes generate, on another actor of the same scene.
    const graph = await compileBody(`    const movement = this.ctx.getComponent(this.self, "MovementComponent");
    this.ctx.$setVariableOn(movement, "jumpSpeed", 700);
    const { direction } = this.ctx.callComponentFunction(movement, "convertMovementInput", { input: { x: 0, y: 1 }, yaw: 90 });
    this.log(this.ctx.$getVariableFrom(movement, "jumpSpeed"), this.ctx.$getVariableFrom(movement, "isGrounded") ?? false, JSON.stringify(direction));
    this.ctx.callComponentFunction(movement, "jumpMovement");
    this.ctx.callComponentFunction(movement, "setMovementInput", { direction: { x: 1, y: 0, z: 0 } });
    this.log("TypeError: velocity is read-only.");`);
    const run = async (bundles: readonly ScriptBundleEntry[]) => {
      const { runtime, logs, reports } = await play(bundles, [component("move", "MovementComponent", { gravityScale: 0 })]);
      try {
        await ticks(runtime, 8);
        expect(reports()).toEqual([]);
        const actor = runtime.getWorld().findActor("user")!;
        return { logs: logs(), at: actor.transform.position.x, speed: actor.components[0]!.getVariable("speed") };
      } finally {
        runtime.stop();
      }
    };
    const members = await run(code.bundles);
    expect(members).toEqual(await run(graph.bundles));
    expect(members.logs[0]).toMatch(/^700 false \{"x":1/);
    // The input moved it, so equal is not two actors standing still.
    expect(members.at).toBeGreaterThan(0);
  });

  it("set a 2D Slider's value within its range and a 2D Text's text, by assignment and by function, as fields of the class", async () => {
    const { bundles, problems } = await compileBody(`    this.slider = this.getComponent(Slider2DComponent);
    this.label = this.getComponent(Text2DComponent);
    this.log(this.slider.setValue(250), this.slider.value);
    this.slider.value = 40;
    this.label.text = "Score 1";
    this.log(this.slider.value, this.label.text);
    this.label.setText("Score 2");
    this.label.color = { x: 1, y: 0, z: 0, w: 1 };
    // It keeps the color as an array.
    this.log(this.label.text, JSON.stringify(this.label.color), Array.isArray(this.ctx.$getVariableFrom(this.label, "color")));`, "SceneLayerActor", `slider: Slider2DComponent | null = null;
  label: Text2DComponent | null = null;`);
    expect(problems).toEqual([]);
    // The fields are references of those classes to graphs and the Inspector.
    expect(bundles[0]!.variables).toEqual([
      expect.objectContaining({ name: "Slider", type: "object", typeClassId: "2DSliderComponent" }),
      expect.objectContaining({ name: "Label", type: "object", typeClassId: "2DTextComponent" }),
    ]);
    const { runtime, logs, reports } = await play(bundles, [component("slider", "2DSliderComponent", { min: 0, max: 100 }), component("label", "2DTextComponent")], "layer");
    try {
      await ticks(runtime, 2);
      expect(reports()).toEqual([]);
      expect(logs()).toEqual(["true 100", "40 Score 1", 'Score 2 {"x":1,"y":0,"z":0,"w":1} true']);
    } finally {
      runtime.stop();
    }
  });

  it.each([
    ["Slider2DComponent", "setValue(7)", "value", "7", { min: 0, max: 10 }],
    ["NumericInput2DComponent", "setValue(7)", "value", "7", { min: 0, max: 10 }],
    ["ProgressBar2DComponent", "setValue(7)", "value", "7", { min: 0, max: 10 }],
    ["Dropdown2DComponent", "setSelectedIndex(1)", "selectedIndex", "1", { options: ["Low", "High"] }],
    ["Toggle2DComponent", "setChecked(true)", "checked", "true", {}],
    ["Checkbox2DComponent", "setChecked(true)", "checked", "true", {}],
    ["TextInput2DComponent", 'setText("Ann")', "text", "Ann", {}],
    ["Text2DComponent", 'setText("Ann")', "text", "Ann", {}],
    ["RichText2DComponent", 'setText("Ann")', "text", "Ann", {}],
    ["Button2DComponent", "setFocus()", "focused", "true", {}],
  ])("have the control functions a menu uses: %s.%s, then %s", async (name, call, variable, value, properties) => {
    const { bundles, problems } = await compileBody(`    const control = this.getComponent(${name});
    control.${call};
    this.log(control.${variable});`, "SceneLayerActor");
    expect(problems).toEqual([]);
    const { runtime, logs, reports } = await play(bundles, [component("control", CODE_ENGINE_CLASSES.get(name)!, properties)], "layer");
    try {
      await ticks(runtime, 2);
      expect(reports()).toEqual([]);
      expect(logs()).toEqual([value]);
    } finally {
      runtime.stop();
    }
  });

  it("read their class defaults on a component the code adds, before anything sets them", async () => {
    const { bundles, problems } = await compileBody(`    const body = this.addComponent(RigidBodyComponent), light = this.addComponent(LightComponent);
    this.log(body.mass * 2, body.gravityScale, body.lockRotationX, light.range, light.color.x + light.color.w, light.castShadows);
    body.mass += 4;
    this.log(body.mass, this.addComponent(RigidBodyComponent).mass);
    this.log(this.addComponent(MovementComponent).velocity.x, this.addComponent(MeshComponent).meshKind);`);
    expect(problems).toEqual([]);
    const { runtime, logs, reports } = await play(bundles, []);
    try {
      await ticks(runtime, 2);
      expect(reports()).toEqual([]);
      expect(logs()).toEqual(["2 1 false 1000 2 false", "5 1", "0 box"]);
    } finally {
      runtime.stop();
    }
  });

  it("give several outputs as an object, and a Promise for one that waits", async () => {
    const { bundles, problems } = await compileBody(`    const sparks = this.getComponent(ParticleComponent);
    this.log(JSON.stringify(sparks.getFloatParameter("None")), sparks.isPlaying());
    const mesh = this.getComponent(MeshComponent);
    const moved = mesh.tweenComponentLocation({ x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 0 }, 0.03);
    this.log(typeof moved.then);
    await moved;
    this.log(mesh.getComponentRelativeLocation().x);`);
    expect(problems).toEqual([]);
    const { runtime, logs, reports } = await play(bundles, [component("sparks", "ParticleComponent"), component("mesh", "MeshComponent")]);
    try {
      await ticks(runtime, 8);
      expect(reports()).toEqual([]);
      expect(logs()).toEqual(['{"value":0,"found":false} false', "function", "5"]);
    } finally {
      runtime.stop();
    }
  });

  it("answer to names other engine objects keep for themselves: a Light's Kind, a Water Lake's Length, a Mesh's Material Object", async () => {
    const { bundles, problems } = await compileBody(`    const light = this.getComponent(LightComponent), lake = this.getComponent(WaterLakeComponent), mesh = this.getComponent(MeshComponent);
    light.kind = "spot";
    lake.length = 12;
    this.log(light.kind, lake.length, this.ctx.$getVariableFrom(light, "lightKind"), [1, 2].length, mesh.materialObject === this.ctx.$getVariableFrom(mesh, "materialObject"));`);
    expect(problems).toEqual([]);
    const { runtime, logs, reports } = await play(bundles, [component("light", "LightComponent"), component("lake", "WaterLakeComponent"), component("mesh", "MeshComponent", { materialGuid: "gold" })]);
    try {
      await ticks(runtime, 2);
      expect(reports()).toEqual([]);
      expect(logs()).toEqual(["spot 12 spot 2 true"]);
      // On components alone: no other object answers to them.
      expect(Object.getOwnPropertyDescriptor(ActorComponent.prototype, "kind")).toBeDefined();
      expect(Object.getOwnPropertyDescriptor(EngineObject.prototype, "kind")).toBeUndefined();
    } finally {
      runtime.stop();
    }
    expect(Object.getOwnPropertyDescriptor(ActorComponent.prototype, "kind")).toBeUndefined();
  });

  it("are in a class's compiled code only when it names them, once for all the components that share one", async () => {
    const plain = await compileBody("    this.log(1);");
    expect(plain.bundles[0]!.source).not.toContain("__hapticCodeMembers");
    expect(plain.bundles[0]!.code!.assigned).toBeUndefined();
    const { bundles } = await compileBody("    this.getComponent(AudioComponent).enabled = false;");
    const source = bundles[0]!.source;
    expect(source.match(/ctx\.\$setVariableOn\(\w+, "enabled"/g)).toHaveLength(1);
    expect(source).toContain('"MovementComponent"');
    expect(source).not.toContain("jumpMovement");
  });
});

describe("the other engine objects a graph has members of", () => {
  it("a Scene Layer and its Layer Camera, the Scene Camera Manager and a Scene have them on a reference", async () => {
    const { bundles, problems } = await compileBody(`    const layer: SceneLayer = Engine.SceneLayer.getOwningSceneLayer(this.self), camera: LayerCamera = layer.layerCamera;
    camera.cameraZoom = 2;
    camera.cameraLocation = { x: 3, y: 4 };
    camera.addCameraOffset({ x: 1, y: 1 });
    this.log(camera === this.layerCamera, camera.cameraZoom, JSON.stringify(camera.cameraLocation));
    const manager: SceneCameraManager = Engine.Camera.getSceneCameraManager();
    this.log(manager.cameraActor);
    try { manager.cameraActor = null; } catch (error) { this.log(String(error)); }
    const scene: Scene = Engine.GameInstance.getSceneReference();
    scene.gravity = { x: 0, y: -5, z: 0 };
    this.log(typeof scene.sceneName, JSON.stringify(scene.gravity));`, "SceneLayerActor");
    expect(problems).toEqual([]);
    const { runtime, logs, reports } = await play(bundles, [], "layer");
    try {
      await ticks(runtime, 2);
      expect(reports()).toEqual([]);
      expect(logs()).toEqual(['true 2 {"x":4,"y":5}', "Actor(actor-camera)", "TypeError: cameraActor is read-only.", 'string {"x":0,"y":-5,"z":0}']);
    } finally {
      runtime.stop();
    }
  });
});

describe("the Game Instance's functions about its Scene", () => {
  it("answer through ctx.callComponentFunction, as the graph's Call nodes run them, and on the reference", async () => {
    const { bundles, problems } = await compileBody(`    const game = Engine.GameInstance.getGameInstance();
    const call = (name) => this.ctx.callComponentFunction(game, name);
    this.log(call("getSceneLoadingProgress").progress, call("getSceneReference").scene === Engine.GameInstance.getSceneReference(), call("getSceneReference").scene !== null);
    this.log(game.getSceneLoadingProgress(), game.getSceneReference() === call("getSceneReference").scene);
    this.log(call("getScene" + "Name").success);`);
    expect(problems).toEqual([]);
    const { runtime, logs, reports } = await play(bundles, []);
    try {
      await ticks(runtime, 2);
      expect(logs()).toEqual(["1 true true", "1 true", "false"]);
      expect(reports()).toEqual([["error", "runtime.unknownComponentFunction", 5, 'Game Instance has no function "getSceneName", so nothing was called.']]);
    } finally {
      runtime.stop();
    }
  });
});

describe("a Rich Text 2D letter", () => {
  it("has its variables on the reference a Letter Effect gets, as the graph's Get and Set nodes give them", async () => {
    const { bundles, diagnostics } = await compileCode([{ name: "Tilt", parent: "RichText2DLetterEffect", source: `export default class Tilt extends RichText2DLetterEffect {
  override updateLetters(letters: RichText2DLetter[], deltaSeconds: number, strength: number) {
    for (const letter of letters) {
      letter.offset = { x: letter.index, y: letter.character === "B" ? 5 : 0 };
      letter.rotation = strength;
      letter.opacity = 0.5;
    }
  }
}` }]);
    expect(diagnostics).toEqual([]);
    const commands: CommandMessage[] = [];
    const scene = createDefaultScene();
    scene.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command), playSceneGuid: "scene", playScene: scene,
      sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors: [createActor("label", "Label", { classId: "SceneLayerActor", components: [component("rich", "2DRichTextComponent", { text: "A[fx=Tilt strength=3]BC[/fx]" })] })] } } });
    try {
      await runtime.loadScripts(bundles.map((script) => ({ ...script, assetGuid: "tilt" })));
      await runtime.realizePlayWorld();
      runtime.start();
      await ticks(runtime, 2);
      const poses = commands.filter((command) => command.type === "setText2DLetterPoses").at(-1)?.poses ?? [];
      // Per letter: offset, scale, rotation, opacity, tint. A is outside the effect.
      expect(Array.from(poses)).toEqual([
        0, 0, 1, 1, 0, 1, 1, 1, 1,
        1, 5, 1, 1, 3, 0.5, 1, 1, 1,
        2, 0, 1, 1, 3, 0.5, 1, 1, 1,
      ]);
    } finally {
      runtime.stop();
    }
  });
});

describe("a name a component does not have", () => {
  it("is a warning in the Code tab wherever the source tells the component's class", async () => {
    const { problems } = await compileBody(`    const movement = Engine.Component.getComponent(this.self, MovementComponent);
    movement.maxSped = 600;
    movement?.jmp();
    this.slider.val++;
    for (const text of Engine.Component.getAllComponentsOfType(Text2DComponent)) text.txt = "a";
    movement.jump = null;
    if (typeof movement.fly === "function") this.log(movement.owner);
    let changed = this.getComponent(AudioComponent);
    changed = other;
    changed.whatever = 1;
    ((movement) => { movement.anything = 1; })({});
    (c: ActorComponent) => { c.text = ""; };`, "Actor", "slider: Slider2DComponent | null = null;");
    expect(problems).toEqual([
      ["warning", "code.component_member", 5, "Line 5: Movement has no maxSped, so this sets nothing. Use a member it has, or check its spelling."],
      ["warning", "code.component_member", 6, "Line 6: Movement has no jmp. Use a member it has, or check its spelling."],
      ["warning", "code.component_member", 7, "Line 7: 2D Slider has no val, so this sets nothing. Use a member it has, or check its spelling."],
      ["warning", "code.component_member", 8, "Line 8: 2D Text has no txt, so this sets nothing. Use a member it has, or check its spelling."],
      ["warning", "code.component_read_only", 9, "Line 9: jump is a function of Movement; it cannot be assigned."],
    ]);
  });

  it("is reported once when the game runs where the source could not tell, at the asset's line, and sets nothing", async () => {
    const { bundles, problems } = await compileBody(`    const parts: any[] = [this.getComponent(MovementComponent)];
    for (let turn = 0; turn < 3; turn++) parts[0].maxSped = 600;
    this.log(parts[0].maxSped, Object.keys(parts[0]).includes("maxSped"));
    for (let turn = 0; turn < 3; turn++) this.ctx.callComponentFunction(parts[0], "jump" + "");
    this.log("on");`);
    expect(problems).toEqual([]);
    const { runtime, logs, reports, logged } = await play(bundles, [component("move", "MovementComponent")]);
    try {
      await ticks(runtime, 2);
      // Each repeat still counts in the Session Report; the Output Log says it once.
      const unique = [...new Set(reports().map((row) => JSON.stringify(row)))].map((row) => JSON.parse(row) as unknown[]);
      expect(unique).toEqual([
        ["warning", "runtime.lostWrite", 5, "Movement has no maxSped, so nothing was set."],
        ["error", "runtime.unknownComponentFunction", 7, 'Movement has no function "jump", so nothing was called.'],
      ]);
      expect(logged()).toBe(2);
      expect(logs()).toEqual(["undefined false", "on"]);
    } finally {
      runtime.stop();
    }
  });

  it("on an actor is the same: a warning where the source names a default actor, else one report when it runs", async () => {
    const { bundles, problems } = await compileBody(`    const light = await Engine.Actor.spawnActor(LightActor);
    light.intensitty = 5;
    light.intensity = 6;
    const label: Text2DActor | null = null;
    if (label) label.txt = "a";
    const others: any[] = [light, this.self, Engine.GameInstance.getGameInstance()];
    for (const other of others) for (let turn = 0; turn < 3; turn++) other.helth = turn;
    this.log(light.intensity, light.nothing, others.some((other) => "helth" in other && other.helth !== undefined), Object.keys(light).includes("helth"));`);
    expect(problems).toEqual([
      ["warning", "code.component_member", 5, "Line 5: Light Actor has no intensitty. Check its spelling, or cast the object to the Class that has it."],
      ["warning", "code.component_member", 8, "Line 8: 2D Text Actor has no txt. Check its spelling, or cast the object to the Class that has it."],
    ]);
    const { runtime, logs, reports } = await play(bundles, []);
    try {
      await ticks(runtime, 3);
      expect(logs()).toEqual(["6 undefined false false"]);
      const unique = [...new Set(reports().map((row) => JSON.stringify(row)))].map((row) => JSON.parse(row) as unknown[]);
      expect(unique).toEqual([
        ["warning", "runtime.lostWrite", 5, "Light Actor has no intensitty, so nothing was set."],
        ["warning", "runtime.lostWrite", 10, "Light Actor has no helth, so nothing was set."],
        ["warning", "runtime.lostWrite", 10, "User has no helth, so nothing was set."],
        ["warning", "runtime.lostWrite", 10, "Game Instance has no helth, so nothing was set."],
      ]);
    } finally {
      runtime.stop();
    }
  });

  it("in ctx.callComponentFunction is a warning when it is written there", async () => {
    const { problems } = await compileBody(`    const movement = this.getComponent(MovementComponent);
    this.ctx.callComponentFunction(movement, "jumpMovement");
    this.ctx.callComponentFunction(movement, "playAudio");
    this.ctx.callComponentFunction(this.owner, "jump");`);
    expect(problems).toEqual([
      ["warning", "code.component_function", 6, 'Line 6: Movement has no function "playAudio". Call its functions on the component itself.'],
      ["warning", "code.component_function", 7, 'Line 7: No component has a function "jump". Call its functions on the component itself.'],
    ]);
  });

  it("does not matter on a destroyed component: a call or write is reported and does nothing", async () => {
    const { bundles } = await compileBody(`    const slider = this.getComponent(Slider2DComponent);
    slider.removeComponent();
    await Engine.Timers.delay(0.05);
    this.log(slider.setValue(3), slider.value);
    slider.value = 4;`, "SceneLayerActor");
    const { runtime, logs, reports } = await play(bundles, [component("slider", "2DSliderComponent")], "layer");
    try {
      await ticks(runtime, 10);
      expect(logs()).toEqual(["undefined 0"]);
      expect(reports()).toEqual([
        ["error", "runtime.destroyedAccess", 7, 'Tried to call "Set Value" on a destroyed 2DSliderComponent, so nothing happened. Check the object with Is Valid before using it.'],
        ["error", "runtime.destroyedAccess", 7, 'Tried to read "Value" of a destroyed 2DSliderComponent, so nothing happened. Check the object with Is Valid before using it.'],
        ["error", "runtime.destroyedAccess", 8, 'Tried to set "Value" on a destroyed 2DSliderComponent, so nothing happened. Check the object with Is Valid before using it.'],
      ]);
    } finally {
      runtime.stop();
    }
  });
});

/** A graph Class with a Movement, a renamed Audio component and two 2D Buttons of no name. */
const HERO: SerializedGraph = {
  nodes: [], edges: [], members: [{ id: "v", kind: "variable", name: "Health", typeId: "float", defaultValue: 3 }],
  components: [
    component("move", "MovementComponent"), { ...component("steps", "AudioComponent", { volume: 0.5 }), name: "Foot Steps" },
    component("a", "2DButtonComponent"), component("b", "2DButtonComponent"),
  ],
};

describe("a graph Class's components", () => {
  it("are read-only members of its objects, by the names their Get nodes have", async () => {
    const code = await compileCode([{ name: "User", parent: "Actor", source: `export default class User extends Actor {
  override async beginPlay() {
    const hero: any = await Engine.Actor.spawnActor(Hero);
    hero.movement.maxSpeed = 60;
    this.log(hero.movement === Engine.Component.getComponent(hero, MovementComponent), hero.movement.maxSpeed, hero.footSteps.volume, hero.health);
    try { hero.movement = null; } catch (error) { this.log(String(error)); }
  }
}` }], ["Hero"]);
    expect(code.diagnostics).toEqual([]);
    const [hero] = compileGraphDocuments([{ path: "assets/Hero.class.hasset", content: HERO, parentClassId: "Actor" }], { codeClasses: codeGraphCompileClasses(code.bundles) });
    expect(hero!.componentMembers).toEqual([
      { name: "movement", componentId: "move" }, { name: "footSteps", componentId: "steps" },
      { name: "button2D", componentId: "a" }, { name: "button2D2", componentId: "b" },
    ]);
    // A project without Code carries none.
    expect(compileGraphDocuments([{ path: "assets/Hero.class.hasset", content: HERO, parentClassId: "Actor" }])[0]!.componentMembers).toBeUndefined();
    const { runtime, logs, reports } = await play([hero!, ...code.bundles], []);
    try {
      await ticks(runtime, 4);
      expect(reports()).toEqual([]);
      expect(logs()).toEqual(["true 60 0.5 3", "TypeError: movement is a component of Hero; it cannot be assigned."]);
    } finally {
      runtime.stop();
    }
  });
});

describe("a graph Class's components in its Code parent", () => {
  it("are read-only members of this, by the same names, its own members first; an object of another class has none", async () => {
    const code = await compileCode([{ name: "Panel", parent: "SceneLayerActor", source: `export default class Panel extends SceneLayerActor {
  declare readonly play: Button2DComponent;
  steps = 4;
  override beginPlay() {
    if (this.play === undefined) return this.log("no play");
    this.log(this.play.setFocus(), this.play === this.self.play, this.steps, this.level.value);
    this.level.setValue(8);
    this.log(this.level.value);
    try { this.play = null; } catch (error) { this.log(String(error)); }
  }
}` }], ["Menu"]);
    expect(code.diagnostics).toEqual([]);
    // Menu adds the components; Submenu inherits them.
    const named = (id: string, classId: string, name: string, properties = {}) => ({ ...component(id, classId, properties), name });
    const menu: SerializedGraph = { nodes: [], edges: [], components: [named("p", "2DButtonComponent", "Play"), named("q", "2DSliderComponent", "Level", { min: 0, max: 10, value: 2 }), named("s", "AudioComponent", "Steps")] };
    const graphs = compileGraphDocuments([
      { path: "assets/Menu.class.hasset", content: menu, parentClassId: "Panel" },
      { path: "assets/Submenu.class.hasset", content: { nodes: [], edges: [], components: [] }, parentClassId: "Menu" },
    ], { codeClasses: codeGraphCompileClasses(code.bundles) });
    for (const [classId, expected] of [
      ["Menu", ["true true 4 2", "8", "TypeError: play is a component of Menu; it cannot be assigned."]],
      ["Submenu", ["true true 4 2", "8", "TypeError: play is a component of Submenu; it cannot be assigned."]],
      ["Panel", ["no play"]],
    ] as const) {
      const { runtime, logs, reports } = await play([...graphs, ...code.bundles], classId === "Panel" ? [] : menu.components!, "layer", classId);
      try {
        await ticks(runtime, 2);
        expect(reports()).toEqual([]);
        expect(logs()).toEqual(expected);
      } finally {
        runtime.stop();
      }
    }
  });
});

describe("the examples of Components in code", () => {
  const example = async (source: string, name: string, parent: string) => {
    const { bundles, diagnostics } = await compileCode([{ name, parent, source }]);
    expect(diagnostics).toEqual([]);
    return bundles;
  };

  it("walk, and jump while Space is held", async () => {
    const bundles = await example(docsCodeBlock("scripting/code.md › Components in code › 1"), "Hero", "Actor");
    const M = UNITS_PER_METRE;
    const at = (y: number) => ({ transform: { position: [0, y, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] } });
    const reports: string[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, preferSoftwarePhysics: true, playSceneGuid: "scene", onCommand: (command) => { if (command.type === "diagnostic") reports.push(command.message); },
      playScene: { ...createDefaultScene(), actors: [
        createActor("hero", "Hero", { classId: "Hero", ...at(0.9 * M), components: [component("move", "MovementComponent")] }),
        createActor("floor", "Floor", { ...at(-0.5 * M), components: [
          component("body", "RigidBodyComponent", { motionType: "static" }),
          component("box", "ColliderComponent", { shape: { kind: "box", halfExtents: { x: 100 * M, y: 0.5 * M, z: 100 * M } } }),
        ] }),
      ] },
    });
    try {
      await runtime.loadScripts(bundles.map((script) => ({ ...script, assetGuid: "hero" })));
      await runtime.realizePlayWorld();
      runtime.start();
      const hero = runtime.getWorld().findActor("hero")!, movement = hero.components[0]!;
      await ticks(runtime, 60);
      expect(hero.transform.position.x).toBeGreaterThan(M);
      expect([movement.getVariable("speed"), movement.getVariable("isGrounded")]).toEqual([600, true]);
      const ground = hero.transform.position.y;
      runtime.pushInput([{ kind: "key", code: "Space", phase: "down", tick: 60 } as RawInputEvent]);
      await ticks(runtime, 10);
      expect(hero.transform.position.y).toBeGreaterThan(ground + 0.2 * M);
      expect(movement.getVariable("isGrounded")).toBe(false);
      expect(reports).toEqual([]);
    } finally {
      runtime.stop();
    }
  });

  it("show a slider's value as text when it changes", async () => {
    const bundles = await example(docsCodeBlock("scripting/code.md › Components in code › 2"), "Volume", "SceneLayerActor");
    const { runtime, reports } = await play(bundles, [component("slider", "2DSliderComponent", { min: 0, max: 1, step: 0 }), component("label", "2DTextComponent")], "layer", "Volume");
    try {
      await ticks(runtime, 3);
      expect(reports()).toEqual([]);
      const label = runtime.getWorld().getActors().flatMap((actor) => actor.components).find((entry) => entry.classId === "2DTextComponent")!;
      expect(label.getVariable("text")).toBe("Volume 50");
    } finally {
      runtime.stop();
    }
  });

  it("reach a child Class's Play and Volume by name", async () => {
    const bundles = await example(docsCodeBlock("scripting/code.md › Components by name › 1"), "MenuCode", "SceneLayerActor");
    const components = [{ ...component("p", "2DButtonComponent"), name: "Play" }, { ...component("v", "2DSliderComponent", { min: 0, max: 1, step: 0 }), name: "Volume" }];
    const graphs = compileGraphDocuments([{ path: "assets/Menu.class.hasset", content: { nodes: [], edges: [], components }, parentClassId: "MenuCode" }], { codeClasses: codeGraphCompileClasses(bundles) });
    const { runtime, reports, logs } = await play([...graphs, ...bundles], components, "layer", "Menu");
    try {
      await ticks(runtime, 2);
      const [button, slider] = runtime.getWorld().getActors().find((actor) => actor.classId === "Menu")!.components;
      expect([slider!.getVariable("value"), button!.getVariable("focused")]).toEqual([0.8, true]);
      const menu = button!.owner!;
      runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: menu.sceneLayerId!, actorGuid: menu.guid, event: "onClick", componentId: "p" });
      await ticks(runtime, 1);
      expect(reports()).toEqual([]);
      expect(logs()).toEqual(["play"]);
    } finally {
      runtime.stop();
    }
  });
});

/**
 * The problems of `source` (`assets/User.ts`) against the `haptic.d.ts` and `tsconfig.json` of a project with it and
 * Hero; with `declarations`, those of `haptic.d.ts` itself, which editors skip.
 */
function typeCheck(source: string, declarations = false): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), "haptic-components-"));
  mkdirSync(path.join(dir, "assets"));
  const hero = { path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero", parentClass: "Actor", payload: headerMetaForSave("Class", HERO, classHeaderContextForSave("Hero", HERO, "Actor"))! } };
  const user = { path: "assets/User.code.hasset", header: { type: "Code", name: "User", parentClass: "Actor" } };
  writeFileSync(path.join(dir, "haptic.d.ts"), hapticDts(codeIdeTypesInput([hero, user], scriptContextMemberNames(), undefined, codeIdeEngineApiNow())));
  writeFileSync(path.join(dir, "assets", "User.ts"), source);
  const { options } = ts.convertCompilerOptionsFromJson((JSON.parse(ideTsconfig()) as { compilerOptions: object }).compilerOptions, dir);
  const program = ts.createProgram([path.join(dir, "haptic.d.ts"), path.join(dir, "assets", "User.ts")], { ...options, ...(declarations ? { skipLibCheck: false, skipDefaultLibCheck: true } : {}) });
  return ts.getPreEmitDiagnostics(program).map((entry) => ts.flattenDiagnosticMessageText(entry.messageText, "\n"));
}

const TYPED = `export default class User extends Actor {
  label: Text2DComponent | null = null;
  override beginPlay() {
    Engine.Component.getComponent(this.self, MovementComponent)?.jump();
    const movement = this.getComponent(MovementComponent);
    const speed: number = movement.maxSpeed, down: { x: number; y: number; z: number } = movement.velocity;
    const found: boolean = this.getComponent(ParticleComponent).getFloatParameter("Rate").found;
    const set: boolean = Engine.Component.getAllComponentsOfType(Slider2DComponent)[0].setValue(2);
    this.label.text = "a";
    this.getComponent(LayerComponent).layerActorClass = Hero;
    const has: boolean = this.hasComponent(LightComponent);
    const hero = Engine.Actor.getActorOfClass(Hero);
    hero.movement.setMovementInput(down);
    const steps: number = hero.footSteps.volume;
    movement.setVisibility(true);
    void speed; void found; void set; void has; void steps;
  }
}
`;

describe("components in haptic.d.ts and completion", () => {
  it("declare every component class with every member, typed", () => {
    const dts = hapticDts(codeIdeTypesInput([], scriptContextMemberNames(), undefined, codeIdeEngineApiNow()));
    for (const [name, classId] of CODE_COMPONENT_CLASSES) {
      if (classId === "ActorComponent") continue;
      expect(dts).toContain(`declare class ${name} extends ActorComponent {}`);
      expect(dts).not.toContain(`type ${name} = any;`);
      const block = new RegExp(`interface ${name}EngineMembers \\{\\n([\\s\\S]*?)\\n\\}`).exec(dts)?.[1] ?? "";
      const api = ENGINE_CLASS_SCRIPT_APIS.find((entry) => entry.classId === classId);
      for (const entry of [...api?.variables ?? [], ...api?.functions ?? []]) expect(block, `${name}.${entry.name}`).toMatch(new RegExp(`^  (?:readonly |get )?${camelCaseName(entry.name)}[(:]`, "m"));
    }
    expect(dts).toContain("  convertInput(input: HapticVector2, yaw: number): HapticVector3;");
    expect(dts).toContain("  readonly velocity: HapticVector3;");
  });

  it("check a component's calls, reads and writes", () => {
    expect(typeCheck(TYPED)).toEqual([]);
    expect(typeCheck(TYPED.replace("?.jump()", "?.jmp()").replace('.text = "a"', ".text = 5").replace("movement.setVisibility(true)", "movement.velocity = down"))).toEqual([
      "Property 'jmp' does not exist on type 'MovementComponent'. Did you mean 'jump'?",
      "Type 'number' is not assignable to type 'string'.",
      "Cannot assign to 'velocity' because it is a read-only property.",
    ]);
    // haptic.d.ts itself has no error either, which skipLibCheck keeps an editor from showing.
    expect(typeCheck("export default class User extends Actor {}", true)).toEqual([]);
    // One name for the asset and the object in the game, and for a 2D Painter's own function and its actor's.
    expect(typeCheck(`export default class User extends Actor {
  level: Scene | null = null;
  override beginPlay() {
    Engine.Scene.changeScene(this.level);
    const down: { x: number; y: number; z: number } = (Engine.GameInstance.getSceneReference() as Scene).gravity;
    const drawn: boolean = Engine.Actor.getActorOfClass(Painter2DActor).moveTo({ x: 1, y: 2 });
    void down; void drawn;
  }
}`)).toEqual([]);
  }, 60_000);

  it("list a reference's members with their types, and only what is known", async () => {
    const complete = async (body: string) => {
      const text = `export default class User extends Actor {\n  label: Text2DComponent | null = null;\n  move(target: MovementComponent) {\n    ${body}\n  }\n}`;
      const pos = text.indexOf("|", text.indexOf("move("));
      const state = EditorState.create({ doc: text.slice(0, pos) + text.slice(pos + 1), extensions: [javascript({ typescript: true })] });
      return codeCompletionSource(null, { members: [], ancestors: [], engineBase: "Actor" })(new CompletionContext(state, pos, false));
    };
    const detail = async (body: string, name: string) => (await complete(body))?.options.find((option) => option.label === name)?.detail;
    expect(await detail("target.|", "maxSpeed")).toBe("Float");
    expect(await detail("target.ju|", "jump")).toBe("() => void");
    expect(await detail("target?.|\n    this.log(1);", "velocity")).toBe("Vector3 (read-only)");
    expect(await detail("target.|", "convertInput")).toBe("(input: Vector2, yaw: Float) => Vector3");
    expect(await detail("target.|", "setVisibility")).toMatch(/=> void$/);
    expect(await detail("this.label.|", "text")).toBe("String");
    expect(await detail("Engine.Component.getComponent(this.self, Slider2DComponent)?.|", "setValue")).toBe("(value: Float) => Bool");
    expect(await detail("const all = Engine.Component.getAllComponentsOfType(ParticleComponent); all[0].|", "getFloatParameter")).toBe("(name: String) => { value: Float, found: Bool }");
    expect(await complete("other.|")).toBeNull();
    expect(await complete("const n = 1.|")).toBeNull();
  });
});
