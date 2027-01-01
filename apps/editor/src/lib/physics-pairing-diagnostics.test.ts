import type { SerializedComponent } from "@haptic/core";
import { describe, expect, it } from "vitest";
import { classPhysicsDiagnostics, modelSimpleColliderCounter, physicsPairingDiagnostics, spriteGraphNamer } from "./physics-pairing-diagnostics";

const box = { id: "box", name: "Box", kind: "box", position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], halfExtents: { x: 1, y: 1, z: 1 } };

const asset = (type: string, path: string, payload: unknown, placeholder = false) =>
  ({ path, placeholder, header: { type, payload } });

const registry = {
  getByGuid: (guid: string) => ({
    shapeless: asset("Model", "assets/Shapeless.model.hasset", { simpleColliders: [] }),
    boxed: asset("Model", "assets/Boxed.model.hasset", { simpleColliders: [box, { ...box, id: "box-2" }] }),
    texture: asset("Texture", "assets/Wood.texture.hasset", {}),
    lost: asset("Model", "assets/Lost.model.hasset", { simpleColliders: [] }, true),
  } as Record<string, ReturnType<typeof asset>>)[guid],
} as unknown as Parameters<typeof modelSimpleColliderCounter>[0];

describe("modelSimpleColliderCounter", () => {
  it("counts the saved simple shapes of a Model", () => {
    const count = modelSimpleColliderCounter(registry);
    expect(count("shapeless")).toBe(0);
    expect(count("boxed")).toBe(2);
  });

  it("prefers the open tab's unsaved shapes over the saved ones", () => {
    const count = modelSimpleColliderCounter(registry, [
      { ref: { path: "assets/Shapeless.model.hasset" }, content: { simpleColliders: [box] } },
    ]);
    expect(count("shapeless")).toBe(1);
    expect(count("boxed")).toBe(2);
  });

  it("answers unknown for anything that is not a resolvable Model, so it never reports missing shapes", () => {
    const count = modelSimpleColliderCounter(registry);
    expect(count("texture")).toBeUndefined();
    expect(count("lost")).toBeUndefined();
    expect(count("absent")).toBeUndefined();
    expect(modelSimpleColliderCounter(null)("shapeless")).toBeUndefined();
  });
});

it("warns about each component an actor does not use, naming the one it does", () => {
  const actor = { id: "hero", components: [
    { id: "eye", classId: "RenderTargetCaptureComponent" }, { id: "eye-2", classId: "RenderTargetCaptureComponent" },
    { id: "body", classId: "RigidBodyComponent" }, { id: "body-2", classId: "RigidBodyComponent" }, { id: "shape", classId: "ColliderComponent" },
    { id: "walk", classId: "NavAgentComponent" }, { id: "lamp", classId: "LightComponent" }, { id: "lamp-2", classId: "LightComponent" },
    { id: "door", classId: "SceneStreamingComponent" }, { id: "door-2", classId: "SceneStreamingComponent" },
  ] };
  const rows = physicsPairingDiagnostics([actor], { assetGuid: "scene", graphId: "scene:main", physicsWorld: "3d" });
  expect(rows.map(({ code, componentId, message }) => [code, componentId, message])).toEqual([
    ["component.only_first_used", "eye-2", "Render Target Capture 2 does nothing: an actor uses one Render Target Capture, here Render Target Capture. Remove this one, or put it on a child actor."],
    ["component.only_first_used", "body-2", "Rigid Body 2 does nothing: an actor uses one Rigid Body, here Rigid Body. Remove this one, or put it on a child actor."],
    ["component.only_first_used", "door-2", "Scene Streaming 2 does nothing: an actor uses one Scene Streaming, here Scene Streaming. Remove this one, or place another Scene Streaming actor for it."],
  ]);
});

describe("physicsPairingDiagnostics", () => {
  const options = { assetGuid: "assets/Main.scene.hasset", graphId: "scene:main" };
  const statue = { id: "statue", components: [{ id: "mesh", classId: "MeshComponent", properties: { collisionMode: "simple", assetGuid: "shapeless" } }] };

  it("locates a Model without simple shapes on the Mesh component", () => {
    const rows = physicsPairingDiagnostics([statue], { ...options, physicsWorld: "3d", modelSimpleColliderCount: modelSimpleColliderCounter(registry) });
    expect(rows).toEqual([expect.objectContaining({
      severity: "warning", code: "physics.mesh_collision_empty", assetGuid: options.assetGuid, graphId: options.graphId, actorId: "statue", componentId: "mesh",
    })]);
  });

  it("reports a Class's own components against its whole lineage, and leaves an ancestor's to the ancestor", () => {
    const collider = (id: string) => ({ id, classId: "ColliderComponent", properties: {} });
    const body = { id: "body", classId: "RigidBodyComponent", properties: {} };
    const rows = (own: SerializedComponent[], inherited: SerializedComponent[]) =>
      classPhysicsDiagnostics(own, [...inherited, ...own], options).map((row) => row.componentId);
    expect(rows([collider("own")], [])).toEqual(["own"]);
    expect(rows([collider("own")], [body])).toEqual([]);
    expect(rows([], [collider("inherited")])).toEqual([]);
  });

  it("warns of a 2D Animation Graph on a Sprite component with no Sprite, naming the actor and the graph", () => {
    const graphs = { getByGuid: (guid: string) => ({
      walk: { header: { type: "AnimationGraph2D", name: "RobotAnim" } }, run: { header: { type: "AnimationGraph3D", name: "Runner" } },
    } as Record<string, unknown>)[guid] } as unknown as Parameters<typeof spriteGraphNamer>[0];
    const rows = (sprite: string | null, graph: string) => physicsPairingDiagnostics([{ id: "robot", name: "Robot", components: [
      { id: "sprite", classId: "SpriteComponent", properties: { assetGuid: sprite } },
      { id: "graph", classId: "AnimationGraphComponent", properties: { graphGuid: graph } },
    ] }], { ...options, spriteGraphName: spriteGraphNamer(graphs) });
    expect(rows(null, "walk")).toEqual([expect.objectContaining({
      severity: "warning", code: "anim.spriteMissing", actorId: "robot", componentId: "sprite",
      message: expect.stringMatching(/"RobotAnim".*Robot/),
    })]);
    expect([rows("robot-sprite", "walk"), rows(null, "run"), rows(null, "gone")]).toEqual([[], [], []]);
  });

  it("checks Mesh collision against the scene's physics world only when it is given", () => {
    expect(physicsPairingDiagnostics([statue], { ...options, physicsWorld: "2d" }).map((row) => row.code)).toEqual(["physics.mesh_collision_2d"]);
    expect(physicsPairingDiagnostics([statue], options)).toEqual([]);
  });
});
