import { isThumbnailableAssetType, type IndexedAsset } from "@haptic/assets";
import type { FollowedModelFiles } from "../services/project-model-files";
import { createAssetThumbnailRevisionIndex } from "./asset-thumbnail-revision";
import { classDocumentShowsPrefab, classIdFromClassAsset, classParentLookup } from "./class-asset-lookup";
import type { ModelThumbnailJob } from "./model-thumbnail-queue";
import { tileThumbnailJobs } from "./tile-asset-thumbnails";

/** Textures first, then the other assets drawn without the Engine, so a new project's grid fills fastest. */
const ORDER: Record<string, number> = { Texture: 0, Sprite: 1, Tileset: 1, Tilemap: 1 };
const inOrder = (a: ModelThumbnailJob, b: ModelThumbnailJob): number => (ORDER[a.type!] ?? 2) - (ORDER[b.type!] ?? 2);

/** Material domains that draw no surface a capture could show: a particle's and a whole view's. */
const DOMAINS_WITHOUT_THUMBNAIL: ReadonlySet<unknown> = new Set(["particle", "postProcess"]);

/** Whether an asset of this saved header can have a thumbnail. A Class also needs a Prefab to show. */
export function assetHasThumbnail(header: IndexedAsset["header"]): boolean {
  return isThumbnailableAssetType(header.type) &&
    !(header.type === "Material" && DOMAINS_WITHOUT_THUMBNAIL.has(header.payload?.domain));
}

/**
 * Generation jobs for those of `guids` that have thumbnails: Textures, Models,
 * Animations, Materials, Sprites, Tilesets, Tilemaps and actor Classes that
 * show a Prefab. Each carries its saved revision, so a later edit supersedes it.
 */
export async function thumbnailJobsFor(
  assets: readonly IndexedAsset[],
  guids: readonly string[],
  projectGuid: string,
  pixelsPerUnit?: number,
  options: { onlyIfMissing?: boolean } = {},
): Promise<ModelThumbnailJob[]> {
  const byGuid = new Map(assets.map((asset) => [asset.header.guid, asset]));
  const revisions = createAssetThumbnailRevisionIndex(assets, pixelsPerUnit);
  const jobs: ModelThumbnailJob[] = [];
  for (const guid of guids) {
    const asset = byGuid.get(guid);
    if (!asset || asset.placeholder) continue;
    const type = asset.header.type as NonNullable<ModelThumbnailJob["type"]>;
    if (!assetHasThumbnail(asset.header)) continue;
    // A Class without a Prefab (a component, an interface) has nothing to draw.
    if (type === "Class" && revisions.revision(guid) === null) continue;
    jobs.push({
      guid, path: asset.path, type, payload: asset.header.payload,
      projectGuid, cacheKey: await revisions.cacheKey(guid) ?? guid,
      ...(options.onlyIfMissing ? { onlyIfMissing: true } : {}),
    });
  }
  return jobs.sort(inOrder);
}

/** How many Materials and actor Classes that only show a saved asset one save draws again. */
export const SAVED_DEPENDANT_THUMBNAIL_LIMIT = 16;

/**
 * Jobs for the Materials and actor Classes whose stored thumbnails a save made stale: the saved ones, all of them, then
 * those that show a saved asset (a Material using a saved Texture or Function, a Class using it, a child Class), the
 * nearest first and `SAVED_DEPENDANT_THUMBNAIL_LIMIT` at most, since each is a capture on the shared Engine. One
 * past the limit keeps its type icon until **Generate Thumbnail**. Models, Animations and tile assets have their own queues.
 */
export async function savedThumbnailJobs(
  assets: readonly IndexedAsset[],
  saved: readonly string[],
  projectGuid: string,
  pixelsPerUnit?: number,
): Promise<ModelThumbnailJob[]> {
  const byGuid = new Map(assets.map((asset) => [asset.header.guid, asset] as const));
  const parentOf = classParentLookup(assets);
  const drawn = (guid: string): boolean => {
    const asset = byGuid.get(guid);
    if (!asset || asset.placeholder) return false;
    return (asset.header.type === "Material" && assetHasThumbnail(asset.header)) ||
      (asset.header.type === "Class" && classDocumentShowsPrefab(asset.header.parentClass, parentOf));
  };
  const targets = saved.filter((guid, index) => saved.indexOf(guid) === index && drawn(guid));
  let dependents: Map<string, string[]> | undefined;
  const dependentsOf = (guid: string): readonly string[] => {
    if (!dependents) {
      dependents = new Map();
      const add = (dependency: string, user: string) => {
        const list = dependents!.get(dependency);
        if (list) list.push(user);
        else dependents!.set(dependency, [user]);
      };
      const byClassId = new Map(assets.filter((asset) => asset.header.type === "Class").map((asset) => [classIdFromClassAsset(asset), asset.header.guid] as const));
      for (const asset of assets) {
        for (const dependency of asset.header.dependencies) add(dependency, asset.header.guid);
        // A child Class shows its parent's components, whether or not its header lists the parent.
        const parent = asset.header.type === "Class" && asset.header.parentClass ? byClassId.get(asset.header.parentClass) : undefined;
        if (parent) add(parent, asset.header.guid);
      }
    }
    return dependents.get(guid) ?? [];
  };
  const visited = new Set(saved);
  let frontier: readonly string[] = [...visited];
  let room = SAVED_DEPENDANT_THUMBNAIL_LIMIT;
  while (frontier.length > 0 && room > 0) {
    const next: string[] = [];
    for (const guid of frontier) {
      for (const user of dependentsOf(guid)) {
        if (visited.has(user)) continue;
        visited.add(user);
        next.push(user);
        if (room > 0 && drawn(user)) {
          targets.push(user);
          room -= 1;
        }
      }
    }
    frontier = next;
  }
  return targets.length === 0 ? [] : thumbnailJobsFor(assets, targets, projectGuid, pixelsPerUnit);
}

/**
 * Jobs for what following the project's model files made (`ProjectService.followModelFiles`): its new Models and
 * Animations, as after an import; the Textures, Models and Animations it updated, whose stored thumbnails have no revision
 * to tell; the other Animations of those Models, which show them; and, as after a save, the Materials, actor Classes and
 * tile assets that show an updated one.
 */
export async function followedThumbnailJobs(
  assets: readonly IndexedAsset[],
  followed: FollowedModelFiles,
  projectGuid: string,
  pixelsPerUnit?: number,
): Promise<ModelThumbnailJob[]> {
  const guidsOf = (list: readonly IndexedAsset[]) => new Set(list.map(({ header }) => header.guid));
  const created = guidsOf(followed.created), updated = guidsOf(followed.updated);
  const isDrawn = ({ header: { guid, type, payload } }: IndexedAsset): boolean => {
    if (type === "Texture") return updated.has(guid);
    return (type === "Model" || type === "Animation") &&
      (created.has(guid) || updated.has(guid) || (type === "Animation" && updated.has(String(payload.modelGuid))));
  };
  const jobs = assets.filter(isDrawn).map(({ path, header: { guid, type, payload } }) => ({ guid, path, payload, type, projectGuid }) as ModelThumbnailJob);
  const showing = await Promise.all([
    tileThumbnailJobs(assets, updated, projectGuid, pixelsPerUnit),
    savedThumbnailJobs(assets, [...updated], projectGuid, pixelsPerUnit),
  ]);
  return [...jobs, ...showing.flat()].sort(inOrder);
}
