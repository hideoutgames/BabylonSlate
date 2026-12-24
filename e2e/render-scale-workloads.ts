import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  identitySerializedTransform,
  type SerializedActor,
  type SerializedScene,
} from "../packages/core/src/index.ts";
import type { FeatureTestSceneName } from "./feature-test-project";

/**
 * Scenes far larger than the starter's, for `feature-test-perf-route.spec.ts` (`HAPTIC_PERF_WORKLOADS`, a comma list of
 * `name:count`, or `name:count:orbit` for a camera that never stands still): each replaces the content of a Feature Test scene with `count` copies of one thing, taking what needs
 * assets (a Class, a Particle System, a decal Material, a sprite) from an actor of that scene.
 */
type Workload = {
  /** The scene opened for its actors, whose content the workload replaces. */
  source: FeatureTestSceneName;
  count: number;
  build: (count: number, source: SerializedScene) => SerializedScene;
};

type Vec3 = [number, number, number];

/** A grid of `count` points `spacing` apart, centred on the origin, nearest rows last. */
function grid(count: number, spacing: number): Array<[number, number]> {
  const side = Math.ceil(Math.sqrt(count));
  return Array.from({ length: count }, (_, index) => [
    ((index % side) - (side - 1) / 2) * spacing,
    (Math.floor(index / side) - (side - 1) / 2) * spacing,
  ]);
}

function template(source: SerializedScene, id: string): SerializedActor {
  const actor = source.actors.find((entry) => entry.id === id);
  if (!actor) throw new Error(`The workload's scene has no actor "${id}".`);
  return actor;
}

/** A copy of `actor` at `position`, its own and its components' ids renamed together. */
function copyOf(actor: SerializedActor, id: string, position: Vec3): SerializedActor {
  const copy = JSON.parse(JSON.stringify(actor).replaceAll(actor.id, id)) as SerializedActor;
  return { ...copy, name: id, parentId: null, folderId: null, transform: { ...copy.transform, position } };
}

function box(id: string, position: Vec3, scale: Vec3, materialGuid: string | null, kind = "box"): SerializedActor {
  const mesh = createMeshComponent(`${id}-mesh`, kind);
  mesh.properties.materialGuid = materialGuid;
  return createActor(id, id, { transform: { ...identitySerializedTransform(), position, scale }, components: [mesh] });
}

/** A default lit 3D scene (sky, shadowed sun) whose camera looks down over a field `extent` wide. */
function field(name: string, extent: number, actors: SerializedActor[]): SerializedScene {
  const scene = createDefaultScene();
  const pitch = Math.PI / 7;
  const camera = scene.actors.find((actor) => actor.id === scene.settings.defaultCameraActorId)!;
  camera.transform = {
    ...camera.transform,
    position: [0, Math.max(600, extent * 0.3), -Math.max(900, extent * 0.6)],
    rotation: [Math.sin(pitch / 2), 0, 0, Math.cos(pitch / 2)],
  };
  return { ...scene, name, actors: [...scene.actors.filter((actor) => actor.id !== "actor-1"), ...actors] };
}

const floor = (extent: number, materialGuid: string | null) =>
  box("scale-floor", [0, -10, 0], [extent / 150, 0.1, extent / 150], materialGuid);

const surfaceGuid = (source: SerializedScene) =>
  template(source, "ft-mat-box").components[0]!.properties.materialGuid as string;

const KINDS = ["box", "sphere", "cylinder"] as const;

/** `count` still primitives of three shapes and two Materials: what the instance pool draws in a few batches. */
function statics(count: number, source: SerializedScene): SerializedScene {
  const extent = Math.ceil(Math.sqrt(count)) * 250;
  const surface = surfaceGuid(source);
  return field("Scale Static", extent, [
    floor(extent, surface),
    ...grid(count, 250).map(([x, z], index) =>
      box(`scale-${index}`, [x, 60, z], [0.7, 0.7 + (index % 5) * 0.2, 0.7], index % 2 ? surface : null, KINDS[index % 3])),
  ]);
}

/** Still primitives that each hold a Material copy of their own, so none share a draw. */
function unique(count: number, source: SerializedScene): SerializedScene {
  const extent = Math.ceil(Math.sqrt(count)) * 250;
  const surface = surfaceGuid(source);
  return field("Scale Unique", extent, [
    floor(extent, surface),
    ...grid(count, 250).map(([x, z], index) => {
      const actor = box(`scale-${index}`, [x, 60, z], [0.7, 0.7, 0.7], surface, KINDS[index % 3]);
      actor.components[0]!.materialInstance = {
        materialGuid: surface,
        parameters: { Tint: { kind: "color", value: [(index % 7) / 7, (index % 11) / 11, (index % 13) / 13, 1] } },
      };
      return actor;
    }),
  ]);
}

/** Copies of one actor of the source scene on a lit floor. */
const copies = (name: string, id: string, spacing: number, height: number) =>
  (count: number, source: SerializedScene): SerializedScene => {
    const extent = Math.ceil(Math.sqrt(count)) * spacing;
    const actor = template(source, id);
    return field(name, extent, [
      floor(extent, null),
      ...grid(count, spacing).map(([x, z], index) => copyOf(actor, `scale-${index}`, [x, height, z])),
    ]);
  };

/** `count` point and spot lights, one in eight casting shadows, over 400 still boxes. */
function lights(count: number, source: SerializedScene): SerializedScene {
  const extent = 20 * 300;
  const surface = surfaceGuid(source);
  const spacing = extent / Math.ceil(Math.sqrt(count));
  return field("Scale Lights", extent, [
    floor(extent, surface),
    ...grid(400, 300).map(([x, z], index) => box(`scale-box-${index}`, [x, 60, z], [0.7, 0.7, 0.7], surface)),
    ...grid(count, spacing).map(([x, z], index) =>
      createActor(`scale-${index}`, `scale-${index}`, {
        transform: { ...identitySerializedTransform(), position: [x + 70, 250, z + 70], rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] },
        components: [{
          id: `scale-${index}-light`,
          classId: "LightComponent",
          properties: {
            lightKind: index % 2 ? "spot" : "point", color: [0.4 + (index % 3) * 0.3, 0.8, 0.4 + (index % 5) * 0.15], intensity: 2,
            range: 500, innerAngle: 35, outerAngle: 70, enabled: true, castShadows: index % 8 === 0,
          },
        }],
      })),
  ]);
}

/** Copies of an actor of FT_2D in front of its Layer Camera, in the scene's own settings. */
const flat = (name: string, id: string, spacing: number) =>
  (count: number, source: SerializedScene): SerializedScene => {
    const actor = template(source, id);
    const cameras = source.actors.filter((entry) => entry.components.some((component) => component.classId === "CameraComponent"));
    return {
      ...source,
      name,
      folders: [],
      settings: { ...source.settings, sceneLayers: [], postProcessStack: [] },
      actors: [
        ...cameras.map((camera) => ({ ...camera, folderId: null, parentId: null })),
        ...grid(count, spacing).map(([x, y], index) => copyOf(actor, `scale-${index}`, [x, y, 0])),
      ],
    };
  };

const WORKLOADS: Record<string, Omit<Workload, "count"> & { count: number }> = {
  static: { source: "main", count: 10_000, build: statics },
  unique: { source: "main", count: 2_000, build: unique },
  movers: { source: "main", count: 1_000, build: copies("Scale Movers", "ft-scripting-spinner-1-1", 250, 120) },
  crowd: { source: "stress", count: 200, build: copies("Scale Crowd", "ft-anim-stress-1", 200, 0) },
  lights: { source: "main", count: 200, build: lights },
  particles: { source: "main", count: 100, build: copies("Scale Particles", "ft-fx-smoke", 300, 10) },
  decals: { source: "main", count: 500, build: copies("Scale Decals", "ft-render-decal-floor", 250, 0) },
  sprites: { source: "2d", count: 2_000, build: flat("Scale Sprites", "ft-2d-texture-sprite", 40) },
  tilemaps: { source: "2d", count: 25, build: flat("Scale Tilemaps", "ft-2d-tilemap", 600) },
  landscapes: { source: "world", count: 9, build: copies("Scale Landscapes", "ft-world-landscape", 12_000, 0) },
};

/** `scene` with its camera attached to a Spinner at the origin, so every frame draws another view of it. */
function orbiting(scene: SerializedScene, source: SerializedScene): SerializedScene {
  const pivot = copyOf(template(source, "ft-scripting-spinner-1-1"), "scale-orbit", [0, 0, 0]);
  return {
    ...scene,
    actors: [
      { ...pivot, components: pivot.components.filter((component) => component.classId !== "MeshComponent") },
      ...scene.actors.map((actor) => (actor.id === scene.settings.defaultCameraActorId ? { ...actor, parentId: pivot.id } : actor)),
    ],
  };
}

/** The workloads `spec` names (`static:20000,crowd`), an unknown name or count failing the run rather than measuring less. */
export function renderScaleWorkloads(spec: string): Array<Workload & { label: string }> {
  return spec.split(",").map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const [name = "", count, orbit] = entry.split(":");
    const workload = WORKLOADS[name];
    const size = count === undefined ? workload?.count : Number(count);
    if (!workload || !size || !Number.isInteger(size) || size < 1 || (orbit !== undefined && (orbit !== "orbit" || workload.source !== "main")))
      throw new Error(`HAPTIC_PERF_WORKLOADS has no "${entry}": use ${Object.keys(WORKLOADS).join(", ")}, each with an optional :count, and :count:orbit for one of the main scene's.`);
    if (!orbit) return { ...workload, count: size, label: `${name}-${size}` };
    return { ...workload, count: size, label: `${name}-${size}-orbit`, build: (total, source) => orbiting(workload.build(total, source), source) };
  });
}
