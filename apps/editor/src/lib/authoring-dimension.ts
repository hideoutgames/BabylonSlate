import type { AssetRegistry } from "@haptic/assets";
import type { PhysicsWorldKind, SerializedScene, ViewportMode } from "@haptic/core";

/** What new Scenes and Classes are made for: a Scene's Viewport and Physics World. */
export interface AuthoringDimension {
  viewportMode: ViewportMode;
  physicsWorld: PhysicsWorldKind;
}

type SceneFields = { viewportMode?: ViewportMode; settings?: Partial<SerializedScene["settings"]> };
type OpenTab = { id?: string; ref: { kind: string; path?: string }; content: unknown };
type SceneRegistry = Pick<AssetRegistry, "getByGuid" | "getByPath" | "readAssetDocument">;

/** The Scene the project's new content goes by, as its content, its asset guid while no tab holds it, or null for none. */
export type FollowedScene = { scene: SceneFields } | { guid: string } | null;

const DEFAULT_DIMENSION: AuthoringDimension = { viewportMode: "3d", physicsWorld: "3d" };

function sceneDimension(scene: SceneFields): AuthoringDimension {
  return {
    viewportMode: scene.viewportMode === "2d" ? "2d" : "3d",
    physicsWorld: scene.settings?.physicsWorld === "2d" ? "2d" : "3d",
  };
}

/** The open Scene tab (the active one, else the first), whether or not its content is read yet, else the Startup Scene. */
export function followedScene(
  documents: readonly OpenTab[],
  activeDocumentId: string | null,
  startupSceneGuid: string | null | undefined,
  registry: SceneRegistry | null,
): FollowedScene {
  const scenes = documents.filter((doc) => doc.ref.kind === "scene");
  const tab = scenes.find((doc) => doc.id === activeDocumentId) ?? scenes[0];
  if (tab?.content) return { scene: tab.content as SceneFields };
  const guid = (tab?.ref.path ? registry?.getByPath(tab.ref.path)?.header.guid : undefined) ?? startupSceneGuid?.trim();
  return guid ? { guid } : null;
}

/** Dimensions read from Scene files, by the index entry they were read at: a written file has a new one. */
const read = new WeakMap<object, AuthoringDimension>();

/** What is known without reading a file: null for a Scene no tab holds until `readAuthoringDimension` has read it. */
export function knownAuthoringDimension(followed: FollowedScene, registry: SceneRegistry | null): AuthoringDimension | null {
  if (!followed) return DEFAULT_DIMENSION;
  if ("scene" in followed) return sceneDimension(followed.scene);
  const asset = registry?.getByGuid(followed.guid);
  // A Startup Scene that is gone decides nothing.
  return asset ? read.get(asset) ?? null : DEFAULT_DIMENSION;
}

/** The dimension of `followed`, reading its file when no tab holds it. A Scene that cannot be read counts as none. */
export async function readAuthoringDimension(followed: FollowedScene, registry: SceneRegistry | null): Promise<AuthoringDimension> {
  const known = knownAuthoringDimension(followed, registry);
  if (known || !followed || !("guid" in followed) || !registry) return known ?? DEFAULT_DIMENSION;
  const asset = registry.getByGuid(followed.guid);
  try {
    const dimension = sceneDimension((await registry.readAssetDocument(followed.guid)).payload as SceneFields);
    if (asset) read.set(asset, dimension);
    return dimension;
  } catch {
    return DEFAULT_DIMENSION;
  }
}
