import {
  createDefaultAnimGraph,
  createStateGraph,
  patchStateGraph,
  type AnimGraphDocument,
} from "@haptic/anim-graph";
import {
  DOCUMENT_CHUNK_ID,
  collectAssetDependencyMetadata,
  newAssetGuid,
  normalizeAnimationPayload,
  normalizeModelImportScale,
  normalizeSkeletonPayload,
  type AssetRegistry,
  type ImportResult,
} from "@haptic/assets";
import { decodeHasset, encodeHasset } from "@haptic/assets/hasset";
import {
  createActor,
  createMeshComponent,
  identitySerializedTransform,
  lookAtRotation,
  PRIMITIVE_MESH_DIMENSIONS,
  UNITS_PER_METRE,
  type QuaternionTuple,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedScene,
} from "@haptic/core";
import {
  parseColliderProperties,
  parseRigidBodyProperties,
} from "@haptic/physics/component-props";
import {
  buildNewAssetResult,
  newAssetFileName,
} from "./content-browser-helpers";

export const MANNEQUIN_CLASS_FILE = "Mannequin.class.hasset";
export const MANNEQUIN_ASSET_FOLDER = "Mannequin";
export const MANNEQUIN_CLASS_ID = "Mannequin";
export const MANNEQUIN_ACTOR_ID = "actor-1";
/** The model faces +Z; turn it toward the default Camera on the -Z side. */
const MANNEQUIN_ROTATION: QuaternionTuple = [0, 1, 0, 0];

/**
 * Kenney Mannequin is 2.7 units tall at Import Scale 1 (rest pose, origin at the feet), and its
 * torso and head are 0.8 wide. The capsule spans exactly its height: 2 * (radius + halfHeight).
 * Both are at Import Scale 1; the scaffold multiplies them by the import's scale.
 */
export const MANNEQUIN_CAPSULE_RADIUS = 0.5;
export const MANNEQUIN_CAPSULE_HALF_HEIGHT = 0.85;

/** Mannequin Class prefab row ids; `actor-1`'s rows link to them by `sourceId`. */
const PREFAB_ID_PREFIX = "prefab-";
const PREFAB_MESH_ID = `${PREFAB_ID_PREFIX}mesh`;
const PREFAB_ANIM_GRAPH_ID = `${PREFAB_ID_PREFIX}anim-graph`;

/**
 * The capsule rows. Instance rows (`sourceIdPrefix` set) link to the Class
 * prefab rows, so opening the Scene finds them in sync and leaves it clean.
 */
function mannequinPhysicsComponents(idPrefix: string, importScale: number, sourceIdPrefix?: string): SerializedComponent[] {
  const radius = MANNEQUIN_CAPSULE_RADIUS * importScale;
  const halfHeight = MANNEQUIN_CAPSULE_HALF_HEIGHT * importScale;
  const source = (name: string) => sourceIdPrefix ? { sourceId: `${sourceIdPrefix}${name}` } : {};
  // The authored Rigid Body tuning; axis locks stay unset (off).
  const rigidBodyTuningDefaults = () => {
    const { mass, linearDamping, angularDamping } = parseRigidBodyProperties({});
    return { mass, linearDamping, angularDamping };
  };
  return [
    {
      id: `${idPrefix}rigid-body`,
      classId: "RigidBodyComponent",
      properties: {
        ...rigidBodyTuningDefaults(),
        motionType: "kinematic",
        gravityScale: 0,
      },
      parentId: null,
      transform: identitySerializedTransform(),
      ...source("rigid-body"),
    },
    {
      id: `${idPrefix}collider`,
      classId: "ColliderComponent",
      properties: {
        ...withoutBlocks(parseColliderProperties(
          {
            shape: { kind: "capsule", radius, halfHeight },
          },
          "3d",
        )),
      },
      parentId: null,
      transform: {
        ...identitySerializedTransform(),
        position: [0, radius + halfHeight, 0],
      },
      ...source("collider"),
    },
  ];
}

export function withDocumentPayload(
  result: ImportResult,
  payload: Record<string, unknown>,
): ImportResult {
  return {
    ...result,
    payload,
    chunks: [
      {
        id: DOCUMENT_CHUNK_ID,
        kind: "document",
        mime: "application/json",
        data: new TextEncoder().encode(JSON.stringify(payload)),
      },
    ],
  };
}

function idleAnimationFromImport(
  created: ReturnType<AssetRegistry["list"]>,
): ReturnType<AssetRegistry["list"]>[number] | undefined {
  return created.find((asset) => {
    if (asset.header.type !== "Animation") return false;
    return (
      normalizeAnimationPayload(asset.header.payload).clipName.toLowerCase() ===
      "idle"
    );
  });
}

function replaceDefaultCubeActor(
  scene: SerializedScene,
  options: { modelGuid: string; graphGuid: string; importScale: number },
): SerializedScene {
  return {
    ...scene,
    actors: scene.actors.map((actor) => {
      if (actor.id !== MANNEQUIN_ACTOR_ID) return actor;
      const mesh =
        actor.components.find(
          (component) => component.classId === "MeshComponent",
        ) ?? createMeshComponent("component-1", "box");
      return {
        ...actor,
        name: MANNEQUIN_CLASS_ID,
        classId: MANNEQUIN_CLASS_ID,
        transform: { ...actor.transform, rotation: MANNEQUIN_ROTATION },
        components: [
          {
            ...mesh,
            properties: {
              ...mesh.properties,
              assetGuid: options.modelGuid,
            },
            sourceId: PREFAB_MESH_ID,
          },
          {
            id: "component-anim-graph",
            classId: "AnimationGraphComponent",
            properties: { graphGuid: options.graphGuid },
            parentId: null,
            transform: identitySerializedTransform(),
            sourceId: PREFAB_ANIM_GRAPH_ID,
          },
          ...mannequinPhysicsComponents("component-", options.importScale, PREFAB_ID_PREFIX),
        ],
      };
    }),
  };
}

/**
 * Import Kenney Mannequin (hierarchy rig), write Class + idle Anim Graph, and
 * replace the default empty Actor. `createDefaultScene()` itself stays an
 * empty Actor (editor `default.png` at the pivot).
 */
export async function applyKenneyMannequinEmptyScaffold(options: {
  registry: AssetRegistry;
  scene: SerializedScene;
  mannequinBytes: Uint8Array;
  modelImportScale?: number;
}): Promise<SerializedScene> {
  const importScale = normalizeModelImportScale(options.modelImportScale);
  const created = await options.registry.importFile(
    "project",
    MANNEQUIN_ASSET_FOLDER,
    "mannequin.glb",
    options.mannequinBytes,
    { modelImportScale: options.modelImportScale },
  );
  const model = created.find((asset) => asset.header.type === "Model");
  const skeleton = created.find((asset) => asset.header.type === "Skeleton");
  if (!model) {
    throw new Error("Kenney Mannequin import did not create a Model.");
  }
  if (!skeleton) {
    throw new Error("Kenney Mannequin import did not create a Skeleton.");
  }
  // The template intentionally uses a lit material; the import keeps the file's unlit shading.
  const registry = options.registry;
  const storage = registry.storageFor("project");
  const blobs = registry.blobsFor("project");
  const materials = created.filter((asset) => asset.header.type === "Material");
  for (const asset of materials) {
    const decoded = await decodeHasset(
      await storage.readBinary(asset.path),
      (hash) => blobs.readBlob(hash),
    );
    const documentBytes = decoded.chunks.get(DOCUMENT_CHUNK_ID);
    const payload = documentBytes
      ? JSON.parse(new TextDecoder().decode(documentBytes)) as Record<string, unknown>
      : { ...decoded.header.payload };
    payload.shadingModel = "pbr";
    const nodes = payload.nodes as Array<{ id: string; properties: Record<string, unknown> }>;
    for (const node of nodes) {
      if (node.id === "metallic-factor") node.properties.value = [0];
      if (node.id === "roughness-factor") node.properties.value = [0.8];
    }
    const chunks = decoded.header.chunks.map((chunk) => ({
      id: chunk.id, kind: chunk.kind, mime: chunk.mime,
      data: chunk.id === DOCUMENT_CHUNK_ID
        ? new TextEncoder().encode(JSON.stringify(payload))
        : decoded.chunks.get(chunk.id)!,
    }));
    await storage.writeBinary(asset.path, await encodeHasset({
      header: {
        ...decoded.header,
        ...collectAssetDependencyMetadata(decoded.header.type, payload, {
          dependencies: decoded.header.dependencies,
          parentClass: decoded.header.parentClass,
        }),
        payload,
      },
      chunks,
      writeBlob: (hash, data) => blobs.writeBlob(hash, data),
    }));
    await registry.reindexPath(asset.path);
  }
  const kind = normalizeSkeletonPayload(skeleton.header.payload).kind;
  if (kind !== "hierarchy") {
    throw new Error(
      `Kenney Mannequin must import as a hierarchy Skeleton (got ${kind}).`,
    );
  }
  const idle = idleAnimationFromImport(created);
  if (!idle) {
    throw new Error("Kenney Mannequin is missing an idle Animation.");
  }
  const idlePayload = normalizeAnimationPayload(idle.header.payload);

  const graphGuid = newAssetGuid();
  const defaults = createDefaultAnimGraph(MANNEQUIN_CLASS_ID, {
    dimension: "3d",
    skeletonGuid: skeleton.header.guid,
  });
  // The Idle state plays the Mannequin's idle Animation.
  const animGraph: AnimGraphDocument = patchStateGraph(defaults, "idle", createStateGraph("3d", {
    assetGuid: idle.header.guid,
    clipName: idlePayload.clipName,
    ...(idlePayload.durationMs ? { durationMs: idlePayload.durationMs } : {}),
  }));
  const graphResult = withDocumentPayload(
    {
      ...buildNewAssetResult({
        type: "AnimationGraph3D",
        name: MANNEQUIN_CLASS_ID,
        guid: graphGuid,
        parentClass: null,
      }),
      dependencies: [idle.header.guid, skeleton.header.guid],
    },
    animGraph as unknown as Record<string, unknown>,
  );

  const mesh = createMeshComponent(PREFAB_MESH_ID, "box");
  mesh.properties.assetGuid = model.header.guid;
  const classPayload = buildNewAssetResult({
    type: "Class",
    name: MANNEQUIN_CLASS_ID,
    guid: newAssetGuid(),
    parentClass: "Actor",
  });
  const classGraph = classPayload.payload as unknown as SerializedGraph;
  classGraph.components = [
    mesh,
    {
      id: PREFAB_ANIM_GRAPH_ID,
      classId: "AnimationGraphComponent",
      properties: { graphGuid },
      parentId: null,
      transform: identitySerializedTransform(),
    },
    ...mannequinPhysicsComponents(PREFAB_ID_PREFIX, importScale),
  ];
  const classResult = withDocumentPayload(
    {
      ...classPayload,
      dependencies: [model.header.guid, graphGuid],
    },
    classGraph as unknown as Record<string, unknown>,
  );

  await options.registry.createAsset(
    "project",
    `${MANNEQUIN_ASSET_FOLDER}/${newAssetFileName("AnimationGraph3D", MANNEQUIN_CLASS_ID)}`,
    graphResult,
  );
  await options.registry.createAsset(
    "project",
    newAssetFileName("Class", MANNEQUIN_CLASS_ID),
    classResult,
  );

  return replaceDefaultCubeActor(options.scene, {
    modelGuid: model.header.guid,
    graphGuid,
    importScale,
  });
}

/** The floor's size in centimetres: 100 m across, room to walk and what a NavMesh bakes. */
const FLOOR_SIZE = [100 * UNITS_PER_METRE, 0.2 * UNITS_PER_METRE, 100 * UNITS_PER_METRE] as const;
/**
 * How many times the floor's width the ground around it is: 1 km across, so its edges lie in the haze at the horizon
 * and no view shows a floating slab. Navigation leaves it out: a NavMesh without Bake Bounds fails on a square
 * kilometre of cells.
 */
const HORIZON_SCALE = 10;
/**
 * The ground around the floor lies this far under it, inside the floor's thickness. Software renderers (SwiftShader)
 * interpolate depth across its kilometre-wide triangles with an error of several centimetres: a smaller gap lets it
 * draw over the whole floor, black in the floor's own shadow.
 */
const HORIZON_DROP = 0.1 * UNITS_PER_METRE;

/** Where Basic 3D's camera stands and looks (metres): near the Mannequin at eye height, a little to its shaded side. */
const STARTER_CAMERA = { position: [2.1, 1.9, -5.4], target: [0.15, 1.45, 0] } as const;

/** Basic 3D's game camera, close enough that the Mannequin fills the picture Play opens on. */
export function withStarterCamera(scene: SerializedScene): SerializedScene {
  const [position, target] = [STARTER_CAMERA.position, STARTER_CAMERA.target].map((point) =>
    point.map((value) => value * UNITS_PER_METRE) as [number, number, number]) as [[number, number, number], [number, number, number]];
  return {
    ...scene,
    actors: scene.actors.map((actor) => actor.id === scene.settings.defaultCameraActorId
      ? { ...actor, transform: { ...actor.transform, position, rotation: lookAtRotation(position, target) } }
      : actor),
  };
}

/**
 * Basic 3D's floor under the Mannequin's feet, an engine box: something to stand on, and to take its shadow. Its second
 * Mesh carries the ground on to the horizon.
 */
export function withStarterFloor(scene: SerializedScene): SerializedScene {
  const { size } = PRIMITIVE_MESH_DIMENSIONS;
  const horizon = createMeshComponent("component-floor-horizon", "box", "simple");
  horizon.name = "Ground to the Horizon";
  horizon.properties.affectsNavigation = "never";
  // Relative to the actor, whose scale makes its own box the floor.
  horizon.transform = {
    ...identitySerializedTransform(),
    position: [0, -HORIZON_DROP / (FLOOR_SIZE[1] / size), 0],
    scale: [HORIZON_SCALE, 1, HORIZON_SCALE],
  };
  const floor = createActor("actor-floor", "Floor", {
    transform: {
      ...identitySerializedTransform(),
      position: [0, -FLOOR_SIZE[1] / 2, 0],
      scale: [FLOOR_SIZE[0] / size, FLOOR_SIZE[1] / size, FLOOR_SIZE[2] / size],
    },
    components: [createMeshComponent("component-floor", "box", "simple"), horizon],
  });
  return { ...scene, actors: [...scene.actors, floor] };
}

/** A 3D Collider's properties: Blocks and Affects Navigation are 2D only. */
function withoutBlocks<T extends { blocks?: unknown; affectsNavigation?: unknown }>(properties: T): Omit<T, "blocks" | "affectsNavigation"> {
  const rest: Partial<T> = { ...properties };
  delete rest.blocks;
  delete rest.affectsNavigation;
  return rest as Omit<T, "blocks" | "affectsNavigation">;
}
