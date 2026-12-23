import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import {
  SNAPSHOT_FLAG_VISIBLE,
  readSnapshotHeader,
  snapshotFloatCount,
} from "@haptic/bridge";
import { readActorSlot } from "@haptic/bridge/read-actor-slot";
import {
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  createDefaultSceneSettings,
  createMeshComponent,
  createSkyboxComponent,
  createText2DComponent,
  createText3DComponent,
  type SerializedScene,
} from "@haptic/core";
import {
  compileGraph,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { createRuntimeFromLoad, runtimeOptionsFromLoadControl, type PlayLoadControl } from "./play-load";
import type { CompiledScript } from "./script-host";

/** A worker `load` on the immediate in-process harness: no host paints Loading UI or acknowledges model readiness. */
function immediateRuntimeFromLoad(msg: PlayLoadControl, onCommand: (command: CommandMessage) => void) {
  return createInProcessRuntime({ ...runtimeOptionsFromLoadControl(msg), deferSceneModelsReady: false, deferSceneLoadingPaint: false, onCommand });
}

function fallingBoxScene(): SerializedScene {
  return {
    name: "Fall",
    viewportMode: "3d",
    settings: createDefaultSceneSettings("3d"),
    folders: [],
    actors: [
      createActor("dynamic-box", "Box", {
        transform: {
          position: [0, 5, 0],
          rotation: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
        components: [
          createMeshComponent("mesh-dynamic", "box"),
          {
            id: "rb-dynamic",
            classId: "RigidBodyComponent",
            properties: { motionType: "dynamic", mass: 1, gravityScale: 1 },
          },
          {
            id: "col-dynamic",
            classId: "ColliderComponent",
            properties: {
              shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
            },
          },
        ],
      }),
      createActor("ground", "Ground", {
        transform: {
          position: [0, 0, 0],
          rotation: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
        components: [
          createMeshComponent("mesh-ground", "ground"),
          {
            id: "rb-ground",
            classId: "RigidBodyComponent",
            properties: { motionType: "static", mass: 0, gravityScale: 0 },
          },
          {
            id: "col-ground",
            classId: "ColliderComponent",
            properties: {
              shape: { kind: "box", halfExtents: { x: 5, y: 0.5, z: 5 } },
            },
          },
        ],
      }),
    ],
  };
}

function cameraPossessScene(attemptPossessViewTarget: boolean): SerializedScene {
  return {
    name: "Possess",
    viewportMode: "3d",
    settings: createDefaultSceneSettings(),
    folders: [],
    actors: [
      createActor("cam", "Camera", {
        components: [
          {
            id: "cam-comp",
            classId: "CameraComponent",
            properties: { projectionMode: "perspective", attemptPossessViewTarget },
          },
        ],
      }),
    ],
  };
}

function node(
  registry: NodeRegistry,
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node definition ${typeId}`);
  return {
    id,
    typeId,
    position: { x: 0, y: 0 },
    pins: def.pins(properties),
    properties,
  };
}

describe("p7-play-scene-load", () => {
  it("realizes the authored scene", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/main.scene.hasset",
        scene: {
          name: "Main",
          viewportMode: "3d",
          settings: createDefaultSceneSettings(),
          folders: [],
          actors: [
            createActor("actor-1", "Cube", {
              components: [createMeshComponent("component-1", "sphere")],
            }),
          ],
        },
        physicsWorld: "3d",
      },
      (command) => commands.push(command),
    );

    expect(runtime.getWorld().getActors()).toHaveLength(0);
    await runtime.realizePlayWorld();
    const actors = runtime.getWorld().getActors();
    expect(actors.map((actor) => actor.guid)).toEqual(["actor-1"]);
    expect(actors[0]!.getVariable("name")).toBe("Cube");
    const meshAssign = commands.filter((c) => c.type === "assignMesh");
    expect(meshAssign).toEqual([
      {
        type: "assignMesh",
        slotId: 0,
        actorGuid: "actor-1",
        meshAssetGuid: null,
        meshKind: "sphere",
        primaryComponentId: "component-1",
        castShadows: true,
        receiveShadows: true,
      },
    ]);
    runtime.stop();
  });

  it.each([["auto", undefined], ["always", "always"], ["never", "never"]])("sends a lone Mesh's Occluder set to %s", async (occluder, sent) => {
    const commands: CommandMessage[] = [];
    const mesh = createMeshComponent("component-1", "box");
    mesh.properties.occluder = occluder;
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "main",
      playScene: { ...createDefaultScene(), actors: [createActor("wall", "Wall", { components: [mesh] })] },
      onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld();
      const assigned = commands.find((command) => command.type === "assignMesh" && command.actorGuid === "wall") as Extract<CommandMessage, { type: "assignMesh" }>;
      // An ordinary actor sends no parts: its setting goes with the actor mesh.
      expect([assigned.parts, assigned.occluder]).toEqual([undefined, sent]);
    } finally { runtime.stop(); }
  });

  it("gives every mesh actor its own slot and snapshot row", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      preferSoftwarePhysics: true,
      playScene: {
        name: "TwoMeshes",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("box-actor", "Box", {
            transform: {
              position: [-3, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
            components: [createMeshComponent("box-mesh", "box")],
          }),
          createActor("sphere-actor", "Sphere", {
            transform: {
              position: [3, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
            components: [createMeshComponent("sphere-mesh", "sphere")],
          }),
        ],
      },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();

    const assigned = commands.filter((c) => c.type === "assignMesh");
    expect(assigned.map((c) => (c as { meshKind: string }).meshKind)).toEqual([
      "box",
      "sphere",
    ]);
    const slotIds = assigned.map((c) => (c as { slotId: number }).slotId);
    expect(new Set(slotIds).size).toBe(2);

    runtime.start();
    runtime.tick();
    const buf = new Float32Array(snapshotFloatCount(8));
    expect(runtime.copySnapshot(buf)).toBe(true);
    expect(readSnapshotHeader(buf).actorCount).toBe(2);
    const first = readActorSlot(buf, 0);
    const second = readActorSlot(buf, 1);
    expect(new Set([first.slotId, second.slotId]).size).toBe(2);
    expect([first.position.x, second.position.x].sort((a, b) => a - b)).toEqual([
      -3, 3,
    ]);
    runtime.stop();
  });

  it("assigns a hidden rigidbody helper for a physics-only actor", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      preferSoftwarePhysics: true,
      playScene: {
        name: "BodyOnly",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("body", "Body", {
            components: [
              {
                id: "rb",
                classId: "RigidBodyComponent",
                properties: { motionType: "dynamic" },
              },
            ],
          }),
        ],
      },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const assigned = commands.filter((c) => c.type === "assignMesh");
    expect(assigned).toEqual([
      expect.objectContaining({
        type: "assignMesh",
        meshKind: "rigidbody",
        meshAssetGuid: null,
      }),
    ]);
    runtime.stop();
  });

  it("does not assign collider dashes in Play unless renderInGame is on", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      preferSoftwarePhysics: true,
      playScene: {
        name: "HiddenCollider",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("body", "Body", {
            components: [
              {
                id: "rb",
                classId: "RigidBodyComponent",
                properties: { motionType: "dynamic" },
              },
              {
                id: "col",
                classId: "ColliderComponent",
                properties: {
                  shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
                },
              },
            ],
          }),
        ],
      },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const assigned = commands.filter((c) => c.type === "assignMesh");
    expect(assigned).toEqual([
      expect.objectContaining({ meshKind: "rigidbody" }),
    ]);
    runtime.stop();
  });

  it("assigns collider dashes in Play when renderInGame is on", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      preferSoftwarePhysics: true,
      playScene: {
        name: "VisibleCollider",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("body", "Body", {
            components: [
              {
                id: "rb",
                classId: "RigidBodyComponent",
                properties: { motionType: "dynamic" },
              },
              {
                id: "col",
                classId: "ColliderComponent",
                properties: {
                  shape: { kind: "box", halfExtents: { x: 0.5, y: 0.5, z: 0.5 } },
                  renderInGame: true,
                },
              },
            ],
          }),
        ],
      },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const assigned = commands.filter((c) => c.type === "assignMesh");
    expect(assigned[0]).toEqual(
      expect.objectContaining({
        meshKind: expect.stringMatching(/^collider:/),
      }),
    );
    runtime.stop();
  });

  it("assigns a cube primitive and a class actor mesh as separate visible slots", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      preferSoftwarePhysics: true,
      playScene: {
        name: "CubeAndHero",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("actor-1", "Cube", {
            components: [createMeshComponent("component-1", "box")],
          }),
          createActor("hero", "Hero", {
            classId: "Hero",
            transform: {
              position: [2, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
            components: [createMeshComponent("hero-mesh", "sphere")],
          }),
        ],
      },
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const assigned = commands.filter((c) => c.type === "assignMesh");
    expect(assigned.map((c) => (c as { meshKind: string }).meshKind)).toEqual([
      "box",
      "sphere",
    ]);
    expect(new Set(assigned.map((c) => (c as { slotId: number }).slotId)).size).toBe(
      2,
    );
    runtime.stop();
  });

  it("publishes child actor snapshots with composed parent rotation and scale", () => {
    const halfSqrt = Math.SQRT1_2;
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      preferSoftwarePhysics: true,
      playScene: {
        name: "Parented",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("parent", "Parent", {
            transform: {
              position: [5, 1, 0],
              rotation: [0, 0, halfSqrt, halfSqrt],
              scale: [2, 3, 4],
            },
            components: [createMeshComponent("parent-mesh", "box")],
          }),
          createActor("child", "Child", {
            parentId: "parent",
            transform: {
              position: [1, 2, 0],
              rotation: [halfSqrt, 0, 0, halfSqrt],
              scale: [0.5, 2, 1],
            },
            components: [createMeshComponent("child-mesh", "sphere")],
          }),
        ],
      },
    });
    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    const buf = new Float32Array(snapshotFloatCount(8));
    expect(runtime.copySnapshot(buf)).toBe(true);
    const slots = [readActorSlot(buf, 0), readActorSlot(buf, 1)];
    const child = slots[1]!;
    expect(child.position.x).toBeCloseTo(-1);
    expect(child.position.y).toBeCloseTo(3);
    expect(child.position.z).toBeCloseTo(0);
    expect(child.rotation.x).toBeCloseTo(0.5);
    expect(child.rotation.y).toBeCloseTo(0.5);
    expect(child.rotation.z).toBeCloseTo(0.5);
    expect(child.rotation.w).toBeCloseTo(0.5);
    // As in the editor, the child's quarter turn about X lays its Y axis along
    // the parent's Z (scale 4) and its Z axis along the parent's Y (scale 3).
    expect(child.scale.x).toBeCloseTo(1);
    expect(child.scale.y).toBeCloseTo(8);
    expect(child.scale.z).toBeCloseTo(3);
    runtime.stop();
  });

  it("publishes authored and live runtime visibility for the renderer", () => {
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      preferSoftwarePhysics: true,
      playScene: {
        name: "Visibility",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("hidden", "Hidden", {
            visible: false,
            components: [createMeshComponent("hidden-mesh", "box")],
          }),
        ],
      },
    });
    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();

    const buf = new Float32Array(snapshotFloatCount(8));
    expect(runtime.copySnapshot(buf)).toBe(true);
    expect(readActorSlot(buf, 0).flags & SNAPSHOT_FLAG_VISIBLE).toBe(0);

    runtime.getWorld().getActors()[0]?.setVariable("visible", true);
    runtime.tick();
    expect(runtime.copySnapshot(buf)).toBe(true);
    expect(readActorSlot(buf, 0).flags & SNAPSHOT_FLAG_VISIBLE).toBe(
      SNAPSHOT_FLAG_VISIBLE,
    );
    runtime.stop();
  });

  it("keeps parent and child runtime visibility independent", () => {
    const runtime = createInProcessRuntime({
      seed: 1,
      maxActors: 8,
      preferSoftwarePhysics: true,
      playScene: {
        name: "VisibilityHierarchy",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [
          createActor("parent", "Parent", {
            visible: false,
            components: [createMeshComponent("parent-mesh", "box")],
          }),
          createActor("child", "Child", {
            parentId: "parent",
            visible: true,
            components: [createMeshComponent("child-mesh", "sphere")],
          }),
        ],
      },
    });
    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();

    const buf = new Float32Array(snapshotFloatCount(8));
    expect(runtime.copySnapshot(buf)).toBe(true);
    expect(readActorSlot(buf, 0).flags & SNAPSHOT_FLAG_VISIBLE).toBe(0);
    expect(readActorSlot(buf, 1).flags & SNAPSHOT_FLAG_VISIBLE).toBe(
      SNAPSHOT_FLAG_VISIBLE,
    );
    runtime.stop();
  });

  it("possesses a camera that opts into Attempt Possess View Target", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/possess.scene.hasset",
        scene: cameraPossessScene(true),
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();

    const possess = commands.filter((c) => c.type === "possessCamera");
    expect(possess).toHaveLength(1);
    const cameraSlot = commands.find(
      (c) => c.type === "assignMesh" && (c as { meshKind: string }).meshKind === "camera",
    ) as { slotId: number } | undefined;
    expect((possess[0] as { slotId: number }).slotId).toBe(cameraSlot?.slotId);
    runtime.stop();
  });

  it("rejects a Scene that repeats an actor id before spawning any of its actors", async () => {
    const commands: CommandMessage[] = [];
    const scene = cameraPossessScene(true);
    scene.actors.push(createActor("cam", "Camera Copy"));
    const runtime = createRuntimeFromLoad({ type: "load", sceneAssetGuid: "cameras", scene },
      (command) => commands.push(command));
    try {
      await expect(Promise.resolve().then(() => runtime.realizePlayWorld()))
        .rejects.toThrow('"Possess" contains duplicate actor id "cam" (actors "Camera" and "Camera Copy")');
      expect(runtime.getWorld().findActor("cam")).toBeUndefined();
      expect(commands.some((command) => command.type === "spawn" && command.actorGuid === "cam")).toBe(false);
      expect(commands.some((command) => command.type === "possessCamera" || command.type === "sceneRealized")).toBe(false);
    } finally { runtime.stop(); }
  });

  it("leaves the camera alone when the option is off", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/possess.scene.hasset",
        scene: cameraPossessScene(false),
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    expect(commands.some((c) => c.type === "possessCamera")).toBe(false);
    runtime.stop();
  });

  it.each([true, false])("possesses a valid Default Camera before opt-in possession (valid: %s)", async (valid) => {
    const commands: CommandMessage[] = [];
    const scene = cameraPossessScene(true);
    scene.actors.push(createActor("default-camera", "Default Camera", {
      components: [{ id: "default-camera-component", classId: valid ? "CameraComponent" : "MeshComponent", properties: {} }],
    }));
    scene.settings.defaultCameraActorId = "default-camera";
    const runtime = createRuntimeFromLoad({ type: "load", sceneAssetGuid: "cameras", scene },
      (command) => commands.push(command));
    try {
      await runtime.realizePlayWorld();
      const possessions = commands.filter((command) => command.type === "possessCamera");
      const spawned = commands.find((command) => command.type === "spawn" && command.actorGuid === (valid ? "default-camera" : "cam"));
      expect(spawned).toBeDefined();
      expect(possessions).toEqual([{ type: "possessCamera", slotId: (spawned as { slotId: number }).slotId }]);
    } finally { runtime.stop(); }
  });

  it("does not possess a camera whose actor never reached the world", async () => {
    const commands: CommandMessage[] = [];
    const scene = cameraPossessScene(true);
    scene.actors = [];
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/possess.scene.hasset",
        scene,
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    expect(commands.some((c) => c.type === "possessCamera")).toBe(false);
    runtime.stop();
  });

  it("lets a Begin Play script possession win over the scene option", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "possess-graph",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "self", "actor.getSelf"),
        node(registry, "possess", "camera.possess"),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "possess",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "self",
          sourcePinId: "out",
          targetNodeId: "possess",
          targetPinId: "target",
        },
      ],
    };
    const compiled = compileGraph(graph, {
      assetGuid: "hero-asset",
      registry,
    });

    const commands: CommandMessage[] = [];
    const scene = cameraPossessScene(true);
    scene.actors.push(
      createActor("hero", "Hero", {
        classId: "Hero",
        components: [
          {
            id: "hero-camera",
            classId: "CameraComponent",
            properties: { projectionMode: "perspective" },
          },
        ],
      }),
    );
    const runtime = immediateRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/possess.scene.hasset",
        scene,
      },
      (command) => commands.push(command),
    );
    await runtime.loadScripts([
      {
        assetGuid: "hero-asset",
        classId: "Hero",
        source: compiled.source,
        anchors: compiled.anchors,
        entryPoints: compiled.entryPoints,
      },
    ]);
    await runtime.realizePlayWorld();

    const possess = commands.filter((c) => c.type === "possessCamera");
    // The authored camera prepares the first frame before Begin Play can run.
    // Once the owner is ready, the script's explicit choice takes precedence.
    expect(possess).toHaveLength(2);
    const heroSlot = commands.find(
      (c) => c.type === "spawn" && (c as { actorGuid: string }).actorGuid === "hero",
    ) as { slotId: number } | undefined;
    expect((possess.at(-1) as { slotId: number }).slotId).toBe(heroSlot?.slotId);
    runtime.stop();
  });

  it("emits assignMesh.parts for a two-mesh actor", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/parts.scene.hasset",
        scene: {
          name: "Parts",
          viewportMode: "3d",
          settings: createDefaultSceneSettings(),
          folders: [],
          actors: [
            createActor("hero", "Hero", {
              components: [
                createMeshComponent("box", "box"),
                {
                  ...createMeshComponent("sphere", "sphere"),
                  transform: {
                    position: [2, 0, 0],
                    rotation: [0, 0, 0, 1],
                    scale: [1, 1, 1],
                  },
                },
              ],
            }),
          ],
        },
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    const meshAssign = commands.filter((c) => c.type === "assignMesh");
    expect(meshAssign).toHaveLength(1);
    expect(meshAssign[0]).toMatchObject({
      type: "assignMesh",
      slotId: 0,
      meshKind: "box",
    });
    expect(meshAssign[0]).toEqual(
      expect.objectContaining({
        parts: [
          expect.objectContaining({
            componentId: "box",
            meshKind: "box",
            position: [0, 0, 0],
          }),
          expect.objectContaining({
            componentId: "sphere",
            meshKind: "sphere",
            position: [2, 0, 0],
          }),
        ],
      }),
    );
    runtime.stop();
  });

  it("resolves Play mesh parenting through a non-visual component", async () => {
    const commands: CommandMessage[] = [];
    const root = createMeshComponent("root-visual", "box");
    const leaf = createMeshComponent("leaf-visual", "sphere");
    leaf.parentId = "pivot";
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/component-parent.scene.hasset",
        scene: {
          name: "ComponentParent",
          viewportMode: "3d",
          settings: createDefaultSceneSettings(),
          folders: [],
          actors: [
            createActor("hero", "Hero", {
              components: [
                root,
                {
                  id: "pivot",
                  classId: "SceneComponent",
                  properties: {},
                  parentId: "root-visual",
                },
                leaf,
              ],
            }),
          ],
        },
      },
      (command) => commands.push(command),
    );

    await runtime.realizePlayWorld();
    const assignment = commands.find((command) => command.type === "assignMesh");
    expect(assignment).toEqual(
      expect.objectContaining({
        parts: expect.arrayContaining([
          expect.objectContaining({
            componentId: "leaf-visual",
            parentId: "root-visual",
          }),
        ]),
      }),
    );
    runtime.stop();
  });

  it("places an actor's only visual where the undrawn component holding it puts it", async () => {
    const at = (y: number) => ({ position: [0, y, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    const crate = (id: string, y: number) => createActor(id, id, { components: [
      { id: "hull", classId: "ColliderComponent", properties: {}, transform: at(y) }, { ...createMeshComponent("box", "box"), parentId: "hull" }] });
    const commands: CommandMessage[] = [];
    const runtime = createRuntimeFromLoad(
      { type: "load", sceneAssetGuid: "assets/crates.scene.hasset", scene: { ...createDefaultScene(), actors: [crate("raised", 50), crate("level", 0)] } },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    const sent = (id: string) => commands.find((command): command is Extract<CommandMessage, { type: "assignMesh" }> => command.type === "assignMesh" && command.actorGuid === id)!;
    expect(sent("raised").parts).toEqual([expect.objectContaining({ componentId: "box", parentTransforms: [expect.objectContaining({ position: { x: 0, y: 50, z: 0 } })] })]);
    // Nothing places it apart from its actor: it stays the actor's own mesh.
    expect(sent("level")).toMatchObject({ meshKind: "box", primaryComponentId: "box" });
    runtime.stop();
  });

  it("leaves unlit visuals out of shadow maps unless their Cast Shadows is set", async () => {
    const commands: CommandMessage[] = [];
    const visual = (id: string, classId: string, properties: Record<string, unknown>) =>
      createActor(id, id, { components: [{ id: `${id}-comp`, classId, properties }] });
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/unlit.scene.hasset",
        scene: {
          name: "Unlit",
          viewportMode: "3d",
          settings: createDefaultSceneSettings(),
          folders: [],
          actors: [
            visual("label", "Text3DComponent", { text: "Hi" }),
            visual("lit-label", "Text3DComponent", { text: "Hi", castShadows: true }),
            visual("sprite", "SpriteComponent", { assetGuid: null }),
            visual("crate", "MeshComponent", { meshKind: "box" }),
          ],
        },
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    // A one-visual actor draws on its optimized actor mesh: its shadow flags ride the assignment, not a part.
    const casts = Object.fromEntries(commands.flatMap((command) => command.type === "assignMesh" && command.primaryComponentId
      ? [[command.primaryComponentId, command.castShadows]] : []));
    expect(casts).toMatchObject({ "label-comp": false, "lit-label-comp": true, "sprite-comp": false, "crate-comp": true });
    runtime.stop();
  });

  it("emits light and camera properties on assignMesh", async () => {
    const commands: CommandMessage[] = [];
    const settings = createDefaultSceneSettings();
    settings.defaultCameraActorId = "cam";
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/lit.scene.hasset",
        scene: {
          name: "Lit",
          viewportMode: "3d",
          settings,
          folders: [],
          actors: [
            createActor("lamp", "Lamp", {
              components: [
                {
                  id: "light-comp",
                  classId: "LightComponent",
                  properties: {
                    lightKind: "spot",
                    color: [0.2, 0.4, 0.8],
                    intensity: 3.5,
                    enabled: true,
                    range: 12,
                    innerAngle: 20,
                    outerAngle: 40,
                    castShadows: true,
                  },
                },
              ],
            }),
            createActor("cam", "Camera", {
              components: [
                {
                  id: "cam-comp",
                  classId: "CameraComponent",
                  properties: {
                    projectionMode: "perspective",
                    fieldOfView: 50,
                    nearClip: 0.2,
                    farClip: 800,
                  },
                },
              ],
            }),
          ],
        },
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    const assigns = commands.filter((c) => c.type === "assignMesh");
    expect(assigns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          meshKind: "light:spot",
          light: expect.objectContaining({
            color: [0.2, 0.4, 0.8],
            intensity: 3.5,
            range: 12,
            innerAngle: 20,
            outerAngle: 40,
            castShadows: true,
          }),
        }),
        expect.objectContaining({
          meshKind: "camera",
          camera: expect.objectContaining({
            fieldOfView: 50,
            nearClip: 0.2,
            farClip: 800,
          }),
        }),
      ]),
    );
    runtime.stop();
  });

  it("keeps every light and camera component alongside mesh parts and looks through the first camera", async () => {
    const commands: CommandMessage[] = [];
    const scene = createDefaultScene();
    scene.settings.defaultCameraActorId = "rig";
    scene.actors = [createActor("rig", "Rig", { components: [
      createMeshComponent("body", "box"),
      { id: "lamp", classId: "LightComponent", properties: { lightKind: "point", intensity: 2 } },
      { id: "fill", classId: "HemisphericFillLightComponent", properties: { intensity: 0.3 } },
      { id: "wide-camera", classId: "CameraComponent", properties: { fieldOfView: 80 } },
      { id: "detail-camera", classId: "CameraComponent", properties: { fieldOfView: 35 } },
    ] })];
    const runtime = createRuntimeFromLoad({ type: "load", sceneAssetGuid: "scene", scene }, command => commands.push(command));
    await runtime.realizePlayWorld();
    const assignment = commands.find(command => command.type === "assignMesh" && command.actorGuid === "rig");
    expect(assignment).toMatchObject({
      meshKind: "box", camera: { fieldOfView: 80 },
      parts: [
        { componentId: "body", meshKind: "box" },
        // A Light with no stored Range reaches 10 m (1000 cm), as in the editor.
        { componentId: "lamp", meshKind: "light:point", light: { intensity: 2, range: 1000 } },
        { componentId: "fill", meshKind: "light:hemispheric", light: { intensity: 0.3 } },
        { componentId: "wide-camera", camera: { fieldOfView: 80 } },
        { componentId: "detail-camera", camera: { fieldOfView: 35 } },
      ],
    });
    runtime.stop();
  });

  it("emits light:* on assignMesh parts and audio as meshKind audio", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/helpers.scene.hasset",
        scene: {
          name: "Helpers",
          viewportMode: "3d",
          settings: createDefaultSceneSettings(),
          folders: [],
          actors: [
            createActor("lamp", "Lamp", {
              components: [
                {
                  id: "light-comp",
                  classId: "LightComponent",
                  properties: {
                    lightKind: "spot",
                    color: [1, 1, 1],
                    intensity: 1,
                  },
                  transform: {
                    position: [0, 1, 0],
                    rotation: [0, 0, 0, 1],
                    scale: [1, 1, 1],
                  },
                },
              ],
            }),
            createActor("spk", "Speaker", {
              components: [
                {
                  id: "audio-comp",
                  classId: "AudioComponent",
                  properties: { audioAssetGuid: "horn" },
                },
              ],
            }),
          ],
        },
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    const assigns = commands.filter((c) => c.type === "assignMesh");
    expect(assigns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          meshKind: "light:spot",
          parts: [
            expect.objectContaining({
              componentId: "light-comp",
              meshKind: "light:spot",
            }),
          ],
        }),
        // Its sound is no Model for the renderer to load, wherever the component sits.
        expect.objectContaining({
          meshKind: "audio",
          parts: [expect.objectContaining({ componentId: "audio-comp", meshAssetGuid: null })],
        }),
      ]),
    );
    runtime.stop();
  });

  it.each([
    { meshKind: "box", assetGuid: null },
    { meshKind: "sphere", assetGuid: null },
    { meshKind: "model", assetGuid: "model-rock" },
  ])(
    "keeps $meshKind geometry separate from its material assignment",
    async ({ meshKind, assetGuid }) => {
      const commands: CommandMessage[] = [];
      const mesh = createMeshComponent("component-1", meshKind);
      mesh.properties.assetGuid = assetGuid;
      mesh.properties.materialGuid = "mat-rock";
      const runtime = createRuntimeFromLoad(
        {
          type: "load",
          sceneAssetGuid: "assets/mat.scene.hasset",
          scene: {
            name: "Shaded",
            viewportMode: "3d",
            settings: createDefaultSceneSettings(),
            folders: [],
            actors: [
              createActor("actor-1", "Cube", {
                components: [mesh],
              }),
            ],
          },
        },
        (command) => commands.push(command),
      );
      await runtime.realizePlayWorld();
      expect(
        commands.filter((command) => command.type === "assignMesh"),
      ).toEqual([
        expect.objectContaining({
          slotId: 0,
          meshKind,
          meshAssetGuid: assetGuid,
        }),
      ]);
      expect(commands.filter((c) => c.type === "assignMaterial")).toEqual([
        {
          type: "assignMaterial",
          slotId: 0,
          materialAssetGuid: "mat-rock",
          componentId: "component-1",
        },
      ]);
      runtime.stop();
    },
  );

  it("emits assignMaterial for a mesh in a default scene that already has a camera", async () => {
    const commands: CommandMessage[] = [];
    const mesh = createMeshComponent("box-mesh", "box");
    mesh.properties.materialGuid = "mat-rock";
    const scene = createDefaultScene();
    scene.actors.push(
      createActor("actor-2", "box", {
        components: [mesh],
      }),
    );
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/main.scene.hasset",
        scene,
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    expect(commands.filter((command) => command.type === "assignMaterial")).toEqual([
      {
        type: "assignMaterial",
        slotId: 4,
        materialAssetGuid: "mat-rock",
        componentId: "box-mesh",
      },
    ]);
    const cameraAssignment = commands.find((command) => command.type === "assignMesh" && command.meshKind === "camera");
    expect(cameraAssignment).toBeDefined();
    // The default scene's camera is its Default Camera: Play possesses it at the start.
    expect(commands.filter((command) => command.type === "possessCamera"))
      .toEqual([{ type: "possessCamera", slotId: (cameraAssignment as { slotId: number }).slotId }]);
    runtime.stop();
  });

  it("emits per-component assignMaterial for a two-mesh actor", async () => {
    const commands: CommandMessage[] = [];
    const box = createMeshComponent("box", "box");
    box.properties.materialGuid = "mat-box";
    const sphere = createMeshComponent("sphere", "sphere");
    sphere.properties.materialGuid = "mat-sphere";
    sphere.transform = {
      position: [2, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    };
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/parts-mat.scene.hasset",
        scene: {
          name: "Parts",
          viewportMode: "3d",
          settings: createDefaultSceneSettings(),
          folders: [],
          actors: [
            createActor("hero", "Hero", {
              components: [box, sphere],
            }),
          ],
        },
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    expect(commands.filter((command) => command.type === "assignMesh")).toEqual([
      expect.objectContaining({
        meshAssetGuid: null,
        parts: [
          expect.objectContaining({
            componentId: "box",
            meshKind: "box",
            meshAssetGuid: null,
          }),
          expect.objectContaining({
            componentId: "sphere",
            meshKind: "sphere",
            meshAssetGuid: null,
          }),
        ],
      }),
    ]);
    expect(commands.filter((c) => c.type === "assignMaterial")).toEqual([
      {
        type: "assignMaterial",
        slotId: 0,
        materialAssetGuid: "mat-box",
        componentId: "box",
      },
      {
        type: "assignMaterial",
        slotId: 0,
        materialAssetGuid: "mat-sphere",
        componentId: "sphere",
      },
    ]);
    runtime.stop();
  });

  it("steps authored rigid bodies after realizePlayWorld", () => {
    const runtime = createInProcessRuntime({
      seed: 3,
      maxActors: 8,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      playScene: fallingBoxScene(),
      playSceneGuid: "fall-scene",
    });
    runtime.realizePlayWorld();
    const box = runtime.getWorld().findActor("dynamic-box");
    expect(box).toBeDefined();
    runtime.start();
    for (let i = 0; i < 90; i++) runtime.tick();
    expect(box!.transform.position.y).toBeLessThan(5);
    runtime.stop();
  });

  it("creates a parented physics body at the same world pose published for rendering", () => {
    const runtime = createInProcessRuntime({
      seed: 3,
      maxActors: 8,
      preferSoftwarePhysics: true,
      physicsWorld: "3d",
      gravity: [0, 0, 0],
      playScene: {
        name: "ParentedPhysics",
        viewportMode: "3d",
        settings: createDefaultSceneSettings("3d"),
        folders: [],
        actors: [
          createActor("parent", "Parent", {
            transform: {
              position: [5, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
            components: [createMeshComponent("parent-mesh", "box")],
          }),
          createActor("child", "Child", {
            parentId: "parent",
            transform: {
              position: [1, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
            components: [
              createMeshComponent("child-mesh", "sphere"),
              {
                id: "child-rigid",
                classId: "RigidBodyComponent",
                properties: { motionType: "dynamic", mass: 1, gravityScale: 0 },
              },
              {
                id: "child-collider",
                classId: "ColliderComponent",
                properties: {
                  shape: {
                    kind: "box",
                    halfExtents: { x: 0.5, y: 0.5, z: 0.5 },
                  },
                },
              },
            ],
          }),
        ],
      },
    });

    runtime.realizePlayWorld();
    runtime.start();
    runtime.tick();
    const body = runtime
      .getPhysicsSync()
      ?.getBackend()
      .getBodyTransform("body:child");
    const buf = new Float32Array(snapshotFloatCount(8));
    expect(runtime.copySnapshot(buf)).toBe(true);
    const childSnapshot = readActorSlot(buf, 1);
    expect(body?.position.x).toBeCloseTo(6);
    expect(childSnapshot.position.x).toBeCloseTo(6);
    runtime.stop();
  });

  it("binds compiled graphs onto matching scene classIds instead of extra spawns", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        node(registry, "tick", "flow.event.tick"),
        node(registry, "js", "debug.executeScript", {
          inputs: [{ name: "dt", type: { kind: "float" } }],
          outputs: [{ name: "location", type: { kind: "vec3" } }],
          body: "location = { x: dt * 10, y: 1, z: 0 };",
        }),
        node(registry, "move", "transform.setLocation"),
        node(registry, "self", "actor.getSelf"),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "tick",
          sourcePinId: "execOut",
          targetNodeId: "js",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "tick",
          sourcePinId: "deltaSeconds",
          targetNodeId: "js",
          targetPinId: "in_dt",
        },
        {
          id: "e3",
          sourceNodeId: "js",
          sourcePinId: "execOut",
          targetNodeId: "move",
          targetPinId: "execIn",
        },
        {
          id: "e4",
          sourceNodeId: "js",
          sourcePinId: "out_location",
          targetNodeId: "move",
          targetPinId: "location",
        },
        {
          id: "e5",
          sourceNodeId: "self",
          sourcePinId: "out",
          targetNodeId: "move",
          targetPinId: "target",
        },
      ],
    };
    const compiled = compileGraph(graph, {
      assetGuid: "mover-asset",
      registry,
    });
    const script: CompiledScript = {
      assetGuid: "mover-asset",
      classId: "Mover",
      source: compiled.source,
      anchors: compiled.anchors,
      entryPoints: compiled.entryPoints,
    };

    const runtime = createInProcessRuntime({
      seed: 1,
      dt: 0.1,
      preferSoftwarePhysics: true,
      playScene: {
        name: "Scripted",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [createActor("hero", "Hero", { classId: "Mover" })],
      },
    });
    await runtime.loadScripts([script]);
    runtime.realizePlayWorld();
    expect(runtime.getWorld().getActors().map((a) => a.guid)).toEqual(["hero"]);
    runtime.start();
    runtime.tick();
    expect(runtime.getWorld().findActor("hero")!.transform.position.x).toBeCloseTo(
      1,
      5,
    );
    runtime.stop();
  });

  it("changeScene re-possesses the destination camera on a recycled slot", async () => {
    const level2 = cameraPossessScene(true);
    level2.name = "Level2";
    const commands: CommandMessage[] = [];
    const runtime = immediateRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "scene-1",
        scene: cameraPossessScene(true),
        scenes: [{ guid: "scene-2", scene: level2 }],
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    runtime.start();
    const firstPossess = commands.filter((c) => c.type === "possessCamera");
    expect(firstPossess).toHaveLength(1);
    const sourceSlot = (firstPossess[0] as { slotId: number }).slotId;
    commands.length = 0;
    runtime.executeConsoleCommand("changescene scene-2");
    await runtime.realizePlayWorld();
    const nextPossess = commands.filter((c) => c.type === "possessCamera");
    expect(nextPossess).toHaveLength(1);
    expect((nextPossess[0] as { slotId: number }).slotId).toBe(sourceSlot);
    const destCamera = commands.find(
      (c) =>
        c.type === "assignMesh" &&
        (c as { meshKind?: string }).meshKind === "camera",
    ) as { slotId: number } | undefined;
    expect((nextPossess[0] as { slotId: number }).slotId).toBe(
      destCamera?.slotId,
    );
    runtime.stop();
  });

  it("changeScene instantiates a registered scene and drops the previous actors", async () => {
    const level2: SerializedScene = {
      name: "Level2",
      viewportMode: "3d",
      settings: createDefaultSceneSettings(),
      folders: [],
      actors: [createActor("other", "Other")],
    };
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: {
        name: "Level1",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [createActor("hero", "Hero")],
      },
      sceneLibrary: { Level2: level2 },
    });
    runtime.realizePlayWorld();
    runtime.start();
    expect(runtime.getWorld().getActors().map((a) => a.guid)).toEqual(["hero"]);
    runtime.executeConsoleCommand("changescene Level2");
    expect(runtime.getWorld().getActors().map((a) => a.guid)).toEqual(["other"]);
    runtime.stop();
  });

  it("lets a Game Instance find the Scene's actors once the Scene has loaded, not while it loads", async () => {
    const found: string[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, deferSceneModelsReady: true, gameInstanceClass: "Game",
      playSceneGuid: "level", playScene: { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] },
      onCommand: (command) => { if (command.type === "log" && command.category === "found") found.push(command.message); } });
    await runtime.loadScripts([{ classId: "Game", parentClassId: "GameInstance", assetGuid: "game", anchors: [],
      source: `export function look(ctx) { ctx.log("log", "found", String(ctx.getActorOfClass("Hero") !== null)); }`,
      entryPoints: [{ name: "look", event: "onTick", isAsync: false }] }]);
    try {
      runtime.realizePlayWorld();
      runtime.start();
      runtime.tick();
      runtime.notifySceneModelsReady("level", 1);
      runtime.tick();
      expect(found).toEqual(["false", "true"]);
    } finally { runtime.stop(); }
  });

  it("emits activeScene before spawn so the host can swap before assignMesh", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: {
        name: "Level1",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [createActor("hero", "Hero")],
      },
      playSceneGuid: "scene-1",
      onCommand: (command) => commands.push(command),
    });
    runtime.realizePlayWorld();
    const types = commands.map((command) => command.type);
    expect(types.indexOf("activeScene")).toBeGreaterThanOrEqual(0);
    expect(types.indexOf("spawn")).toBeGreaterThan(types.indexOf("activeScene"));
    runtime.stop();
  });

  it.each([
    ["name", 'changescene scene="Level 2"'],
    ["guid", "changescene scene-2"],
  ])("changeScene emits activeScene with the canonical guid when addressed by %s", async (_by, consoleCommand) => {
    const level2: SerializedScene = {
      name: "Level 2",
      viewportMode: "3d",
      settings: {
        ...createDefaultSceneSettings(),
        postProcessStack: [{ materialGuid: "pp-b", enabled: true }],
      },
      folders: [],
      actors: [createActor("other", "Other")],
    };
    const commands: CommandMessage[] = [];
    const runtime = immediateRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "scene-1",
        scene: {
          name: "Level 1",
          viewportMode: "3d",
          settings: {
            ...createDefaultSceneSettings(),
            postProcessStack: [{ materialGuid: "pp-a", enabled: true }],
          },
          folders: [],
          actors: [createActor("hero", "Hero")],
        },
        scenes: [{ guid: "scene-2", scene: level2 }],
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    runtime.start();
    runtime.executeConsoleCommand(consoleCommand);
    await runtime.realizePlayWorld();
    expect(
      commands.filter((command) => command.type === "activeScene"),
    ).toEqual([
      { type: "activeScene", sceneAssetGuid: "scene-1", sceneLoadId: 1 },
      { type: "activeScene", sceneAssetGuid: "scene-2", sceneLoadId: 2 },
    ]);
    runtime.stop();
  });

  it("changeScene logs when the scene asset is not in the Play library", () => {
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      onCommand: (command) => commands.push(command),
    });
    runtime.executeConsoleCommand("changescene missing-level");
    expect(
      commands.some(
        (c) =>
          c.type === "log" &&
          String((c as { message: string }).message).includes("missing-level"),
      ),
    ).toBe(true);
    runtime.stop();
  });

  /** A session whose Scenes load on demand, with a Hero that asks for `level-2` on every Tick. */
  async function onDemandSession() {
    const requests: Array<{ guid: string; signal: AbortSignal; finish: () => void }> = [];
    const level = (actor: string): SerializedScene => ({ ...createDefaultScene(), name: actor, actors: [createActor(actor, actor)] });
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "level-1",
      playScene: { ...createDefaultScene(), actors: [createActor("hero", "Hero", { classId: "Hero" })] },
      sceneGuidByKey: { "level-2": "level-2", "level-3": "level-3" },
      acquireScene: (guid, { signal }) => new Promise((resolve) => {
        requests.push({ guid, signal, finish: () => resolve({ scene: level(`${guid}-actor`), release() {} }) });
      }) });
    await runtime.loadScripts([{ classId: "Hero", assetGuid: "hero-class", anchors: [],
      source: `export function leave(ctx) { ctx.changeScene("level-2"); }`,
      entryPoints: [{ name: "leave", event: "onTick", isAsync: false }] }]);
    await runtime.realizePlayWorld();
    runtime.start();
    const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
    const actors = () => runtime.getWorld().getActors().map((actor) => actor.guid);
    return { runtime, requests, settle, actors };
  }

  it("changes to a Scene that Tick asks for again while it still loads", async () => {
    const { runtime, requests, settle, actors } = await onDemandSession();
    try {
      for (let tick = 0; tick < 3; tick++) { runtime.tick(); await settle(); }
      // The later calls join the load already under way instead of restarting it.
      expect(requests.map((request) => [request.guid, request.signal.aborted])).toEqual([["level-2", false]]);
      requests[0]!.finish();
      await settle();
      expect(actors()).toEqual(["level-2-actor"]);
    } finally { runtime.stop(); }
  });

  it("switches to another Scene asked for while one still loads", async () => {
    const { runtime, requests, settle, actors } = await onDemandSession();
    try {
      runtime.tick();
      await settle();
      runtime.pause("user");
      expect(runtime.executeConsoleCommand("changescene level-3").success).toBe(true);
      await settle();
      expect(requests.map((request) => [request.guid, request.signal.aborted])).toEqual([["level-2", true], ["level-3", false]]);
      requests[1]!.finish();
      await settle();
      expect(actors()).toEqual(["level-3-actor"]);
    } finally { runtime.stop(); }
  });

  it("scene-spawned actors inherit ScriptInterface guids registered from loadScripts", async () => {
    const registry = createDefaultNodeRegistry();
    const pins = [
      { name: "exec", typeId: "exec", direction: "in" },
      { name: "then", typeId: "exec", direction: "out" },
    ];
    const dummy: LogicGraph = {
      id: "event-graph",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: registry.get("flow.event.beginPlay")!.pins({}),
          properties: {},
        },
      ],
      edges: [],
    };
    const implFn: LogicGraph = {
      id: "ApplyDamage",
      kind: "function",
      nodes: [
        {
          id: "in",
          typeId: "flow.function.input",
          position: { x: 0, y: 0 },
          pins: registry.get("flow.function.input")!.pins({ pins }),
          properties: { pins },
        },
        {
          id: "out",
          typeId: "flow.function.output",
          position: { x: 200, y: 0 },
          pins: registry.get("flow.function.output")!.pins({ pins }),
          properties: { pins },
        },
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "in",
          sourcePinId: "exec",
          targetNodeId: "out",
          targetPinId: "then",
        },
      ],
    };
    const compiled = compileGraph(dummy, {
      assetGuid: "bruiser-asset",
      registry,
    });
    const fnCompiled = compileGraph(implFn, {
      assetGuid: "bruiser-asset",
      registry,
      exportName: "ApplyDamage",
    });
    const extraBody = fnCompiled.source
      .split("\n")
      .filter((line) => !line.startsWith("//# sourceURL"))
      .join("\n");
    const runtime = createInProcessRuntime({
      seed: 1,
      preferSoftwarePhysics: true,
      playScene: {
        name: "Arena",
        viewportMode: "3d",
        settings: createDefaultSceneSettings(),
        folders: [],
        actors: [createActor("guard", "Guard", { classId: "Bruiser" })],
      },
    });
    await runtime.loadScripts([
      {
        assetGuid: "bruiser-asset",
        classId: "Bruiser",
        source: `${compiled.source.replace(/\n$/, "")}\n${extraBody}`,
        anchors: compiled.anchors,
        // The appended function graph's export is an entry point too, as in a Class compiled with its functions.
        entryPoints: [...compiled.entryPoints, ...fnCompiled.entryPoints],
        implementedInterfaces: ["iface-damageable"],
        interfaceImplementations: [
          {
            interfaceGuid: "iface-damageable",
            method: "ApplyDamage",
            exportName: "ApplyDamage",
          },
        ],
      },
    ]);
    runtime.realizePlayWorld();
    const guard = runtime.getWorld().findActor("guard");
    expect(guard?.implementedInterfaces).toEqual(["iface-damageable"]);
    expect(
      guard?.interfaceHandlers?.has(
        "iface-damageable:ApplyDamage",
      ),
    ).toBe(true);
    runtime.stop();
  });

  it("emits assignMesh meshKind skybox with the sky it draws", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/sky.scene.hasset",
        scene: {
          name: "Sky",
          viewportMode: "3d",
          settings: createDefaultSceneSettings(),
          folders: [],
          actors: [
            createActor("sky", "Skybox", {
              components: [createSkyboxComponent("sky-comp")],
            }),
          ],
        },
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    expect(commands.filter((command) => command.type === "assignMesh")).toEqual([
      {
        type: "assignMesh",
        slotId: 0,
        actorGuid: "sky",
        primaryComponentId: "sky-comp",
        castShadows: true,
        receiveShadows: true,
        meshAssetGuid: null,
        meshKind: "skybox",
        skybox: {
          sky: "atmosphere",
          atmosphere: { haze: 1, clouds: 1, groundColor: [0.25, 0.3, 0.37] },
          size: 100000,
          faces: {
            px: null,
            py: null,
            pz: null,
            nx: null,
            ny: null,
            nz: null,
          },
        },
      },
    ]);
    runtime.stop();
  });

  it("emits assignMesh meshKind text3d with authored text properties", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/text.scene.hasset",
        scene: {
          name: "Text",
          viewportMode: "3d",
          settings: createDefaultSceneSettings(),
          folders: [],
          actors: [
            createActor("label", "3D Text", {
              components: [
                {
                  ...createText3DComponent("text-comp"),
                  properties: {
                    ...createText3DComponent("text-comp").properties,
                    text: "Hi",
                    fontAssetGuid: "font-1",
                  },
                },
              ],
            }),
          ],
        },
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    expect(commands.filter((command) => command.type === "assignMesh")).toEqual([
      {
        type: "assignMesh",
        slotId: 0,
        actorGuid: "label",
        primaryComponentId: "text-comp",
        // Unlit 3D Text casts no shadow by default.
        castShadows: false,
        receiveShadows: true,
        meshAssetGuid: "font-1",
        meshKind: "text3d",
        text3d: {
          text: "Hi",
          size: 100,
          color: [1, 1, 1],
          fontAssetGuid: "font-1",
          alignment: "left",
        },
      },
    ]);
    runtime.stop();
  });

  it("emits assignMesh meshKind 2dtext with authored overlay text properties", async () => {
    const commands: CommandMessage[] = [];
    const runtime = createRuntimeFromLoad(
      {
        type: "load",
        sceneAssetGuid: "assets/hud.scene.hasset",
        scene: {
          name: "World",
          viewportMode: "2d",
          settings: {
            ...createDefaultSceneSettings("2d"),
            sceneLayers: [{ assetGuid: "hud", zOrder: 0, enabled: true }],
          },
          folders: [],
          actors: [],
        },
        sceneLayers: [
          {
            guid: "hud",
            layer: {
              ...createDefaultSceneLayer(),
              name: "HUD",
              actors: [
                createActor("label", "2D Text", {
                  classId: "SceneLayerActor",
                  components: [
                    {
                      ...createText2DComponent("text-comp"),
                      properties: {
                        ...createText2DComponent("text-comp").properties,
                        text: "Hi",
                        fontAssetGuid: "font-1",
                        renderer: "msdf",
                        materialGuid: "text-material",
                        materialUv: "glyph",
                      },
                    },
                  ],
                }),
              ],
            },
          },
        ],
      },
      (command) => commands.push(command),
    );
    await runtime.realizePlayWorld();
    // Scene Layer actor guids are scoped to their layer instance.
    const layer = runtime.getWorld().getSceneLayers()[0]!;
    expect(
      commands.find(
        (command) => command.type === "assignMesh" && command.actorGuid === `${layer.guid}:label`,
      ),
    ).toMatchObject({
      type: "assignMesh",
      meshKind: "2dtext",
      meshAssetGuid: "font-1",
      hitTest: "ignore",
      hasButton: false,
      text2d: {
        text: "Hi",
        fontAssetGuid: "font-1",
        renderer: "msdf",
        size: 32,
        materialGuid: "text-material",
        materialUv: "glyph",
      },
    });
    runtime.stop();
  });
});
