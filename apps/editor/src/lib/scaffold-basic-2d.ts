import {
  createDefaultSpritePayload,
  newAssetGuid,
  type AssetRegistry,
} from "@haptic/assets";
import {
  createActor,
  identitySerializedTransform,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedScene,
} from "@haptic/core";
import { defaultPropertiesFor } from "../panels/add-component-catalog";
import { buildNewAssetResult, newAssetFileName } from "./content-browser-helpers";
import { robotFramePath } from "./feature-test/engine-content-files";
import { withDocumentPayload } from "./scaffold-empty-3d";

/**
 * Basic 2D starter content: the Kenney toon robot's idle frame (CC0, `engine-content/kenney-assets/Platformer`, which
 * Feature Test also imports, so the editor build already publishes it) as a Texture and a Sprite, shown by the
 * starter Class's Sprite component and placed once in the starter scene.
 */
export const BASIC_2D_ROBOT_PATH = robotFramePath("idle");
export const BASIC_2D_ASSET_FOLDER = "Robot";
/** The imported Texture's name: its file stem. */
export const BASIC_2D_TEXTURE_NAME = "RobotIdle";
export const BASIC_2D_SPRITE_NAME = "Robot";
export const BASIC_2D_ACTOR_ID = "actor-robot";
/** The Class's Sprite row; the placed actor's row links to it by `sourceId`, so the scene opens in sync. */
const PREFAB_SPRITE_ID = "prefab-sprite";
const INSTANCE_SPRITE_ID = "component-sprite";
/** The placed robot's height in world units: the Sprite is about 110 tall and the Camera's model 50. */
const ROBOT_Y = -100;

function spriteComponent(id: string, spriteGuid: string): SerializedComponent {
  return {
    id,
    classId: "SpriteComponent",
    properties: { ...defaultPropertiesFor("SpriteComponent", "2d", "2d"), assetGuid: spriteGuid },
    parentId: null,
    transform: identitySerializedTransform(),
  };
}

/**
 * Imports the robot as a Texture and a Sprite under `assets/Robot`, gives the starter Class (`classGraph`, its
 * `classId`) a Sprite component showing it, and places that Class at the origin of `scene`, where the starter
 * camera looks. Returns the Class graph and scene to save.
 */
export async function applyBasic2DStarterScaffold(options: {
  registry: AssetRegistry;
  scene: SerializedScene;
  classGraph: SerializedGraph;
  classId: string;
  robotBytes: Uint8Array;
  /** The project's Pixels per Unit, which a new Sprite takes. */
  pixelsPerUnit: number;
}): Promise<{ classGraph: SerializedGraph; scene: SerializedScene }> {
  const { registry } = options;
  // Pixel Art usage keeps the exact image (no compression job at creation), as for every Sprite frame in Feature
  // Test; the project's Nearest Texture Filtering still decides how it is sampled.
  const imported = await registry.importFile(
    "project",
    BASIC_2D_ASSET_FOLDER,
    `${BASIC_2D_TEXTURE_NAME}.png`,
    options.robotBytes,
    { nearestTextures: true },
  );
  const texture = imported.find((asset) => asset.header.type === "Texture");
  if (!texture) throw new Error("The Basic 2D robot import did not create a Texture.");
  const spriteGuid = newAssetGuid();
  const spritePayload = { ...createDefaultSpritePayload(options.pixelsPerUnit), textureGuid: texture.header.guid };
  await registry.createAsset(
    "project",
    `${BASIC_2D_ASSET_FOLDER}/${newAssetFileName("Sprite", BASIC_2D_SPRITE_NAME)}`,
    withDocumentPayload(
      {
        ...buildNewAssetResult({ type: "Sprite", name: BASIC_2D_SPRITE_NAME, guid: spriteGuid, parentClass: null }),
        dependencies: [texture.header.guid],
      },
      spritePayload as unknown as Record<string, unknown>,
    ),
  );
  const template = spriteComponent(PREFAB_SPRITE_ID, spriteGuid);
  const placed = createActor(BASIC_2D_ACTOR_ID, BASIC_2D_SPRITE_NAME, {
    classId: options.classId,
    // Below the middle of the view, clear of the Camera's model, which the editor draws over whatever stands there.
    transform: { ...identitySerializedTransform(), position: [0, ROBOT_Y, 0] },
    components: [{ ...spriteComponent(INSTANCE_SPRITE_ID, spriteGuid), sourceId: PREFAB_SPRITE_ID }],
  });
  return {
    classGraph: { ...options.classGraph, components: [template] },
    scene: { ...options.scene, actors: [placed, ...options.scene.actors] },
  };
}
