import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import {
  createActor,
  createDefaultSceneSettings,
  createMeshComponent,
} from "@haptic/core";
import {
  compileGraph,
  type GraphNode,
  type LogicGraph,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";

async function execute(
  source: string,
  twoMeshes = true,
  initial: { materialGuid?: string | null; meshKind?: "box" | "model"; materialSource?: "override" } = {},
) {
  const commands: CommandMessage[] = [];
  const mesh = createMeshComponent("mesh-1", initial.meshKind ?? "box");
  mesh.properties.materialGuid =
    initial.materialGuid === undefined ? "mat-rock" : initial.materialGuid;
  if (initial.materialSource) mesh.properties.materialSource = initial.materialSource;
  const sibling = createMeshComponent("mesh-2", "sphere");
  sibling.properties.materialGuid = "mat-rock";
  const runtime = createInProcessRuntime({
    seed: 1,
    preferSoftwarePhysics: true,
    playScene: {
      name: "Materials",
      viewportMode: "3d",
      settings: createDefaultSceneSettings(),
      folders: [],
      actors: [
        createActor("prop", "Prop", {
          classId: "Hero",
          components: twoMeshes ? [mesh, sibling] : [mesh],
        }),
      ],
    },
    onCommand: (command) => commands.push(command),
  });
  await runtime.loadScripts([
    {
      assetGuid: "hero-script",
      classId: "Hero",
      parentClassId: "Actor",
      source,
      anchors: [],
      entryPoints: [
        { name: "onBeginPlay", event: "onBeginPlay", isAsync: false },
      ],
    },
  ]);
  runtime.realizePlayWorld();
  runtime.stop();
  return commands;
}

describe("runtime material parameters", () => {
  it("reapplies persisted surface overrides after assignment and drops the seed on material replacement", async () => {
    const commands: CommandMessage[] = [];
    const mesh = createMeshComponent("mesh-1", "box");
    mesh.properties.materialGuid = "mat";
    mesh.materialInstance = { materialGuid: "mat", parameters: { Gain: { kind: "float", value: 0.25 } } };
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: { name: "Materials", viewportMode: "3d", folders: [], settings: createDefaultSceneSettings(),
        actors: [createActor("prop", "Prop", { classId: "Hero", components: [mesh] })] },
      materialParameterCatalog: { mat: { domain: "surface", planHash: "mat", parameters: { Gain: { kind: "float", value: 1 } } } },
      onCommand: command => commands.push(command) });
    try {
      await runtime.loadScripts([{ classId: "Hero", parentClassId: "Actor", assetGuid: "hero", anchors: [],
        source: `export function replace(ctx) { const mesh = ctx.getComponentById(ctx.self, "mesh-1");
          ctx.$setVariableOn(mesh, "materialGuid", null); ctx.$setVariableOn(mesh, "materialGuid", "mat"); }`,
        entryPoints: [{ name: "replace", event: "replace", isAsync: false }] }]);
      runtime.realizePlayWorld(); runtime.start();
      const assignment = commands.findIndex(command => command.type === "assignMaterial" && command.materialAssetGuid === "mat");
      expect(assignment).toBeGreaterThanOrEqual(0);
      expect(commands[assignment + 1]).toMatchObject({ type: "setMaterialParameter", componentId: "mesh-1",
        parameterName: "Gain", parameter: { kind: "float", value: 0.25 } });
      commands.length = 0;
      runtime.invokeScriptEvent("Hero", "replace", runtime.getWorld().findActor("prop"));
      expect(commands.filter(command => command.type === "assignMaterial")).toHaveLength(2);
      expect(commands.some(command => command.type === "setMaterialParameter")).toBe(false);
    } finally { runtime.stop(); }
  });
  it("resets a parameter on an actor spawned in the same tick in the order it was told", async () => {
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: { name: "Materials", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors: [createActor("maker", "Maker", { classId: "Maker" })] },
      materialParameterCatalog: { mat: { domain: "surface", planHash: "mat", parameters: { Gain: { kind: "float", value: 1 } } } } });
    const mesh = createMeshComponent("body", "box");
    mesh.properties.materialGuid = "mat";
    try {
      await runtime.loadScripts([
        { classId: "Maker", parentClassId: "Actor", assetGuid: "maker", anchors: [], entryPoints: [{ name: "tick", event: "onTick", isAsync: false }],
          source: `let prop;
export function tick(ctx) {
            const material = () => ctx.$getVariableFrom(ctx.getComponent(prop, "MeshComponent"), "materialObject");
            if (prop) { ctx.$setVariable("gain", ctx.getMaterialFloatParameter(material(), "Gain").value); return; }
            prop = ctx.spawnActor("Prop");
            ctx.setMaterialFloatParameter(material(), "Gain", 0.25);
            ctx.resetMaterialFloatParameter(material(), "Gain");
          }` },
        { classId: "Prop", parentClassId: "Actor", assetGuid: "prop", anchors: [], entryPoints: [], source: "", components: [mesh] },
      ]);
      runtime.realizePlayWorld(); runtime.start();
      runtime.tick(); runtime.tick();
      expect(runtime.getWorld().findActor("maker")!.getVariable("gain")).toBe(1);
    } finally { runtime.stop(); }
  });

  it("sends a parameter write once while the value holds, and again after a change or a new assignment", async () => {
    const commands: CommandMessage[] = [];
    const mesh = createMeshComponent("mesh-1", "box");
    mesh.properties.materialGuid = "mat";
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: { name: "Materials", viewportMode: "3d", folders: [], settings: createDefaultSceneSettings(),
        actors: [createActor("prop", "Prop", { classId: "Hero", components: [mesh] })] },
      materialParameterCatalog: { mat: { domain: "surface", planHash: "mat", parameters: { Gain: { kind: "float", value: 1 }, Tint: { kind: "vec3", value: [1, 1, 1] } } } },
      onCommand: command => commands.push(command) });
    const write = (name: string, value: string) => `export function ${name}(ctx) {
      const material = ctx.$getVariableFrom(ctx.getComponentById(ctx.self, "mesh-1"), "materialObject");
      ${value}
      ctx.log("log", "Gain", String(ctx.getMaterialFloatParameter(material, "Gain").value)); }`;
    try {
      await runtime.loadScripts([{ classId: "Hero", parentClassId: "Actor", assetGuid: "hero", anchors: [],
        source: [
          write("gainDefault", 'ctx.setMaterialFloatParameter(material, "Gain", 1);'),
          write("gainHalf", 'ctx.setMaterialFloatParameter(material, "Gain", 0.5);'),
          write("tint", 'ctx.setMaterialVector3Parameter(material, "Tint", { x: 1, y: 0.5, z: 0 });'),
          'export function reassign(ctx) { const mesh = ctx.getComponentById(ctx.self, "mesh-1"); ctx.$setVariableOn(mesh, "visible", false); ctx.$setVariableOn(mesh, "visible", true); }',
        ].join("\n"),
        entryPoints: ["gainDefault", "gainHalf", "tint", "reassign"].map((name) => ({ name, event: name, isAsync: false })) }]);
      runtime.realizePlayWorld(); runtime.start();
      const prop = runtime.getWorld().findActor("prop")!;
      const sent = (event: string) => {
        const from = commands.length;
        runtime.invokeScriptEvent("Hero", event, prop);
        return commands.slice(from).flatMap((command) => command.type === "setMaterialParameter" ? [[command.parameterName, command.parameter]] : []);
      };
      // The first write of the asset's default still sends it: the renderer makes the component's own instance then.
      expect(sent("gainDefault")).toEqual([["Gain", { kind: "float", value: 1 }]]);
      expect(sent("gainDefault")).toEqual([]);
      expect(sent("gainHalf")).toEqual([["Gain", { kind: "float", value: 0.5 }]]);
      expect(sent("gainHalf")).toEqual([]);
      expect(sent("tint")).toEqual([["Tint", { kind: "vec3", value: [1, 0.5, 0] }]]);
      expect(sent("tint")).toEqual([]);
      // Assigning the material again (a re-sent actor) sends the next write even of a held value.
      sent("reassign");
      expect(sent("gainHalf")).toEqual([["Gain", { kind: "float", value: 0.5 }]]);
      expect(commands.flatMap((command) => command.type === "log" && command.category === "Gain" ? [command.message] : [])).toEqual(["1", "1", "0.5", "0.5", "0.5", "0.5", "0.5"]);
    } finally { runtime.stop(); }
  });
  it("sets, reads and resets Vector2, Vector3 and Vector4 parameters, each through the members of its own width", async () => {
    const commands: CommandMessage[] = [];
    const mesh = createMeshComponent("mesh-1", "box");
    mesh.properties.materialGuid = "mat";
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true,
      playScene: { name: "Materials", viewportMode: "3d", folders: [], settings: createDefaultSceneSettings(),
        actors: [createActor("prop", "Prop", { classId: "Hero", components: [mesh] })] },
      materialParameterCatalog: { mat: { domain: "surface", planHash: "mat", parameters: {
        Tiling: { kind: "vec2", value: [1, 1] },
        Glow: { kind: "vec3", value: [0, 0, 0] },
        Rect: { kind: "vec4", value: [0, 0, 1, 1] },
      } } },
      onCommand: command => commands.push(command) });
    try {
      await runtime.loadScripts([{ classId: "Hero", parentClassId: "Actor", assetGuid: "hero", anchors: [],
        source: `export function onBeginPlay(ctx) {
          const mesh = ctx.getComponentById(ctx.self, "mesh-1");
          const material = ctx.$getVariableFrom(mesh, "materialObject");
          ctx.setMaterialVector2Parameter(material, "Tiling", { x: 2, y: 3 });
          ctx.setMaterialVector3Parameter(material, "Glow", { x: 1, y: 0.5, z: 0.25 });
          ctx.setMaterialVector3Parameter(material, "Glow", { x: 1, y: NaN, z: 0 });
          ctx.setMaterialVector4Parameter(material, "Rect", { x: 0.25, y: 0.5, z: 0.75, w: 2 });
          // A value of another width than the member's has a component missing, and is not written.
          ctx.setMaterialVector4Parameter(material, "Rect", { x: 9, y: 9, z: 9 });
          ctx.log("log", "M", JSON.stringify([ctx.getMaterialVector2Parameter(material, "Tiling"),
            ctx.getMaterialVector3Parameter(material, "Glow"), ctx.getMaterialVector4Parameter(material, "Rect"),
            ctx.getMaterialVector3Parameter(material, "Tiling"), ctx.getMaterialVector4Parameter(material, "Missing")]));
          ctx.log("log", "M", JSON.stringify([ctx.resetMaterialVector2Parameter(material, "Tiling"),
            ctx.resetMaterialVector3Parameter(material, "Tiling"), ctx.resetMaterialVector4Parameter(material, "Rect")]));
        }`,
        entryPoints: [{ name: "onBeginPlay", event: "onBeginPlay", isAsync: false }] }]);
      runtime.realizePlayWorld(); runtime.start();
      expect(commands.filter((command) => command.type === "setMaterialParameter").map((command) =>
        command.type === "setMaterialParameter" && [command.parameterName, command.parameter])).toEqual([
        ["Tiling", { kind: "vec2", value: [2, 3] }],
        ["Glow", { kind: "vec3", value: [1, 0.5, 0.25] }],
        ["Rect", { kind: "vec4", value: [0.25, 0.5, 0.75, 2] }],
        ["Tiling", { kind: "vec2", value: [1, 1] }],
        ["Rect", { kind: "vec4", value: [0, 0, 1, 1] }],
      ]);
      expect(commands.flatMap((command) => command.type === "log" && command.category === "M" ? [command.message] : [])).toEqual([
        JSON.stringify([{ found: true, value: { x: 2, y: 3 } }, { found: true, value: { x: 1, y: 0.5, z: 0.25 } },
          { found: true, value: { x: 0.25, y: 0.5, z: 0.75, w: 2 } },
          // A Vector2 parameter is not found by the Vector3 member, and the Vector3 reset leaves it alone.
          { found: false, value: { x: 0, y: 0, z: 0 } }, { found: false, value: { x: 0, y: 0, z: 0, w: 0 } }]),
        "[true,false,true]",
      ]);
    } finally { runtime.stop(); }
  });

  it("emits an authored model None assignment when starting Play before any override was bound", async () => {
    const commands = await execute("export function onBeginPlay() {}", false, {
      meshKind: "model", materialGuid: null, materialSource: "override",
    });
    expect(commands.filter((command) => command.type === "assignMaterial")).toEqual([
      expect.objectContaining({ componentId: "mesh-1", materialAssetGuid: null }),
    ]);
  });

  it("emits a clear between assignments so returning to the same material resets private parameters", async () => {
    const commands = await execute(
      `export function onBeginPlay(ctx) {
      const mesh = ctx.getComponentById(ctx.self, "mesh-1");
      const material = ctx.$getVariableFrom(mesh, "materialObject");
      ctx.setMaterialFloatParameter(material, "Roughness", 0.2);
      ctx.$setVariableOn(mesh, "materialGuid", null);
      ctx.$setVariableOn(mesh, "materialGuid", "mat-rock");
      ctx.setMaterialFloatParameter(material, "Roughness", 0.9);
      const replacement = ctx.$getVariableFrom(mesh, "materialObject");
      ctx.setMaterialFloatParameter(replacement, "Roughness", 0.4);
    }`,
      false,
    );
    expect(commands.filter((command) => command.type === "diagnostic")).toEqual(
      [],
    );
    expect(
      commands
        .filter(
          (command) =>
            command.type === "assignMaterial" ||
            command.type === "setMaterialParameter",
        )
        .map((command) =>
          command.type === "assignMaterial"
            ? [command.type, command.componentId, command.materialAssetGuid]
            : [command.type, command.componentId, command.parameter],
        ),
    ).toEqual([
      ["assignMaterial", "mesh-1", "mat-rock"],
      ["setMaterialParameter", "mesh-1", { kind: "float", value: 0.2 }],
      ["assignMaterial", "mesh-1", null],
      ["assignMaterial", "mesh-1", "mat-rock"],
      ["setMaterialParameter", "mesh-1", { kind: "float", value: 0.4 }],
    ]);
  });

  it("leaves authored model slots untouched when the component never had a material override", async () => {
    const commands = await execute(
      `export function onBeginPlay(ctx) {
      const mesh = ctx.getComponentById(ctx.self, "mesh-1");
      ctx.$setVariableOn(mesh, "materialGuid", null);
    }`,
      false,
      { materialGuid: null, meshKind: "model" },
    );
    expect(commands.filter((command) => command.type === "diagnostic")).toEqual(
      [],
    );
    expect(commands.filter((command) => command.type === "assignMaterial")).toEqual(
      [],
    );
  });

  it("keeps actual component identity while its actor switches between single and multiple visuals", async () => {
    const commands = await execute(
      `export function onBeginPlay(ctx) {
      const mesh = ctx.getComponentById(ctx.self, "mesh-1");
      const material = ctx.$getVariableFrom(mesh, "materialObject");
      ctx.setMaterialFloatParameter(material, "Roughness", 0.2);
      const extra = ctx.addComponent(ctx.self, "MeshComponent");
      ctx.$setVariableOn(extra, "meshKind", "box");
      ctx.setMaterialFloatParameter(material, "Roughness", 0.3);
      extra.destroyed = true;
      ctx.$setVariableOn(mesh, "meshKind", "sphere");
      ctx.setMaterialFloatParameter(material, "Roughness", 0.4);
    }`,
      false,
    );
    expect(commands.filter((command) => command.type === "diagnostic")).toEqual(
      [],
    );
    const assignments = commands.filter(
      (command): command is Extract<CommandMessage, { type: "assignMesh" }> =>
        command.type === "assignMesh" && command.actorGuid === "prop",
    );
    expect(assignments[0]).toMatchObject({ primaryComponentId: "mesh-1" });
    expect(assignments.some((command) => command.parts?.length === 2)).toBe(
      true,
    );
    expect(assignments.at(-1)).toMatchObject({ primaryComponentId: "mesh-1" });
    expect(assignments.at(-1)?.parts).toBeUndefined();
    expect(
      commands
        .filter((command) => command.type === "setMaterialParameter")
        .map((command) => command.componentId),
    ).toEqual(["mesh-1", "mesh-1", "mesh-1"]);
    expect(
      commands
        .filter((command) => command.type === "assignMaterial")
        .every((command) => command.componentId === "mesh-1"),
    ).toBe(true);
  });

  it("compiles typed setters with literal names and executes their Then chain on the selected mesh", async () => {
    const registry = createDefaultNodeRegistry();
    const node = (
      id: string,
      typeId: string,
      properties: Record<string, unknown> = {},
    ): GraphNode => {
      const definition = registry.get(typeId);
      expect(definition, typeId).toBeDefined();
      return {
        id,
        typeId,
        position: { x: 0, y: 0 },
        properties,
        pins: definition!.pins(properties),
      };
    };
    const nodes = [
      node("begin", "flow.event.beginPlay"),
      node("mesh", "component.getNamed", {
        componentClassId: "MeshComponent",
        implicitSelf: true,
      }),
      node("material", "variables.get", {
        variableName: "Material Object",
        propertyKey: "materialObject",
        typeId: "object",
        typeClassId: "MaterialObject",
        classId: "MeshComponent",
      }),
      node("float", "material.setFloatParameter", {
        "default:name": "Roughness",
        "default:value": 0.4,
      }),
      node("color", "material.setColorParameter", {
        "default:name": "Tint",
        "default:value": { x: 0.1, y: 0.2, z: 0.3, w: 0.5 },
      }),
      node("texture", "material.setTextureParameter", {
        "default:name": "Diffuse",
        "default:value": "texture-brick",
      }),
    ];
    const graph: LogicGraph = {
      id: "material-test",
      kind: "event",
      nodes,
      edges: [
        {
          id: "m",
          sourceNodeId: "mesh",
          sourcePinId: "out",
          targetNodeId: "material",
          targetPinId: "target",
        },
        ...["float", "color", "texture"].flatMap((id, index, ids) => [
          {
            id: `exec-${id}`,
            sourceNodeId: index === 0 ? "begin" : ids[index - 1]!,
            sourcePinId: "execOut",
            targetNodeId: id,
            targetPinId: "execIn",
          },
          {
            id: `target-${id}`,
            sourceNodeId: "material",
            sourcePinId: "value",
            targetNodeId: id,
            targetPinId: "material",
          },
        ]),
      ],
    };
    expect(nodes[3]!.pins.find((pin) => pin.id === "value")?.type).toEqual({
      kind: "float",
    });
    expect(nodes[4]!.pins.find((pin) => pin.id === "value")?.type).toEqual({
      kind: "color",
    });
    expect(nodes[5]!.pins.find((pin) => pin.id === "value")?.type).toEqual({
      kind: "assetRef",
      assetType: "Texture",
    });
    const commands = await execute(
      compileGraph(graph, { assetGuid: "hero-script", registry }).source,
    );
    expect(commands.filter((command) => command.type === "diagnostic")).toEqual(
      [],
    );
    expect(
      commands.filter((command) => command.type === "setMaterialParameter"),
    ).toEqual([
      {
        type: "setMaterialParameter",
        slotId: 0,
        componentId: "mesh-1",
        materialAssetGuid: "mat-rock",
        parameterName: "Roughness",
        parameter: { kind: "float", value: 0.4 },
      },
      {
        type: "setMaterialParameter",
        slotId: 0,
        componentId: "mesh-1",
        materialAssetGuid: "mat-rock",
        parameterName: "Tint",
        parameter: { kind: "color", value: [0.1, 0.2, 0.3, 0.5] },
      },
      {
        type: "setMaterialParameter",
        slotId: 0,
        componentId: "mesh-1",
        materialAssetGuid: "mat-rock",
        parameterName: "Diffuse",
        parameter: { kind: "texture", textureAssetGuid: "texture-brick" },
      },
    ]);
  });

  it("rejects invalid values, missing names, stale references, and destroyed targets", async () => {
    const commands = await execute(
      `export function onBeginPlay(ctx) {
      const mesh = ctx.getComponentById(ctx.self, "mesh-1");
      const material = ctx.$getVariableFrom(mesh, "materialObject");
      ctx.setMaterialFloatParameter(material, "", 1);
      ctx.setMaterialFloatParameter(material, "Bad", NaN);
      ctx.setMaterialColorParameter(material, "Bad", {x:0,y:1,z:2,w:Infinity});
      ctx.setMaterialTextureParameter(material, "Bad", {});
      ctx.setMaterialFloatParameter(null, "Bad", 1);
      ctx.setMaterialFloatParameter(mesh, "Bad", 1);
      ctx.setMaterialTextureParameter(material, "Diffuse", null);
      ctx.$setVariableOn(mesh, "materialGuid", "mat-other");
      ctx.setMaterialFloatParameter(material, "Stale", 1);
      const replacement = ctx.$getVariableFrom(mesh, "materialObject");
      ctx.self.destroyed = true;
      ctx.setMaterialFloatParameter(replacement, "Destroyed", 1);
    }`,
      false,
    );
    expect(commands.filter((command) => command.type === "diagnostic")).toEqual(
      [],
    );
    expect(
      commands.filter((command) => command.type === "setMaterialParameter"),
    ).toEqual([
      {
        type: "setMaterialParameter",
        slotId: 0,
        componentId: "mesh-1",
        materialAssetGuid: "mat-rock",
        parameterName: "Diffuse",
        parameter: { kind: "texture", textureAssetGuid: null },
      },
    ]);
  });
});
