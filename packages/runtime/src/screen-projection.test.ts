import { describe, expect, it } from "vitest";
import { classVariableKey, createActor, createDefaultSceneSettings, type SerializedActor } from "@haptic/core";
import type { LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";
import { compileClassScript, graphNode, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();
const n = (id: string, typeId: string, properties: Record<string, unknown> = {}) => graphNode(registry, id, typeId, properties);
const setSelf = (id: string, name: string, typeId: string) =>
  n(id, "variables.set", { variableName: name, typeId, implicitSelf: true });

type Vec3 = { x: number; y: number; z: number };

/**
 * Event Tick projects each of `points` to the screen (Screen N, Behind N) and deprojects `screen`
 * (Origin, Direction, Location).
 */
function projectionGraph(points: Vec3[], screen: { x: number; y: number }): LogicGraph {
  const nodes = [n("tick", "flow.event.tick")];
  const edges = [];
  let previous = { node: "tick", pin: "execOut" };
  const chain = (id: string) => {
    edges.push(wire(previous.node, previous.pin, id, "execIn"));
    previous = { node: id, pin: "execOut" };
  };
  points.forEach((point, index) => {
    nodes.push(
      n(`project-${index}`, "camera.projectWorldToScreen", { "default:worldLocation": point }),
      setSelf(`screen-${index}`, `Screen${index}`, "vec2"),
      setSelf(`behind-${index}`, `Behind${index}`, "bool"),
    );
    chain(`screen-${index}`);
    edges.push(wire(`project-${index}`, "screenPosition", `screen-${index}`, "value"));
    chain(`behind-${index}`);
    edges.push(wire(`project-${index}`, "behindCamera", `behind-${index}`, "value"));
  });
  nodes.push(
    n("deproject", "camera.deprojectScreenToWorld", { "default:screenPosition": screen }),
    setSelf("origin", "Origin", "vec3"), setSelf("direction", "Direction", "vec3"), setSelf("location", "Location", "vec3"),
  );
  for (const [id, pin] of [["origin", "worldOrigin"], ["direction", "worldDirection"], ["location", "worldLocation"]] as const) {
    chain(id);
    edges.push(wire("deproject", pin, id, "value"));
  }
  return { id: "event-graph", kind: "event", nodes, edges };
}

async function play(options: { viewportMode: "2d" | "3d"; actors: SerializedActor[]; defaultCamera?: string; points: Vec3[]; screen: { x: number; y: number } }) {
  const settings = createDefaultSceneSettings();
  settings.defaultCameraActorId = options.defaultCamera ?? null;
  settings.cameraBounds2D = { width: 1600, height: 1200 };
  const variables = [
    ...options.points.flatMap((_, index) => [
      { name: `Screen${index}`, type: "vec2", defaultValue: { x: -1, y: -1 } },
      { name: `Behind${index}`, type: "bool", defaultValue: false },
    ]),
    { name: "Origin", type: "vec3", defaultValue: { x: 0, y: 0, z: 0 } },
    { name: "Direction", type: "vec3", defaultValue: { x: 0, y: 0, z: 0 } },
    { name: "Location", type: "vec3", defaultValue: { x: 0, y: 0, z: 0 } },
  ];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 1 / 60,
    playScene: { name: "Projection", viewportMode: options.viewportMode, settings, folders: [], actors: [
      createActor("player", "Player", { classId: "Player" }) as SerializedActor,
      ...options.actors,
    ] },
  });
  await runtime.loadScripts([compileClassScript({
    registry, classId: "Player", graph: projectionGraph(options.points, options.screen), variables: variables as never,
  })]);
  await runtime.realizePlayWorld();
  runtime.applySceneLayerResize(800, 600, 800, 600);
  runtime.start();
  runtime.tick();
  const player = runtime.getWorld().findActor("player")!;
  return { runtime, v: (name: string) => player.getVariable(classVariableKey(name)) as never };
}

const near = (value: { x: number; y: number; z?: number }) => {
  const round = (x: number) => Math.round(x * 1000) / 1000 + 0;
  return value.z === undefined ? { x: round(value.x), y: round(value.y) } : { x: round(value.x), y: round(value.y), z: round(value.z) };
};

/** A perspective camera at the origin looking along +Z, 90° vertical field of view, near clip 10. */
const perspectiveCamera = createActor("camera", "Camera", {
  components: [{ id: "camera-component", classId: "CameraComponent", properties: {
    projectionMode: "perspective", fieldOfView: 90, nearClip: 10, farClip: 100000,
  } }] as never,
});

describe("Project World to Screen and Deproject Screen to World", () => {
  it("project through the possessed perspective camera in game view pixels, and deproject to a ray from its near plane", async () => {
    const run = await play({
      viewportMode: "3d", actors: [perspectiveCamera], defaultCamera: "camera",
      points: [{ x: 0, y: 0, z: 500 }, { x: 500, y: 250, z: 500 }],
      screen: { x: 700, y: 300 },
    });
    try {
      // 800 × 600: a vertical field of view of 90° spans ±1 of depth up and ±4/3 across.
      expect(near(run.v("Screen0"))).toEqual({ x: 400, y: 300 });
      expect(run.v("Behind0")).toBe(false);
      expect(near(run.v("Screen1"))).toEqual({ x: 700, y: 150 });
      expect(run.v("Behind1")).toBe(false);
      expect(near(run.v("Origin"))).toEqual({ x: 10, y: 0, z: 10 });
      expect(near(run.v("Direction"))).toEqual({ x: 0.707, y: 0, z: 0.707 });
      // In a 3D Scene the World Location is the World Origin.
      expect(near(run.v("Location"))).toEqual({ x: 10, y: 0, z: 10 });
    } finally {
      run.runtime.stop();
    }
  });

  it("reports a point behind the camera, its Screen Position mirrored through the view's centre", async () => {
    const run = await play({
      viewportMode: "3d", actors: [perspectiveCamera], defaultCamera: "camera",
      points: [{ x: 100, y: 0, z: -500 }],
      screen: { x: 400, y: 300 },
    });
    try {
      expect(run.v("Behind0")).toBe(true);
      expect(near(run.v("Screen0"))).toEqual({ x: 340, y: 300 });
    } finally {
      run.runtime.stop();
    }
  });

  it("round-trips a screen point: a point along the deprojected ray projects back onto it", async () => {
    const run = await play({
      viewportMode: "3d", actors: [perspectiveCamera], defaultCamera: "camera",
      // Origin + Direction × 1000 for the screen point (250, 450).
      points: [],
      screen: { x: 250, y: 450 },
    });
    try {
      const origin = run.v("Origin") as Vec3;
      const direction = run.v("Direction") as Vec3;
      const along = { x: origin.x + direction.x * 1000, y: origin.y + direction.y * 1000, z: origin.z + direction.z * 1000 };
      run.runtime.stop();
      const back = await play({ viewportMode: "3d", actors: [perspectiveCamera], defaultCamera: "camera", points: [along], screen: { x: 0, y: 0 } });
      try {
        expect(near(back.v("Screen0"))).toEqual({ x: 250, y: 450 });
        expect(back.v("Behind0")).toBe(false);
      } finally {
        back.runtime.stop();
      }
    } finally {
      run.runtime.stop();
    }
  });

  it("project and deproject through the 2D Layer Camera's orthographic view, to the point on the 2D plane", async () => {
    const run = await play({
      viewportMode: "2d", actors: [],
      // Camera Bounds 1600 × 1200 fill the 800 × 600 view: two world units per pixel, Y up.
      points: [{ x: 400, y: 300, z: 0 }, { x: -800, y: 0, z: 25 }],
      screen: { x: 600, y: 150 },
    });
    try {
      expect(near(run.v("Screen0"))).toEqual({ x: 600, y: 150 });
      expect(run.v("Behind0")).toBe(false);
      // Z-Order does not move a point on an orthographic view.
      expect(near(run.v("Screen1"))).toEqual({ x: 0, y: 300 });
      expect(run.v("Behind1")).toBe(false);
      expect(near(run.v("Direction"))).toEqual({ x: 0, y: 0, z: 1 });
      expect(near(run.v("Location"))).toEqual({ x: 400, y: 300, z: 0 });
    } finally {
      run.runtime.stop();
    }
  });
});
