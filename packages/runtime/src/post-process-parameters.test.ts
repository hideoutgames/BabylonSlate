import { describe, expect, it } from "vitest";
import {
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  createMeshComponent,
  type MaterialParameterCatalog,
} from "@haptic/core";
import {
  type CommandMessage,
  isPlayEngineCommandType,
} from "@haptic/bridge";
import {
  compileGraph,
  type GraphNode,
  type LogicGraph,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { runtimeOptionsFromLoadControl } from "./play-load";

const catalog: MaterialParameterCatalog = {
  post: {
    domain: "postProcess",
    planHash: "lowered-post",
    parameters: {
      Gain: { kind: "float", value: 0.5 },
      Tint: { kind: "color", value: [1, 1, 1, 1] },
      Image: { kind: "texture", textureAssetGuid: "default-image" },
    },
  },
  surface: { domain: "surface", planHash: "lowered-surface", parameters: {} },
};
function documents() {
  const scene = createDefaultScene();
  scene.actors = [createActor("hero", "Hero", { classId: "Hero" })];
  scene.settings.postProcessStack = [
    {
      id: "first",
      materialGuid: "post",
      enabled: true,
      parameters: {
        Gain: { kind: "float", value: 0.25 },
        Tint: { kind: "color", value: [0.3, 0.4, 0.5, 0.6] },
        Image: { kind: "texture", textureAssetGuid: "saved-image" },
      },
    },
    { id: "second", materialGuid: "post", enabled: true },
    { id: "disabled", materialGuid: "post", enabled: false },
    { id: "wrong-domain", materialGuid: "surface", enabled: true },
  ];
  const layer = createDefaultSceneLayer();
  // The Project Settings Scene Layer post-processing every layer shares.
  const layerPasses = structuredClone(scene.settings.postProcessStack);
  return { scene, layer, layerPasses };
}
function writes(commands: CommandMessage[]) {
  return commands.filter(
    (command) => command.type === "setPostProcessMaterialParameter",
  );
}

it("compiles Scene entry lookup, typed reads, shared setters and authored reset into bridge commands", async () => {
  const registry = createDefaultNodeRegistry();
  const nodes: GraphNode[] = [];
  const edges: LogicGraph["edges"] = [];
  const node = (
    id: string,
    typeId: string,
    properties: Record<string, unknown> = {},
  ) => {
    nodes.push({
      id,
      typeId,
      position: { x: 0, y: 0 },
      properties,
      pins: registry.get(typeId)!.pins(properties),
    });
  };
  const edge = (
    sourceNodeId: string,
    sourcePinId: string,
    targetNodeId: string,
    targetPinId: string,
  ) =>
    edges.push({
      id: `edge-${edges.length}`,
      sourceNodeId,
      sourcePinId,
      targetNodeId,
      targetPinId,
    });
  node("begin", "flow.event.beginPlay");
  node("scene", "gameInstance.getSceneReference");
  for (const id of ["first", "second", "disabled"]) {
    node(id, "material.getPostProcessEntry", { "default:entryId": id });
    edge("scene", "scene", id, "owner");
  }
  let previous = "begin";
  for (const [id, type, target, value, read] of [
    ["write", "setFloat", "first", 0.75, false],
    ["copy", "setFloat", "second", undefined, true],
    ["reset", "resetFloat", "first", undefined, false],
    ["disabled-copy", "setFloat", "disabled", undefined, true],
  ] as const) {
    node(id, `material.${type}Parameter`, {
      "default:name": "Gain",
      ...(value === undefined ? {} : { "default:value": value }),
    });
    edge(previous, "execOut", id, "execIn");
    edge(target, "material", id, "material");
    previous = id;
    if (read) {
      node(`read-${id}`, "material.getFloatParameter", {
        "default:name": "Gain",
      });
      edge("first", "material", `read-${id}`, "material");
      edge(`read-${id}`, "value", id, "value");
    }
  }
  const compiled = compileGraph(
    { id: "entry-graph", kind: "event", nodes, edges },
    { assetGuid: "hero", registry },
  );
  const { scene } = documents();
  const before = structuredClone(scene);
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1,
    preferSoftwarePhysics: true,
    playScene: scene,
    playSceneGuid: "world",
    materialParameterCatalog: catalog,
    materialTextureAssetGuids: ["default-image", "saved-image"],
    onCommand: (command) => commands.push(command),
  });
  try {
    await runtime.loadScripts([
      {
        ...compiled,
        assetGuid: "hero",
        classId: "Hero",
        parentClassId: "Actor",
      },
    ]);
    runtime.realizePlayWorld();
    expect(commands.filter((command) => command.type === "diagnostic")).toEqual(
      [],
    );
    expect(
      writes(commands).map((command) => [command.entryId, command.parameter]),
    ).toEqual([
      ["first", { kind: "float", value: 0.75 }],
      ["second", { kind: "float", value: 0.75 }],
      ["first", { kind: "float", value: 0.25 }],
      ["disabled", { kind: "float", value: 0.25 }],
    ]);
    expect(
      writes(commands).every(
        (command) =>
          isPlayEngineCommandType(command.type) &&
          command.owner.kind === "scene" &&
          command.owner.sceneAssetGuid === "world" &&
          command.owner.sceneLoadId === 1,
      ),
    ).toBe(true);
    expect(scene).toEqual(before);
  } finally {
    runtime.stop();
  }
});

describe("Post-Process owner reads and resets", () => {
  it("rejects wrong domains/types/assets and preserves copied per-entry defaults", async () => {
    const { scene } = documents();
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      preferSoftwarePhysics: true,
      ...runtimeOptionsFromLoadControl({
        type: "load",
        sceneAssetGuid: "world",
        scene,
        materialParameterCatalog: structuredClone(catalog),
        materialTextureAssetGuids: [
          "default-image",
          "saved-image",
          "new-image",
        ],
      }),
      cooperativeSceneLoading: false, deferSceneModelsReady: false, deferSceneLoadingPaint: false,
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([
        {
          assetGuid: "hero",
          classId: "Hero",
          parentClassId: "Actor",
          anchors: [],
          entryPoints: [
            { name: "onBeginPlay", event: "onBeginPlay", isAsync: false },
          ],
          source: `export function onBeginPlay(ctx) {
          const owner = ctx.getSceneReference();
          const first = ctx.getPostProcessEntry(owner, "first"); const second = ctx.getPostProcessEntry(owner, "second");
          ctx.self.setVariable("identity", first === ctx.getPostProcessEntry(owner, "first"));
          ctx.self.setVariable("wrong", ctx.getPostProcessEntry(owner, "wrong-domain"));
          ctx.setMaterialColorParameter(first, "Tint", {x:0.1,y:0.2,z:0.3,w:0.4});
          const color = ctx.getMaterialColorParameter(first, "Tint"); color.value.x = 9;
          ctx.self.setVariable("color", ctx.getMaterialColorParameter(first, "Tint"));
          ctx.self.setVariable("sibling", ctx.getMaterialColorParameter(second, "Tint"));
          ctx.setMaterialTextureParameter(first, "Image", "new-image");
          ctx.setMaterialTextureParameter(first, "Image", "material-guid");
          ctx.setMaterialFloatParameter(first, "Image", 1);
          ctx.setMaterialFloatParameter(first, "Missing", 1);
          ctx.self.setVariable("image", ctx.getMaterialTextureParameter(first, "Image"));
          ctx.self.setVariable("reset", ctx.resetMaterialTextureParameter(first, "Image"));
          ctx.self.setVariable("saved", ctx.getMaterialTextureParameter(first, "Image"));
          ctx.setMaterialTextureParameter(second, "Image", null);
          ctx.self.setVariable("empty", ctx.getMaterialTextureParameter(second, "Image"));
          ctx.resetMaterialTextureParameter(second, "Image");
          ctx.self.setVariable("default", ctx.getMaterialTextureParameter(second, "Image"));
          ctx.self.setVariable("wrongType", ctx.getMaterialFloatParameter(first, "Tint"));
          ctx.self.setVariable("wrongReset", ctx.resetMaterialFloatParameter(first, "Tint"));
          ctx.self.setVariable("colorReset", ctx.resetMaterialColorParameter(first, "Tint"));
          ctx.self.setVariable("savedColor", ctx.getMaterialColorParameter(first, "Tint"));
        }`,
        },
      ]);
      runtime.realizePlayWorld();
      const actor = runtime.getWorld().getActors()[0]!;
      expect(actor.getVariable("identity")).toBe(true);
      expect(actor.getVariable("wrong")).toBeNull();
      expect(actor.getVariable("color")).toEqual({
        found: true,
        value: { x: 0.1, y: 0.2, z: 0.3, w: 0.4 },
      });
      expect(actor.getVariable("sibling")).toEqual({
        found: true,
        value: { x: 1, y: 1, z: 1, w: 1 },
      });
      expect(actor.getVariable("image")).toEqual({
        found: true,
        value: "new-image",
      });
      expect(actor.getVariable("reset")).toBe(true);
      expect(actor.getVariable("saved")).toEqual({
        found: true,
        value: "saved-image",
      });
      expect(actor.getVariable("empty")).toEqual({ found: true, value: null });
      expect(actor.getVariable("default")).toEqual({
        found: true,
        value: "default-image",
      });
      expect(actor.getVariable("wrongType")).toEqual({
        found: false,
        value: 0,
      });
      expect(actor.getVariable("wrongReset")).toBe(false);
      expect(actor.getVariable("colorReset")).toBe(true);
      expect(actor.getVariable("savedColor")).toEqual({
        found: true,
        value: { x: 0.3, y: 0.4, z: 0.5, w: 0.6 },
      });
      expect(writes(commands)).toHaveLength(6);
      expect(
        commands.filter((command) => command.type === "diagnostic"),
      ).toEqual([]);
    } finally {
      runtime.stop();
    }
  });

  it("requires ready Scene and Layer owners, invalidates Scene handles across same-asset reload, and keeps Scene Layer handles past layer removal", async () => {
    const { scene, layer, layerPasses } = documents();
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: scene,
      playSceneGuid: "world",
      sceneLibrary: { world: scene },
      sceneLayerLibrary: { overlay: layer },
      sceneLayerPostProcessStack: layerPasses,
      deferSceneModelsReady: true,
      materialParameterCatalog: catalog,
      materialTextureAssetGuids: ["default-image", "saved-image"],
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([
        {
          assetGuid: "caller",
          classId: "Caller",
          parentClassId: "GameInstance",
          anchors: [],
          entryPoints: [{ name: "probe", event: "probe", isAsync: false }],
          source: `export function probe(ctx) {
          const handle = ctx.args.handle ?? ctx.getPostProcessEntry(ctx.args.owner, "first");
          ctx.self.setVariable("handle", handle);
          ctx.self.setVariable("read", ctx.getMaterialFloatParameter(handle, "Gain"));
          ctx.setMaterialFloatParameter(handle, "Gain", 0.8);
        }`,
        },
      ]);
      runtime.realizePlayWorld();
      const world = runtime.getWorld();
      const gi = world.gameInstance!;
      const probe = (args: Record<string, unknown>) =>
        runtime.invokeScriptEvent("Caller", "probe", gi, args);
      probe({ owner: world.currentScene });
      expect(gi.getVariable("handle")).toBeNull();
      expect(writes(commands)).toHaveLength(0);
      runtime.notifySceneModelsReady("world", 1);
      probe({ owner: world.currentScene });
      const old = gi.getVariable("handle");
      expect(old).not.toBeNull();
      expect(writes(commands).at(-1)?.owner).toEqual({
        kind: "scene",
        sceneAssetGuid: "world",
        sceneLoadId: 1,
      });
      const overlay = runtime.createSceneLayer("overlay")!;
      probe({ owner: overlay });
      expect(gi.getVariable("handle")).toBeNull();
      runtime.notifySceneLayerReady(overlay.guid, 1);
      probe({ owner: overlay });
      // A ready layer names the passes every layer shares; the write names only that stack.
      const layersHandle = gi.getVariable("handle");
      expect(layersHandle).not.toBeNull();
      expect(writes(commands).at(-1)?.owner).toEqual({ kind: "sceneLayers" });
      expect(gi.getVariable("read")).toEqual({ found: true, value: 0.25 });
      runtime.removeSceneLayer(overlay.guid);
      // The Scene Layer post-processing belongs to the session: its pass outlives the layer that named it.
      probe({ handle: layersHandle });
      expect(writes(commands).at(-1)?.owner).toEqual({ kind: "sceneLayers" });
      expect(gi.getVariable("read")).toEqual({ found: true, value: 0.8 });
      const count = writes(commands).length;
      runtime.executeConsoleCommand("changescene world");
      runtime.notifySceneModelsReady("world", 2);
      probe({ handle: old });
      expect(writes(commands)).toHaveLength(count);
      probe({ owner: world.currentScene });
      expect(gi.getVariable("handle")).not.toBe(old);
      expect(writes(commands).at(-1)?.owner).toEqual({
        kind: "scene",
        sceneAssetGuid: "world",
        sceneLoadId: 2,
      });
      runtime.stop();
      const stoppedCount = writes(commands).length;
      probe({ owner: world.currentScene });
      expect(writes(commands)).toHaveLength(stoppedCount);
    } finally {
      runtime.stop();
    }
  });
});

it.each([false, true])(
  "admits a valid replacement for an unavailable default only with parameter metadata (%s)",
  async (metadata) => {
    const { scene } = documents();
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: scene,
      playSceneGuid: "world",
      ...(metadata
        ? {
            materialParameterCatalog: {
              post: {
                domain: "postProcess" as const,
                planHash: "missing-default",
                parameters: {
                  Image: {
                    kind: "texture" as const,
                    textureAssetGuid: "unavailable",
                  },
                },
              },
            },
          }
        : {}),
      materialTextureAssetGuids: ["new-image"],
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([
        {
          assetGuid: "hero",
          classId: "Hero",
          parentClassId: "Actor",
          anchors: [],
          entryPoints: [
            { name: "onBeginPlay", event: "onBeginPlay", isAsync: false },
          ],
          source: `export function onBeginPlay(ctx) {
        const material = ctx.getPostProcessEntry(ctx.getSceneReference(), "first");
        ctx.self.setVariable("before", ctx.getMaterialTextureParameter(material, "Image"));
        ctx.setMaterialTextureParameter(material, "Image", "new-image");
        ctx.self.setVariable("reset", ctx.resetMaterialTextureParameter(material, "Image"));
        ctx.self.setVariable("after", ctx.getMaterialTextureParameter(material, "Image"));
      }`,
        },
      ]);
      runtime.realizePlayWorld();
      const actor = runtime.getWorld().getActors()[0]!;
      expect(actor.getVariable("before")).toEqual({
        found: false,
        value: null,
      });
      expect(actor.getVariable("reset")).toBe(false);
      expect(actor.getVariable("after")).toEqual(
        metadata
          ? { found: true, value: "new-image" }
          : { found: false, value: null },
      );
      expect(writes(commands)).toHaveLength(metadata ? 1 : 0);
      expect(
        commands.filter((command) => command.type === "diagnostic"),
      ).toEqual([]);
    } finally {
      runtime.stop();
    }
  },
);

it("retains the mesh MaterialObject API for catalog-backed typed reads and compiled-default reset", async () => {
  const scene = createDefaultScene();
  const mesh = createMeshComponent("mesh", "box");
  mesh.properties.materialGuid = "surface";
  scene.actors = [
    createActor("hero", "Hero", { classId: "Hero", components: [mesh] }),
  ];
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1,
    preferSoftwarePhysics: true,
    playScene: scene,
    materialParameterCatalog: {
      surface: {
        domain: "surface",
        planHash: "surface-plan",
        parameters: { Gain: { kind: "float", value: 0.5 } },
      },
    },
    onCommand: (command) => commands.push(command),
  });
  try {
    await runtime.loadScripts([
      {
        assetGuid: "hero",
        classId: "Hero",
        parentClassId: "Actor",
        anchors: [],
        entryPoints: [
          { name: "onBeginPlay", event: "onBeginPlay", isAsync: false },
        ],
        source: `export function onBeginPlay(ctx) {
        const component = ctx.getComponentById(ctx.self, "mesh");
        const material = ctx.$getVariableFrom(component, "materialObject");
        ctx.setMaterialFloatParameter(material, "Gain", 0.2);
        ctx.self.setVariable("read", ctx.getMaterialFloatParameter(material, "Gain"));
        ctx.self.setVariable("reset", ctx.resetMaterialFloatParameter(material, "Gain"));
        ctx.self.setVariable("default", ctx.getMaterialFloatParameter(material, "Gain"));
      }`,
      },
    ]);
    runtime.realizePlayWorld();
    const actor = runtime.getWorld().getActors()[0]!;
    expect(actor.getVariable("read")).toEqual({ found: true, value: 0.2 });
    expect(actor.getVariable("reset")).toBe(true);
    expect(actor.getVariable("default")).toEqual({ found: true, value: 0.5 });
    expect(
      commands
        .filter((command) => command.type === "setMaterialParameter")
        .map((command) => [command.componentId, command.parameter]),
    ).toEqual([
      ["mesh", { kind: "float", value: 0.2 }],
      ["mesh", { kind: "float", value: 0.5 }],
    ]);
    expect(commands.filter((command) => command.type === "diagnostic")).toEqual(
      [],
    );
    expect(mesh.properties.materialGuid).toBe("surface");
  } finally {
    runtime.stop();
  }
});

describe("Material Instance nodes", () => {
  const instanceCatalog: MaterialParameterCatalog = {
    surface: { domain: "surface", planHash: "root", parameters: { Gain: { kind: "float", value: 0.5 } } },
    inst: { domain: "surface", planHash: "root", parameters: { Gain: { kind: "float", value: 0.9 } } },
  };
  function meshScene() {
    const scene = createDefaultScene();
    const mesh = createMeshComponent("mesh", "box");
    mesh.properties.materialGuid = "surface";
    scene.actors = [createActor("hero", "Hero", { classId: "Hero", components: [mesh] })];
    return scene;
  }

  it("compiles Set Material Instance into a mesh material swap that returns the new Material Object", async () => {
    const registry = createDefaultNodeRegistry();
    const node = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode =>
      ({ id, typeId, position: { x: 0, y: 0 }, properties, pins: registry.get(typeId)!.pins(properties) });
    const edge = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string, index: number) =>
      ({ id: `edge-${index}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
    const compiled = compileGraph({
      id: "entry-graph",
      kind: "event",
      nodes: [
        node("begin", "flow.event.beginPlay"),
        node("mesh", "component.getNamed", { componentClassId: "MeshComponent", implicitSelf: true }),
        node("swap", "material.setMaterialInstance", { "default:instance": "inst" }),
        node("set", "material.setFloatParameter", { "default:name": "Gain", "default:value": 0.1 }),
      ],
      edges: [
        edge("begin", "execOut", "swap", "execIn", 0),
        edge("mesh", "out", "swap", "target", 1),
        edge("swap", "execOut", "set", "execIn", 2),
        edge("swap", "material", "set", "material", 3),
      ],
    }, { assetGuid: "hero", registry });
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: meshScene(),
      materialParameterCatalog: instanceCatalog,
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([{ ...compiled, assetGuid: "hero", classId: "Hero", parentClassId: "Actor" }]);
      runtime.realizePlayWorld();
      // The material swap is latent; observe its graph continuation's final
      // bridge command before checking the returned Material Object.
      await expect.poll(() => commands.filter((command) => command.type === "setMaterialParameter").map((command) => command.parameter))
        .toEqual([{ kind: "float", value: 0.1 }]);
      const component = runtime.getWorld().getActors()[0]!.components[0]!;
      expect(component.getVariable("materialGuid")).toBe("inst");
      expect(commands.filter((command) => command.type === "diagnostic")).toEqual([]);
    } finally {
      runtime.stop();
    }
  });

  it("keeps runtime values when the current asset is applied again and reports the rendered asset", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: meshScene(),
      materialParameterCatalog: instanceCatalog,
      onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([{
        assetGuid: "hero",
        classId: "Hero",
        parentClassId: "Actor",
        anchors: [],
        entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
        source: `export function onBeginPlay(ctx) {
        const component = ctx.getComponentById(ctx.self, "mesh");
        const material = ctx.setMeshMaterial(component, "inst");
        ctx.self.setVariable("default", ctx.getMaterialFloatParameter(material, "Gain"));
        ctx.setMaterialFloatParameter(material, "Gain", 0.2);
        const again = ctx.setMeshMaterial(component, "inst");
        ctx.self.setVariable("same", again === material);
        ctx.self.setVariable("kept", ctx.getMaterialFloatParameter(again, "Gain"));
        ctx.self.setVariable("asset", ctx.getMaterialAsset(again));
        ctx.self.setVariable("notMesh", ctx.setMeshMaterial(null, "inst"));
      }`,
      }]);
      runtime.realizePlayWorld();
      const actor = runtime.getWorld().getActors()[0]!;
      expect(actor.getVariable("default")).toEqual({ found: true, value: 0.9 });
      expect(actor.getVariable("same")).toBe(true);
      expect(actor.getVariable("kept")).toEqual({ found: true, value: 0.2 });
      expect(actor.getVariable("asset")).toBe("inst");
      expect(actor.getVariable("notMesh")).toBeNull();
    } finally {
      runtime.stop();
    }
  });
});
