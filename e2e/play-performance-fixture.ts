import type { Page } from "@playwright/test";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  identitySerializedTransform,
  normalizeRenderingQuality,
  normalizeShadowSettings,
  PROJECT_FILE,
  RENDER_QUALITY_PROFILES,
  type QualityLevel,
  type ScalabilitySettings,
  type SerializedScene,
} from "../packages/core/src/index.ts";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";

/** What the room holds besides its own actors, to see how the page's work per frame grows with a game. */
export type RoomCrowd = {
  /** Actors whose Event Tick moves them a little every frame. */
  movers: number;
  /** Actors that never move. */
  still: number;
  /** Actors spawned every frame, each destroyed a second later. */
  spawns: number;
};
const NO_CROWD: RoomCrowd = { movers: 0, still: 0, spawns: 0 };

/** Runtime primitives only: a lit room with static casters and settling dynamic spheres. */
export function playPerformanceRoom(crowd: RoomCrowd = NO_CROWD): SerializedScene {
  const scene = { ...createDefaultScene(), name: "Play Performance Route" };
  const box = (
    id: string,
    position: [number, number, number],
    scale: [number, number, number],
  ) =>
    createActor(id, id, {
      transform: { ...identitySerializedTransform(), position, scale },
      components: [createMeshComponent(`${id}-mesh`, "box", "simple")],
    });
  scene.actors.push(box("Floor", [0, -125, 0], [44, 0.5, 44]));
  scene.actors.push(box("Back Wall", [0, 300, 2200], [44, 8, 0.5]));
  scene.actors.push(box("Left Wall", [-2200, 300, 0], [0.5, 8, 44]));
  scene.actors.push(box("Right Wall", [2200, 300, 0], [0.5, 8, 44]));
  // 12 x 8 caster grid with deterministic height variation.
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 12; column += 1) {
      const index = row * 12 + column;
      const height = 1 + ((index * 7) % 5) * 0.5;
      scene.actors.push(
        box(
          `Caster ${index}`,
          [column * 320 - 1760, (height / 2 - 1) * 100, row * 320 - 1120],
          [0.8, height, 0.8],
        ),
      );
    }
  }
  // Dynamic spheres exercise the worker tick and snapshot application.
  for (let index = 0; index < 16; index += 1) {
    scene.actors.push(
      createActor(`Sphere ${index}`, `Sphere ${index}`, {
        transform: {
          ...identitySerializedTransform(),
          position: [(index % 4) * 400 - 600, 600 + (index % 3) * 200, Math.floor(index / 4) * 400 - 600],
        },
        components: [
          createMeshComponent(`sphere-${index}-mesh`, "sphere", "simple"),
          {
            id: `sphere-${index}-body`,
            classId: "RigidBodyComponent",
            properties: { motionType: "dynamic", mass: 1, gravityScale: 1 },
          },
        ],
      }),
    );
  }
  // A flat field in front of the camera, 1 m apart: small boxes without collision, so what they cost is theirs alone.
  const field = crowd.movers + crowd.still, columns = Math.ceil(Math.sqrt(field));
  for (let index = 0; index < field; index += 1) {
    scene.actors.push(createActor(`Field ${index}`, `Field ${index}`, {
      // Movers and still actors alternate as evenly as their numbers allow.
      classId: Math.floor((index + 1) * crowd.movers / field) > Math.floor(index * crowd.movers / field) ? "PerfMover" : "Actor",
      transform: { ...identitySerializedTransform(), position: [(index % columns - columns / 2) * 100, -60, Math.floor(index / columns) * 100 - 1800], scale: [0.3, 0.3, 0.3] },
      components: [createMeshComponent(`field-${index}-mesh`, "box", "none")],
    }));
  }
  if (crowd.spawns > 0) scene.actors.push(createActor("Spawner", "Spawner", { classId: "PerfSpawner" }));
  const light = (
    id: string,
    kind: "point" | "spot",
    position: [number, number, number],
  ) =>
    createActor(id, id, {
      transform: {
        ...identitySerializedTransform(),
        position,
        rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2],
      },
      components: [
        {
          id: `${id}-light`,
          classId: "LightComponent",
          properties: {
            lightKind: kind,
            color: [1, 0.95, 0.85],
            intensity: 2,
            range: 1600,
            innerAngle: 35,
            outerAngle: 70,
            enabled: true,
            castShadows: true,
          },
        },
      ],
    });
  scene.actors.push(light("Spot 0", "spot", [-800, 700, 0]), light("Spot 1", "spot", [800, 700, 0]));
  for (let index = 0; index < 6; index += 1)
    scene.actors.push(light(`Point ${index}`, "point", [(index % 3) * 1200 - 1200, 400, Math.floor(index / 3) * 1200 - 600]));
  const camera = scene.actors.find((actor) => actor.id === scene.settings.defaultCameraActorId);
  if (camera) {
    // Behind the room, pitched ~20 degrees down so walls, casters and spheres are all in frame.
    camera.transform = {
      ...identitySerializedTransform(),
      position: [0, 900, -3000],
      rotation: [Math.sin(Math.PI / 18), 0, 0, Math.cos(Math.PI / 18)],
    };
  }
  return scene;
}

/** The Classes of a crowded room, by file: only those it uses. */
async function crowdClassFiles({ movers, spawns }: RoomCrowd): Promise<Map<string, Uint8Array>> {
  const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
  const wire = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
    ({ id: `${source}.${sourceHandle}>${target}.${targetHandle}`, source, sourceHandle, target, targetHandle });
  const spawners = Array.from({ length: spawns }, (_, index) => `spawn-${index}`);
  const classes = [
    { name: "PerfMover", guid: "00000000-0000-4000-8000-000000000a01", used: movers > 0, components: [], nodes: [
      node("tick", "flow.event.tick"), node("move", "transform.addWorldOffset"), node("step", "vector.make3", { "default:x": 0.05, "default:y": 0, "default:z": 0 }),
    ], edges: [wire("tick", "execOut", "move", "execIn"), wire("step", "out", "move", "offset")] },
    { name: "PerfShot", guid: "00000000-0000-4000-8000-000000000a02", used: spawns > 0, components: [createMeshComponent("shot-mesh", "sphere", "none")], nodes: [
      node("begin", "flow.event.beginPlay"), node("wait", "timers.delay", { "default:duration": 1 }), node("end", "actor.destroy"),
    ], edges: [wire("begin", "execOut", "wait", "execIn"), wire("wait", "execOut", "end", "execIn")] },
    { name: "PerfSpawner", guid: "00000000-0000-4000-8000-000000000a03", used: spawns > 0, components: [], nodes: [
      node("tick", "flow.event.tick"), ...spawners.map((id) => node(id, "actor.spawn", { "default:classId": "PerfShot" })),
    ], edges: spawners.map((id, index) => wire(spawners[index - 1] ?? "tick", "execOut", id, "execIn")) },
  ];
  const version = createDefaultMigrationRegistry().currentVersion("Class");
  return new Map(await Promise.all(classes.filter(({ used }) => used).map(async ({ name, guid, nodes, edges, components }) => [
    `assets/${name}.class.hasset`,
    await encodeAssetDocument({ guid, type: "Class", name, version, payload: { nodes, edges, members: [], components } }, { parentClass: "Actor" }),
  ] as const)));
}

/**
 * Minimal project files at the requested quality level. `HAPTIC_PERF_RENDER_MODE`
 * (`cel`) flips the render mode.
 */
/** The route's project: the minimal project, in CEL when `HAPTIC_PERF_RENDER_MODE=cel`. */
export async function performanceProjectFiles(crowd: RoomCrowd = NO_CROWD) {
  const files = new Map(await minimalProjectFiles());
  for (const [path, bytes] of await crowdClassFiles(crowd)) files.set(path, bytes);
  const projectBytes = files.get(PROJECT_FILE);
  if (!projectBytes) throw new Error(`Minimal project has no ${PROJECT_FILE}`);
  const project = JSON.parse(new TextDecoder().decode(projectBytes)) as {
    settings: Record<string, unknown>;
  };
  project.settings.render = {
    ...(project.settings.render as Record<string, unknown> | undefined),
    ...(process.env.HAPTIC_PERF_RENDER_MODE === "cel" ? { mode: "cel" } : {}),
  };
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  return files;
}

/**
 * The device Scalability (Engine Settings) a route runs at: `level`'s quality profile with the default Shadows. Quality
 * belongs to the device, so it is seeded into Engine Settings (`openMinimalTestProject`'s `scalability`), never the project.
 */
export function scalabilityAt(level: QualityLevel): ScalabilitySettings {
  return { quality: normalizeRenderingQuality(RENDER_QUALITY_PROFILES[level]), shadows: normalizeShadowSettings(undefined) };
}

/** Unmasked adapter strings from a probe canvas on this page. */
export async function graphicsAdapter(page: Page) {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (!gl) return { api: null, renderer: null, vendor: null };
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const result = {
      api: gl instanceof WebGL2RenderingContext ? "webgl2" : "webgl",
      renderer: info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER)),
      vendor: info ? String(gl.getParameter(info.UNMASKED_VENDOR_WEBGL)) : String(gl.getParameter(gl.VENDOR)),
    };
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return result;
  });
}

export function distribution(values: number[]) {
  const sorted = values.filter((value) => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
  const percentile = (fraction: number) => sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] ?? null;
  const mean = sorted.length ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length : null;
  return {
    samples: sorted.length,
    meanMs: mean,
    medianMs: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
    longestMs: sorted.at(-1) ?? null,
  };
}
