import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, identitySerializedTransform } from "@haptic/core";
import { readSnapshotHeader, snapshotFloatCount, type CommandMessage, type RuntimeInspectorAction, type RuntimeInspectorResult,
  type RuntimeInspectorValue, type RuntimeObjectIdentity } from "@haptic/bridge";
import { createInProcessRuntime } from "./driver";

const catalog = { mat: { domain: "surface" as const, planHash: "mat", parameters: { Gain: { kind: "float" as const, value: 1 } } } };
const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };
async function fixture(mode: "simulate" | "play" = "simulate", deferMaterialEdits = false, demandAssets = false) {
  const commands: CommandMessage[] = [];
  const mesh = createMeshComponent("mesh", "box"); mesh.properties.materialGuid = "mat";
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
    sessionGeneration: 4, sessionMode: mode, playSceneGuid: "root", deferMaterialEdits,
    classAssetGuids: demandAssets ? { Hero: "hero-class" } : undefined,
    playScene: { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero", components: [mesh] })] },
    materialParameterCatalog: catalog,
    onCommand: command => commands.push(command) });
  await runtime.loadScripts([{ classId: "Hero", assetGuid: "hero-class", parentClassId: "Actor", source: "", anchors: [], entryPoints: [],
    variables: [{ name: "health", type: "float", defaultValue: 10 }, { name: "target", type: "actor", defaultValue: null },
      { name: "inventory", type: "string", container: "array", defaultValue: [] }], actorDefaults: { tickInterval: 0.5 } }]);
  runtime.realizePlayWorld(); runtime.start();
  let requestId = 0;
  const request = (action: RuntimeInspectorAction) => runtime.requestRuntimeInspector({ sessionGeneration: 4, requestId: ++requestId, action });
  const tree = await request({ kind: "identities" });
  const rows = tree.payload?.kind === "identities" ? tree.payload.rows : [];
  const actor = rows.find(row => row.kind === "actor")!.identity;
  const component = rows.find(row => row.kind === "component")!.identity;
  return { runtime, commands, request, actor, component };
}
const mutation = (target: RuntimeObjectIdentity, sequence: number, value: number): RuntimeInspectorAction =>
  ({ kind: "setProperty", target, sequence, property: "$health", value });

describe("runtime Inspector on a Post-Processing Panel", () => {
  it.each([false, true])("assigns only post-process Materials and writes its pass's parameters (deferred material edits %s)", async (deferMaterialEdits) => {
    const commands: CommandMessage[] = [];
    const panel = { id: "panel", classId: "2DPostProcessingPanelComponent", properties: { enabled: true, materialGuid: "blur" } };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 4, sessionMode: "simulate",
      playSceneGuid: "root", deferMaterialEdits, playScene: createDefaultScene(),
      sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors: [createActor("frame", "Frame", { classId: "SceneLayerActor", components: [panel] })] } },
      materialParameterCatalog: { ...catalog,
        blur: { domain: "postProcess", planHash: "blur", parameters: { Strength: { kind: "float", value: 1 } } },
        wobble: { domain: "postProcess", planHash: "wobble", parameters: {} } },
      onCommand: command => commands.push(command) });
    try {
      runtime.realizePlayWorld(); runtime.createSceneLayer("hud", 0); runtime.start(); runtime.pause();
      let requestId = 0;
      const request = (action: RuntimeInspectorAction) => runtime.requestRuntimeInspector({ sessionGeneration: 4, requestId: ++requestId, action });
      const tree = await request({ kind: "identities" });
      const rows = tree.payload?.kind === "identities" ? tree.payload.rows : [];
      const component = rows.find(row => row.kind === "component" && row.classId === "2DPostProcessingPanelComponent")!.identity;
      const assign = (sequence: number, value: string) => request({ kind: "setProperty", target: component, sequence, property: "materialGuid", value });
      // A surface Material is refused; a post-process one is taken, without any surface preparation.
      expect(await assign(1, "mat")).toMatchObject({ success: false, reason: "The material is unavailable or is not a post-process material." });
      expect(await assign(2, "wobble")).toMatchObject({ success: true });
      expect(commands.some(command => command.type === "prepareRuntimeMaterialEdit")).toBe(false);
      expect(await assign(3, "blur")).toMatchObject({ success: true });
      const from = commands.length;
      expect(await request({ kind: "setMaterialParameter", target: component, sequence: 1, materialGuid: "blur",
        parameter: "Strength", value: { kind: "float", value: 0.25 } })).toMatchObject({ success: true });
      expect(commands.slice(from)).toContainEqual(expect.objectContaining({ type: "setMaterialParameter", materialAssetGuid: "blur",
        parameterName: "Strength", parameter: { kind: "float", value: 0.25 } }));
    } finally { runtime.stop(); }
  });
});

describe("runtime Inspector on a variable that holds an object", () => {
  it("shows the class of one that is neither an actor nor a component", async () => {
    const { runtime, request, actor } = await fixture();
    try {
      const world = runtime.getWorld();
      world.findActor("hero")!.setVariable("$target", world.createObject({ classId: "Object" }));
      const { payload } = await request({ kind: "selection", target: actor });
      expect(payload?.kind === "selection" && payload.properties.find((property) => property.key === "$target")!.value)
        .toEqual({ $runtime: "object", classId: "Object" });
    } finally { runtime.stop(); }
  });
});

describe("runtime Inspector on a Scene Layer actor", () => {
  it("shows and sets its Visibility in place of Visible, storing nothing at Visible", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 4, sessionMode: "simulate",
      playSceneGuid: "root", playScene: createDefaultScene(),
      sceneLayerLibrary: { hud: { ...createDefaultSceneLayer(), actors: [{ ...createActor("frame", "Frame", { classId: "SceneLayerActor" }), visibility: "hidden" as const }] } } });
    try {
      runtime.realizePlayWorld(); const layer = runtime.createSceneLayer("hud", 0); runtime.start(); runtime.pause();
      let requestId = 0;
      const request = (action: RuntimeInspectorAction) => runtime.requestRuntimeInspector({ sessionGeneration: 4, requestId: ++requestId, action });
      const tree = await request({ kind: "identities" });
      const target = (tree.payload?.kind === "identities" ? tree.payload.rows : []).find(row => row.kind === "actor" && row.name === "Frame")!.identity;
      const selection = await request({ kind: "selection", target });
      const properties = selection.payload?.kind === "selection" ? selection.payload.properties : [];
      expect(properties.find(property => property.key === "visible")).toBeUndefined();
      expect(properties.find(property => property.key === "visibility")).toMatchObject({ name: "Visibility", typeId: "overlayVisibility", value: "hidden", capability: "live" });
      expect(await request({ kind: "setProperty", target, sequence: 1, property: "visibility", value: "sometimes" })).toMatchObject({ success: false });
      expect(await request({ kind: "setProperty", target, sequence: 2, property: "visibility", value: "visible" })).toMatchObject({ success: true });
      const frame = runtime.getWorld().findActor(`${layer!.guid}:frame`)!;
      expect(frame.getVariable("visibility")).toBeUndefined();
      expect(frame.getVariable("visible")).toBe(true);
    } finally { runtime.stop(); }
  });
});

describe("runtime Inspector on an anchored top-level Scene Layer actor", () => {
  it("shows and edits its design pose, as scripts and the editor Inspector do, at a view other than its canvas", async () => {
    const layer = createDefaultSceneLayer();
    // An 800 × 600 canvas shown on a 16:9 screen: a bottom-right anchored badge is drawn 400/3 px right of its design pose.
    layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 800, height: 600 } };
    layer.actors = [{ ...createActor("badge", "Badge", { classId: "SceneLayerActor", transform: { position: [300, -250, 0], rotation: [0, 0, 0, 1], scale: [1.6, 0.6, 1] },
      components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] }), canvasSlot: { anchorMinX: 1, anchorMinY: 1, anchorMaxX: 1, anchorMaxY: 1 } }];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 4, sessionMode: "simulate",
      playSceneGuid: "root", playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer } });
    try {
      runtime.realizePlayWorld(); const live = runtime.createSceneLayer("hud", 0)!; runtime.start();
      runtime.applySceneLayerResize(1920, 1080); runtime.tick();
      const badge = runtime.getWorld().findActor(`${live.guid}:badge`)!;
      expect(badge.transform.position.x).toBeCloseTo(300 + 400 / 3);
      let requestId = 0;
      const request = (action: RuntimeInspectorAction) => runtime.requestRuntimeInspector({ sessionGeneration: 4, requestId: ++requestId, action });
      const tree = await request({ kind: "identities" });
      const target = (tree.payload?.kind === "identities" ? tree.payload.rows : []).find(row => row.kind === "actor" && row.name === "Badge")!.identity;
      const shown = async () => { const selection = await request({ kind: "selection", target }); return selection.payload?.kind === "selection" ? selection.payload.transform : null; };
      const before = (await shown())!;
      expect(before.position.map(value => Math.round(value * 1e6) / 1e6)).toEqual([300, -250, 0]);
      expect(before.scale.map(value => Math.round(value * 1e6) / 1e6)).toEqual([1.6, 0.6, 1]);
      // Editing Y alone sends the shown X back: the badge keeps its distance from the right edge.
      const edited = { ...before, position: [before.position[0]!, -200, 0] as [number, number, number] };
      expect(await request({ kind: "setTransform", target, sequence: 1, transform: edited })).toMatchObject({ success: true });
      runtime.tick();
      expect([badge.transform.position.x, badge.transform.position.y]).toEqual([expect.closeTo(300 + 400 / 3), expect.closeTo(-200)]);
      expect((await shown())!.position.map(value => Math.round(value * 1e6) / 1e6)).toEqual([300, -200, 0]);
    } finally { runtime.stop(); }
  });
});

describe("bounded runtime Inspector", () => {
  it("reads selected reflection metadata and applies correlated writes while paused without authoring or ticking", async () => {
    const { runtime, request, actor } = await fixture();
    try {
      runtime.pause();
      const selection = await request({ kind: "selection", target: actor });
      expect(selection.payload).toMatchObject({ kind: "selection", properties: expect.arrayContaining([
        expect.objectContaining({ key: "$health", typeId: "float", capability: "live", value: 10 }),
        // The resolved Actor Defaults Tick Interval, in seconds the tick hook reads every frame: a live edit.
        expect.objectContaining({ key: "tickInterval", name: "Tick Interval", capability: "live", value: 0.5 }),
      ]) });
      expect(await request({ kind: "setProperty", target: actor, sequence: 7, property: "tickInterval", value: 1 }))
        .toMatchObject({ success: true, payload: { kind: "mutation", effectiveValue: 1 } });
      expect(runtime.getWorld().findActor("hero")!.tickInterval).toBe(1);
      expect((await request({ kind: "setProperty", target: actor, sequence: 8, property: "tickInterval", value: -1 })).success).toBe(false);
      expect((await request({ kind: "setProperty", target: actor, sequence: 9, property: "tickInterval", value: 4000 })).success).toBe(false);
      expect(runtime.getWorld().findActor("hero")!.tickInterval).toBe(1);
      const result = await request(mutation(actor, 1, 42));
      expect(result).toMatchObject({ success: true, tickIndex: 0, payload: { kind: "mutation", sequence: 1, effectiveValue: 42 } });
      expect(runtime.getWorld().findActor("hero")!.getVariable("$health")).toBe(42);
      expect((await request(mutation(actor, 1, 9))).success).toBe(false);
      expect((await request(mutation(actor, 2, Infinity))).success).toBe(false);
      expect((await request({ kind: "setProperty", target: actor, sequence: 3, property: "parentId", value: "other" })).success).toBe(false);
      expect(runtime.getWorld().clock.tickIndex).toBe(0);
    } finally { runtime.stop(); }
  });

  it("lists a component's variables on the component only, not on the engine actor class that forwards them", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 4, sessionMode: "simulate", playSceneGuid: "root",
      playScene: { ...createDefaultScene(), actors: [createActor("box", "Box", { classId: "MeshActor", components: [createMeshComponent("mesh", "box")] })] } });
    runtime.realizePlayWorld(); runtime.start();
    let requestId = 0;
    const request = (action: RuntimeInspectorAction) => runtime.requestRuntimeInspector({ sessionGeneration: 4, requestId: ++requestId, action });
    const tree = await request({ kind: "identities" });
    const rows = tree.payload?.kind === "identities" ? tree.payload.rows : [];
    const names = async (kind: "actor" | "component") => {
      const page = await request({ kind: "selection", target: rows.find(row => row.kind === kind)!.identity });
      return page.payload?.kind === "selection" ? page.payload.properties.map(property => property.name) : [];
    };
    expect(await names("component")).toContain("Mesh Kind");
    expect(await names("actor")).not.toContain("Mesh Kind");
  });

  it("shows and sets a Class variable named like a value the engine keeps, which stays as it is", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 4, sessionMode: "simulate", playSceneGuid: "root",
      playScene: { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] } });
    try {
      await runtime.loadScripts([{ classId: "Hero", assetGuid: "hero-class", parentClassId: "Actor", source: "", anchors: [], entryPoints: [],
        variables: [{ name: "locked", type: "float", defaultValue: 3 }, { name: "name", type: "string", defaultValue: "Bolt" },
          { name: "door", type: "struct", defaultValue: JSON.parse('{ "locked": true, "guid": "a", "constructor": 2, "__proto__": 4 }') }] }]);
      runtime.realizePlayWorld(); runtime.start(); runtime.pause();
      let requestId = 0;
      const request = (action: RuntimeInspectorAction) => runtime.requestRuntimeInspector({ sessionGeneration: 4, requestId: ++requestId, action });
      const tree = await request({ kind: "identities" });
      const target = (tree.payload?.kind === "identities" ? tree.payload.rows : []).find((row) => row.classId === "Hero")!.identity;
      const { payload } = await request({ kind: "selection", target });
      expect(payload?.kind === "selection" && payload.properties).toEqual(expect.arrayContaining([
        expect.objectContaining({ key: "$locked", name: "locked", capability: "live", value: 3 }),
        expect.objectContaining({ key: "$name", name: "name", capability: "live", value: "Bolt" }),
      ]));
      // Every field of a Structure shows, whatever it is called.
      const door = payload?.kind === "selection" ? payload.properties.find((property) => property.key === "$door")?.value : undefined;
      expect(Object.entries(door as object)).toEqual([["locked", true], ["guid", "a"], ["constructor", 2], ["__proto__", 4]]);
      expect(await request({ kind: "setProperty", target, sequence: 1, property: "$locked", value: 8 })).toMatchObject({ success: true });
      const hero = runtime.getWorld().findActor("hero")!;
      expect(["$locked", "locked", "$name", "name"].map((key) => hero.getVariable(key))).toEqual([8, false, "Bolt", "Hero"]);
    } finally { runtime.stop(); }
  });

  it("reads and writes vectors and colors as X, Y, Z, W records, keeping how each is stored", async () => {
    const light = { id: "lamp", classId: "LightComponent", properties: { lightKind: "point", color: [1, 0.5, 0.25], intensity: 1 } };
    const sprite = { id: "sprite", classId: "SpriteComponent", properties: { tint: [1, 1, 1, 0.5] } };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 4, sessionMode: "simulate", playSceneGuid: "root",
      playScene: { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero", components: [light, sprite] })] } });
    try {
      await runtime.loadScripts([{ classId: "Hero", assetGuid: "hero-class", parentClassId: "Actor", source: "", anchors: [], entryPoints: [],
        variables: [{ name: "spawn", type: "vec3", defaultValue: { x: 1, y: 2, z: 3 } }, { name: "glow", type: "color", defaultValue: { x: 0, y: 0, z: 1, w: 1 } },
          { name: "path", type: "vec3", container: "array", defaultValue: [{ x: 0, y: 0, z: 0 }] }] }]);
      runtime.realizePlayWorld(); runtime.start(); runtime.pause();
      let requestId = 0;
      const request = (action: RuntimeInspectorAction) => runtime.requestRuntimeInspector({ sessionGeneration: 4, requestId: ++requestId, action });
      const tree = await request({ kind: "identities" });
      const rows = tree.payload?.kind === "identities" ? tree.payload.rows : [];
      const hero = runtime.getWorld().findActor("hero")!;
      const stored = (classId: string, key: string) => hero.components.find((component) => component.classId === classId)!.getVariable(key);
      const shown = async (classId: string, key: string) => {
        const { payload } = await request({ kind: "selection", target: rows.find((row) => row.classId === classId)!.identity });
        return payload?.kind === "selection" ? payload.properties.find((property) => property.key === key)!.value : undefined;
      };
      const write = (classId: string, property: string, value: RuntimeInspectorValue) =>
        request({ kind: "setProperty", target: rows.find((row) => row.classId === classId)!.identity, sequence: ++requestId, property, value });

      expect([await shown("Hero", "$spawn"), await shown("Hero", "$glow"), await shown("LightComponent", "color"), await shown("SpriteComponent", "tint")])
        .toEqual([{ x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: 1, w: 1 }, { x: 1, y: 0.5, z: 0.25 }, { x: 1, y: 1, z: 1, w: 0.5 }]);

      expect(await write("Hero", "$spawn", { x: 4, y: 2, z: 3 })).toMatchObject({ success: true, payload: { effectiveValue: { x: 4, y: 2, z: 3 } } });
      expect(await write("Hero", "$glow", { x: 1, y: 0, z: 1, w: 0.5 })).toMatchObject({ success: true });
      expect([hero.getVariable("$spawn"), hero.getVariable("$glow")]).toEqual([{ x: 4, y: 2, z: 3 }, { x: 1, y: 0, z: 1, w: 0.5 }]);
      // The renderer reads engine colors as arrays.
      expect(await write("LightComponent", "color", { x: 0, y: 1, z: 0 })).toMatchObject({ success: true, payload: { effectiveValue: { x: 0, y: 1, z: 0 } } });
      expect(await write("SpriteComponent", "tint", { x: 1, y: 0, z: 0, w: 1 })).toMatchObject({ success: true });
      expect([stored("LightComponent", "color"), stored("SpriteComponent", "tint")]).toEqual([[0, 1, 0], [1, 0, 0, 1]]);

      // A ranged number is held as a script's is, and the row is told what was stored.
      expect(await write("LightComponent", "outerAngle", 400)).toMatchObject({ success: true, payload: { effectiveValue: 179 } });
      expect(await write("LightComponent", "range", 0)).toMatchObject({ success: true, payload: { effectiveValue: 1 } });

      expect((await write("Hero", "$spawn", { x: 4, y: 2 })).success).toBe(false);
      // A color with an alpha keeps one.
      for (const [classId, key] of [["Hero", "$glow"], ["SpriteComponent", "tint"]] as const) expect((await write(classId, key, { x: 0, y: 0, z: 0 })).success).toBe(false);
      expect([hero.getVariable("$glow"), stored("SpriteComponent", "tint")]).toEqual([{ x: 1, y: 0, z: 1, w: 0.5 }, [1, 0, 0, 1]]);
      // A list of vectors stays a list, paged on request.
      expect(await shown("Hero", "$path")).toEqual({ $runtime: "array", length: 1 });
    } finally { runtime.stop(); }
  });

  it("matches renderer lifetime metadata to authoritative selection and resolves picks without a world detail snapshot", async () => {
    const { runtime, request, actor, component, commands } = await fixture();
    try {
      const spawn = commands.find(command => command.type === "spawn" && command.actorGuid === actor.actorGuid);
      expect(spawn).toMatchObject({ type: "spawn", runtimeIdentity: actor });
      if (spawn?.type !== "spawn") throw new Error("missing renderer spawn");
      expect((await request({ kind: "resolvePick", actorGuid: actor.actorGuid, slotId: spawn.slotId })).payload)
        .toMatchObject({ kind: "identity", row: { identity: actor, renderSlotId: spawn.slotId } });
      expect((await request({ kind: "resolvePick", actorGuid: "wrong", slotId: spawn.slotId })).success).toBe(false);
      expect((await request({ kind: "selection", target: component })).payload)
        .toMatchObject({ materialGuid: "mat", worldTransform: identitySerializedTransform(), renderSlotId: spawn.slotId });
      expect(commands).toContainEqual(expect.objectContaining({ type: "assignMesh", runtimeComponentTokens: [
        { componentGuid: component.componentGuid, componentToken: component.componentToken },
      ] }));
    } finally { runtime.stop(); }
  });

  it("keeps GUID reuse and destroyed components distinct from the selected lifetime", async () => {
    const { runtime, request, actor, component } = await fixture();
    try {
      const world = runtime.getWorld(); const old = world.findActor("hero")!;
      const before = await request({ kind: "identities" });
      expect((await request({ kind: "identities", knownRevision: before.identityRevision })).payload).toMatchObject({ kind: "identities", unchanged: true, rows: [] });
      world.destroyActor("hero"); runtime.tick();
      world.spawnActorNow(world.createActor({ guid: "hero", classId: "Hero" }));
      expect(old.destroyed).toBe(true);
      expect((await request(mutation(actor, 1, 20))).success).toBe(false);
      expect((await request({ kind: "selection", target: component })).success).toBe(false);
      const tree = await request({ kind: "identities", knownRevision: before.identityRevision });
      expect(tree.identityRevision).toBeGreaterThan(before.identityRevision);
      expect(tree.payload).toMatchObject({ kind: "identities", rows: [expect.objectContaining({ identity: expect.objectContaining({ actorGuid: "hero" }) })] });
      if (tree.payload?.kind === "identities") expect(tree.payload.rows[0]!.identity.actorToken).not.toBe(actor.actorToken);
    } finally { runtime.stop(); }
  });

  it("lists an actor again under its new name after a rename", async () => {
    const { runtime, request } = await fixture();
    try {
      const before = await request({ kind: "identities" });
      runtime.getWorld().findActor("hero")!.setVariable("name", "Renamed Hero");
      const after = await request({ kind: "identities", knownRevision: before.identityRevision });
      expect(after.payload).toMatchObject({ kind: "identities", unchanged: false,
        rows: expect.arrayContaining([expect.objectContaining({ kind: "actor", name: "Renamed Hero" })]) });
    } finally { runtime.stop(); }
  });

  it("validates reflected actor references and material instance values without touching sibling assets", async () => {
    const { runtime, request, actor, component, commands } = await fixture();
    try {
      runtime.pause();
      expect((await request({ kind: "setProperty", target: actor, sequence: 1, property: "$target",
        value: { $runtime: "reference", target: actor } })).success).toBe(true);
      expect(runtime.getWorld().findActor("hero")!.getVariable("$target")).toBe(runtime.getWorld().findActor("hero"));
      expect((await request({ kind: "setProperty", target: actor, sequence: 2, property: "$target",
        value: { $runtime: "reference", target: component } })).success).toBe(false);
      expect((await request({ kind: "setMaterialParameter", target: component, sequence: 1, materialGuid: "mat",
        parameter: "Gain", value: { kind: "float", value: 0.2 } })).success).toBe(true);
      expect((await request({ kind: "setMaterialParameter", target: component, sequence: 2, materialGuid: "mat",
        parameter: "Gain", value: { kind: "texture", textureAssetGuid: "missing" } })).success).toBe(false);
      const details = await request({ kind: "selection", target: component });
      expect(details.payload).toMatchObject({ kind: "selection", properties: expect.arrayContaining([
        expect.objectContaining({ key: "material:Gain", value: { kind: "float", value: 0.2 } }),
      ]) });
      // An Inspector edit always reaches the renderer, also when it repeats the value.
      const sent = () => commands.filter((command) => command.type === "setMaterialParameter" && command.parameterName === "Gain").length;
      const before = sent();
      expect((await request({ kind: "setMaterialParameter", target: component, sequence: 3, materialGuid: "mat",
        parameter: "Gain", value: { kind: "float", value: 0.2 } })).success).toBe(true);
      expect(sent()).toBe(before + 1);
    } finally { runtime.stop(); }
  });

  it("holds material acknowledgments through preparation and renderer application, reverting a failed owner", async () => {
    const { runtime, request, component, commands } = await fixture("simulate", true);
    try {
      runtime.pause(); let settled = false;
      const result = request({ kind: "setMaterialParameter", target: component, sequence: 1, materialGuid: "mat",
        parameter: "Gain", value: { kind: "float", value: 0.2 } }).then(value => { settled = true; return value; });
      await Promise.resolve();
      const prepare = commands.find(command => command.type === "prepareRuntimeMaterialEdit")!;
      expect(prepare.type).toBe("prepareRuntimeMaterialEdit");
      if (prepare.type !== "prepareRuntimeMaterialEdit") throw new Error("missing preparation");
      expect(settled).toBe(false);
      runtime.applyRuntimeMaterialEditResult({ type: "runtimeMaterialEditPrepared", sessionGeneration: 4,
        requestId: prepare.requestId, editToken: prepare.editToken, success: true });
      await Promise.resolve();
      expect(commands).toContainEqual(expect.objectContaining({ type: "setMaterialParameter", preparedEditToken: prepare.editToken }));
      expect(settled).toBe(false);
      runtime.applyRuntimeMaterialEditResult({ type: "runtimeMaterialEditApplied", sessionGeneration: 4,
        requestId: prepare.requestId, editToken: prepare.editToken, success: false, reason: "Texture became unavailable." });
      expect(await result).toMatchObject({ success: false, reason: "Texture became unavailable." });
      const details = await request({ kind: "selection", target: component });
      expect(details.payload).toMatchObject({ properties: expect.arrayContaining([
        expect.objectContaining({ key: "material:Gain", value: { kind: "float", value: 1 } }),
      ]) });
      expect(commands).toContainEqual(expect.objectContaining({ type: "releaseRuntimeMaterialPreparation", editToken: prepare.editToken, committed: false }));
    } finally { runtime.stop(); }
  });

  it("prepares cold material sources while paused and keeps the prior lease until the replacement is applied", async () => {
    const { runtime, request, component, commands } = await fixture("simulate", true, true);
    try {
      runtime.pause(); commands.length = 0;
      let settled = false;
      const pending = request({ kind: "setProperty", target: component, sequence: 1, property: "materialGuid", value: "cold" })
        .then(result => { settled = true; return result; });
      await flush();
      const preload = commands.find(command => command.type === "assetPreload");
      expect(preload).toMatchObject({ type: "assetPreload", ownerId: component.componentGuid, assetGuids: ["cold"] });
      if (preload?.type !== "assetPreload") throw new Error("missing source preload");
      expect(commands.some(command => command.type === "prepareRuntimeMaterialEdit")).toBe(false);
      runtime.registerSceneContent({ assetGuids: ["root", "hero-class", "mat", "cold"],
        materialParameterCatalog: { ...catalog, cold: { ...catalog.mat, planHash: "cold" } } });
      runtime.notifyAssetPreloadResult({ preloadId: preload.preloadId, success: true });
      await flush();
      const preparation = commands.find(command => command.type === "prepareRuntimeMaterialEdit");
      if (preparation?.type !== "prepareRuntimeMaterialEdit") throw new Error("missing material preparation");
      runtime.applyRuntimeMaterialEditResult({ type: "runtimeMaterialEditPrepared", sessionGeneration: 4, requestId: preparation.requestId,
        editToken: preparation.editToken, success: true });
      await flush();
      expect(settled).toBe(false);
      expect(commands).toContainEqual(expect.objectContaining({ type: "assignMaterial", materialAssetGuid: "cold", preparedEditToken: preparation.editToken }));
      expect(commands.some(command => command.type === "assignMesh")).toBe(false);
      runtime.applyRuntimeMaterialEditResult({ type: "runtimeMaterialEditApplied", sessionGeneration: 4, requestId: preparation.requestId,
        editToken: preparation.editToken, success: true });
      expect(await pending).toMatchObject({ success: true, tickIndex: 0, payload: { effectiveValue: "cold" } });
      expect(runtime.getWorld().findActor("hero")!.components[0]!.getVariable("materialSource")).toBe("override");
      const clear = request({ kind: "setProperty", target: component, sequence: 2, property: "materialGuid", value: null });
      await flush();
      const none = commands.filter(command => command.type === "prepareRuntimeMaterialEdit").at(-1)!;
      runtime.applyRuntimeMaterialEditResult({ type: "runtimeMaterialEditPrepared", sessionGeneration: 4, requestId: none.requestId,
        editToken: none.editToken, success: true });
      await flush();
      expect(commands.some(command => command.type === "assetPreloadRelease" && command.preloadId === preload.preloadId)).toBe(false);
      runtime.applyRuntimeMaterialEditResult({ type: "runtimeMaterialEditApplied", sessionGeneration: 4, requestId: none.requestId,
        editToken: none.editToken, success: true });
      expect((await clear).success).toBe(true);
      expect(commands).toContainEqual({ type: "assetPreloadRelease", preloadId: preload.preloadId });
      expect(runtime.getWorld().clock.tickIndex).toBe(0);
    } finally { runtime.stop(); }
  });

  it("cancels a pending source lease immediately and ignores its late completion without changing the material", async () => {
    const { runtime, component, commands } = await fixture("simulate", true, true);
    try {
      const pending = runtime.requestRuntimeInspector({ sessionGeneration: 4, requestId: 200,
        action: { kind: "setProperty", target: component, sequence: 1, property: "materialGuid", value: "cold" } });
      await flush();
      const preload = commands.find(command => command.type === "assetPreload");
      if (preload?.type !== "assetPreload") throw new Error("missing source preload");
      runtime.cancelRuntimeInspector({ sessionGeneration: 4, requestId: 200 });
      expect(await pending).toMatchObject({ success: false, reason: "Inspector request cancelled." });
      expect(commands).toContainEqual({ type: "assetPreloadRelease", preloadId: preload.preloadId });
      runtime.notifyAssetPreloadResult({ preloadId: preload.preloadId, success: true });
      await flush();
      expect(commands.some(command => command.type === "prepareRuntimeMaterialEdit")).toBe(false);
      expect(runtime.getWorld().findActor("hero")!.components[0]!.getVariable("materialGuid")).toBe("mat");
    } finally { runtime.stop(); }
  });

  it("publishes a paused transform with a fresh presentation identity without a new simulation tick", async () => {
    const { runtime, request, actor } = await fixture();
    try {
      runtime.pause(); const transform = identitySerializedTransform(); transform.position = [7, 8, 9];
      const snapshot = new Float32Array(snapshotFloatCount(runtime.snapshotCapacity));
      expect(runtime.copySnapshot(snapshot)).toBe(true);
      const previousFrameId = readSnapshotHeader(snapshot).frameId;
      const result = await request({ kind: "setTransform", target: actor, sequence: 1, transform });
      expect(result).toMatchObject({ success: true, tickIndex: 0, payload: { effectiveValue: transform } });
      expect(runtime.getWorld().findActor("hero")!.transform.position).toEqual({ x: 7, y: 8, z: 9 });
      expect(result.frameId).toBeGreaterThan(previousFrameId);
      expect(runtime.copySnapshot(snapshot)).toBe(true);
      expect(readSnapshotHeader(snapshot)).toMatchObject({ frameId: result.frameId, tickIndex: 0 });
      expect((await request({ kind: "setTransform", target: actor, sequence: 2,
        transform: { ...transform, rotation: [0, 0, 0, 0] } })).success).toBe(false);
    } finally { runtime.stop(); }
  });

  it("converts world gizmo poses against the current actor and component parent chains", async () => {
    const { runtime, request, actor, component } = await fixture();
    try {
      const world = runtime.getWorld();
      const parent = world.createActor({ classId: "Actor", guid: "parent" }); parent.transform.position.x = 10; parent.transform.scale.x = 2;
      world.spawnActorNow(parent); const hero = world.findActor("hero")!; hero.setVariable("parentId", parent.guid);
      runtime.pause(); const transform = identitySerializedTransform(); transform.position = [18, 0, 0]; transform.scale = [2, 1, 1];
      expect((await request({ kind: "setTransform", target: actor, sequence: 1, transform, space: "world" })).success).toBe(true);
      expect(hero.transform.position.x).toBe(4); expect(hero.transform.scale.x).toBe(1);
      transform.position = [22, 0, 0];
      expect((await request({ kind: "setTransform", target: component, sequence: 1, transform, space: "world" })).success).toBe(true);
      expect(hero.components[0]!.transform.position.x).toBe(2);
    } finally { runtime.stop(); }
  });

  it("keeps a component under a Spring Arm where it is when its own world pose is written back", async () => {
    const box = createMeshComponent("box", "box"); box.parentId = "arm";
    box.transform = { ...identitySerializedTransform(), position: [0, 1, 0] };
    const arm = { id: "arm", classId: "SpringArmComponent", properties: { armLength: 300 }, transform: { ...identitySerializedTransform(), position: [5, 0, 0] as [number, number, number] } };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, sessionGeneration: 4, sessionMode: "simulate", playSceneGuid: "root",
      playScene: { ...createDefaultScene(), actors: [createActor("hero", "Hero", { components: [arm, box] })] } });
    try {
      runtime.realizePlayWorld(); runtime.start(); runtime.pause();
      let requestId = 0;
      const request = (action: RuntimeInspectorAction) => runtime.requestRuntimeInspector({ sessionGeneration: 4, requestId: ++requestId, action });
      const tree = await request({ kind: "identities" });
      const target = (tree.payload?.kind === "identities" ? tree.payload.rows : []).find((row) => row.classId === "MeshComponent")!.identity;
      const selection = await request({ kind: "selection", target });
      if (selection.payload?.kind !== "selection") throw new Error("Expected a selection");
      // Drawn at the arm's socket, behind its pivot.
      expect(selection.payload.worldTransform!.position).toEqual([5, 1, -300]);
      const local = () => { const { x, y, z } = runtime.getWorld().findActor("hero")!.components.find((entry) => entry.classId === "MeshComponent")!.transform.position; return [x, y, z]; };
      expect((await request({ kind: "setTransform", target, sequence: 1, transform: selection.payload.worldTransform!, space: "world" })).success).toBe(true);
      expect(local()).toEqual([0, 1, 0]);
      // Moved 2 units right in the world, it moves 2 units right under the arm.
      expect((await request({ kind: "setTransform", target, sequence: 2, space: "world",
        transform: { ...selection.payload.worldTransform!, position: [7, 1, -300] } })).success).toBe(true);
      expect(local()).toEqual([2, 1, 0]);
    } finally { runtime.stop(); }
  });

  it("teleports actors whose Ragdoll is disabled and restricts them once it is enabled", async () => {
    const { runtime, request, actor } = await fixture();
    try {
      const world = runtime.getWorld(); const hero = world.findActor("hero")!;
      const child = world.createActor({ classId: "Actor", guid: "rider" }); world.spawnActorNow(child); child.setVariable("parentId", hero.guid);
      const ragdolls = [hero, child].map(owner => {
        const ragdoll = world.createComponent({ classId: "RagdollComponent", variables: { enabled: false } });
        owner.attachComponent(ragdoll); return ragdoll;
      });
      runtime.pause(); const transform = identitySerializedTransform(); transform.position = [7, 0, 0];
      expect((await request({ kind: "selection", target: actor })).payload).toMatchObject({ transformCapability: "live" });
      expect((await request({ kind: "setTransform", target: actor, sequence: 1, transform })).success).toBe(true);
      expect(hero.transform.position.x).toBe(7);
      ragdolls[1]!.setVariable("enabled", true);
      transform.position = [9, 0, 0];
      expect((await request({ kind: "setTransform", target: actor, sequence: 2, transform })).success).toBe(false);
      ragdolls[0]!.setVariable("enabled", true);
      expect((await request({ kind: "selection", target: actor })).payload).toMatchObject({ transformCapability: "restart" });
      expect(hero.transform.position.x).toBe(7);
    } finally { runtime.stop(); }
  });

  it("rolls back a transform edit that physics rejects, reports its error, and keeps ticking", async () => {
    const { runtime, commands, request, actor } = await fixture();
    try {
      const world = runtime.getWorld(); const hero = world.findActor("hero")!;
      // An oblique static child: a nonuniform scale on its parent would shear it, which physics rejects.
      const rider = world.createActor({ classId: "Actor", guid: "rider", transform: { position: { x: 0, y: 2, z: 0 },
        rotation: { x: 0, y: 0, z: Math.sin(Math.PI / 8), w: Math.cos(Math.PI / 8) }, scale: { x: 1, y: 1, z: 1 } } });
      rider.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: { motionType: "static" } }));
      rider.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: {
        shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } } } }));
      world.spawnActorNow(rider); rider.setVariable("parentId", hero.guid);
      runtime.getPhysicsSync()!.syncFromWorld(world);
      runtime.pause();

      const transform = identitySerializedTransform(); transform.position = [3, 0, 0]; transform.scale = [2, 1, 1];
      const result = await request({ kind: "setTransform", target: actor, sequence: 1, transform });
      expect(result).toMatchObject({ success: false, reason: "Collider transform contains unsupported shear" });
      expect(hero.transform).toEqual({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });
      expect(runtime.getPhysicsSync()!.getBackend().getBodyTransform("body:rider")!.position).toEqual({ x: 0, y: 2, z: 0 });

      runtime.resume();
      runtime.tick(); runtime.tick();
      expect(world.clock.tickIndex).toBe(2);
      expect(commands.filter(command => command.type === "diagnostic")).toEqual([]);
    } finally { runtime.stop(); }
  });

  it("teleports a paused physics body through its owner and preserves velocity", async () => {
    const { runtime, request, actor } = await fixture();
    try {
      const world = runtime.getWorld(); const body = world.findActor("hero")!;
      body.attachComponent(world.createComponent({ classId: "RigidBodyComponent", variables: {
        motionType: "dynamic", mass: 1, gravityScale: 0, linearDamping: 0,
      } }));
      body.attachComponent(world.createComponent({ classId: "ColliderComponent", variables: {
        shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
      } }));
      const sync = runtime.getPhysicsSync()!; sync.syncFromWorld(world); sync.addImpulse(body.guid, { x: 3, y: 0, z: 0 });
      const velocity = sync.getActorVelocity(body);
      runtime.pause(); const transform = identitySerializedTransform(); transform.position = [7, 0, 0];
      expect((await request({ kind: "setTransform", target: actor, sequence: 1, transform })).success).toBe(true);
      expect(sync.getActorVelocity(body)).toMatchObject({ linear: velocity!.linear, angular: velocity!.angular });
      expect(sync.getActorVelocity(body)!.centerOfMass.x).toBeCloseTo(7);
      expect(sync.getBackend().lineTrace({ x: 7, y: 4, z: 0 }, { x: 7, y: -4, z: 0 }).hit).toBe(true);
      expect(sync.getBackend().lineTrace({ x: 0, y: 4, z: 0 }, { x: 0, y: -4, z: 0 }).hit).toBe(false);
      expect(world.clock.tickIndex).toBe(0);
    } finally { runtime.stop(); }
  });

  it("pages structural identities and values within 64 KiB without polling unselected properties", async () => {
    const { runtime, request, actor } = await fixture();
    try {
      const world = runtime.getWorld();
      world.findActor("hero")!.setVariable("$inventory", Array.from({ length: 10000 }, (_, index) => `item-${index}`));
      for (let index = 0; index < 260; index++) world.spawnActorNow(world.createActor({ guid: `extra-${index}`, classId: "Actor" }));
      const first = await request({ kind: "identities" });
      expect(first.payload?.kind).toBe("identities");
      if (first.payload?.kind !== "identities") throw new Error("identity page missing");
      expect(first.payload.nextCursor).toBeDefined();
      expect(first.payload.rows.length).toBeLessThanOrEqual(128);
      const second = await request({ kind: "identities", cursor: first.payload.nextCursor });
      expect(second.success).toBe(true);
      const value = await request({ kind: "value", target: actor, property: "$inventory" });
      expect(value.truncated).toBe(true);
      expect(value.payload).toMatchObject({ kind: "value", nextOffset: expect.any(Number) });
      expect(new TextEncoder().encode(JSON.stringify(value)).byteLength).toBeLessThanOrEqual(65536);
    } finally { runtime.stop(); }
  });

  it("rejects writes outside Simulation and bounds pending transport without applying partial requests", async () => {
    const { runtime, request, actor } = await fixture("play");
    try { expect((await request(mutation(actor, 1, 99))).success).toBe(false); }
    finally { runtime.stop(); }
    const next = await fixture();
    const pending: Promise<RuntimeInspectorResult>[] = [];
    for (let index = 0; index < 33; index++) pending.push(next.request(mutation(next.actor, index + 1, index)));
    const overflow = await pending[32]!;
    expect(overflow.success).toBe(false);
    next.runtime.stop();
    expect((await next.request(mutation(next.actor, 34, 34))).success).toBe(false);
    await Promise.all(pending);
  });
});
