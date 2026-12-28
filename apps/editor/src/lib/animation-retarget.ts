import { safeAssetFileStem } from "@haptic/core";
import {
  animationAssetGuids,
  newAssetGuid,
  nextCopyName,
  normalizeAnimationPayload,
  type AnimationPayload,
  type AnimationRootMotion,
  type ImportResult,
} from "@haptic/assets";
import { retargetedRootMotionFrom } from "./animation-root-motion";

/** The Skeletons some of `animationGuids` can be retargeted to: every one but that they are all on, whose Models play them already. */
export function retargetSkeletons<T extends { header: { guid: string; type: string; payload?: unknown } }>(
  assets: readonly T[], animationGuids: readonly string[],
): T[] {
  const chosen = new Set(animationGuids);
  const used = new Set(assets.filter(({ header }) => chosen.has(header.guid) && header.type === "Animation")
    .map(({ header }) => normalizeAnimationPayload(header.payload ?? {}).skeletonGuid));
  return assets.filter(({ header }) => header.type === "Skeleton" && !(used.size === 1 && used.has(header.guid)));
}

export function retargetedAnimationPayload(options: {
  source: AnimationPayload;
  sourceGuid: string;
  targetSkeletonGuid: string;
  targetModelGuid: string;
  /** What the clip moves its actor by on the target Model, when the source has root motion. */
  rootMotion?: AnimationRootMotion | null;
}): AnimationPayload {
  const { events, additive } = options.source;
  return normalizeAnimationPayload({
    clipName: options.source.clipName,
    modelGuid: options.targetModelGuid,
    skeletonGuid: options.targetSkeletonGuid,
    durationMs: options.source.durationMs,
    clipDurationMs: options.source.clipDurationMs,
    sourceAnimationGuid: options.sourceGuid,
    ...(events ? { events } : {}),
    // A base Animation is on the source Skeleton, so its pose cannot be the target's base.
    ...(additive && additive.base !== "animation" ? { additive } : {}),
    ...(options.rootMotion ? { rootMotion: options.rootMotion } : {}),
  });
}

export function retargetedAnimationName(
  sourceName: string,
  targetSkeletonName: string,
  existingNames: readonly string[],
): string {
  return nextCopyName(
    `${sourceName}_${targetSkeletonName}`,
    [...existingNames],
  );
}

export function retargetedAnimationImport(options: {
  name: string;
  guid: string;
  payload: AnimationPayload;
}): ImportResult {
  return {
    type: "Animation",
    name: options.name,
    guid: options.guid,
    version: 1,
    dependencies: animationAssetGuids(options.payload),
    parentClass: null,
    payload: { ...options.payload },
    chunks: [],
  };
}

function joinRelative(folder: string, fileName: string): string {
  const trimmed = folder.replace(/\/+$/, "");
  return trimmed ? `${trimmed}/${fileName}` : fileName;
}

export async function writeRetargetedAnimations(options: {
  sources: ReadonlyArray<{
    guid: string;
    name: string;
    payload: AnimationPayload;
    /** The source's Root Bone, when it has root motion. */
    rootMotionBone?: string | null;
  }>;
  targetSkeletonGuid: string;
  targetSkeletonName: string;
  targetModelGuid: string;
  existingNames: string[];
  folderRelative: string;
  rootId: string;
  readModelBytes: (modelGuid: string) => Promise<Uint8Array | null>;
  /** Clip names among `clipNames` that keep at least one channel on the target. */
  probeMatches: (
    sourceBytes: Uint8Array,
    targetBytes: Uint8Array,
    clipNames: readonly string[],
  ) => Promise<ReadonlySet<string>>;
  createAsset: (
    rootId: string,
    relativePath: string,
    result: ImportResult,
  ) => Promise<unknown>;
}): Promise<{ created: number; skipped: string[] }> {
  const skipped: string[] = [];
  const names = [...options.existingNames];
  // Distinct names can give one file name by the file-name rule (`Walk!` and `Walk?`), and
  // asset paths compare without case, so each new file stem is reserved too.
  const fileStem = (name: string) => safeAssetFileStem(name).toLowerCase();
  const usedStems = new Set(names.map(fileStem));
  let created = 0;
  const targetBytes = await options.readModelBytes(options.targetModelGuid);
  // A probe loads both GLBs, so each source Model is read and probed once for
  // all of its clips; a source Model that is the target reuses its bytes.
  const clipsByModel = new Map<string, Set<string>>();
  for (const { payload } of options.sources) {
    if (!payload.clipName) continue;
    const clips = clipsByModel.get(payload.modelGuid) ?? new Set<string>();
    clips.add(payload.clipName);
    clipsByModel.set(payload.modelGuid, clips);
  }
  const sourceBytesByModel = new Map<string, Uint8Array>();
  const matchesByModel = new Map<string, ReadonlySet<string>>();
  if (targetBytes) {
    for (const [modelGuid, clips] of clipsByModel) {
      const sourceBytes =
        modelGuid === options.targetModelGuid
          ? targetBytes
          : await options.readModelBytes(modelGuid);
      if (!sourceBytes) continue;
      sourceBytesByModel.set(modelGuid, sourceBytes);
      matchesByModel.set(
        modelGuid,
        await options.probeMatches(sourceBytes, targetBytes, [...clips]),
      );
    }
  }
  for (const source of options.sources) {
    const { clipName, modelGuid } = source.payload;
    if (!clipName || !matchesByModel.get(modelGuid)?.has(clipName)) {
      skipped.push(source.name);
      continue;
    }
    let name = retargetedAnimationName(
      source.name,
      options.targetSkeletonName,
      names,
    );
    while (usedStems.has(fileStem(name))) {
      names.push(name);
      name = retargetedAnimationName(source.name, options.targetSkeletonName, names);
    }
    names.push(name);
    usedStems.add(fileStem(name));
    const payload = retargetedAnimationPayload({
      source: source.payload,
      sourceGuid: source.guid,
      targetSkeletonGuid: options.targetSkeletonGuid,
      targetModelGuid: options.targetModelGuid,
      rootMotion: source.rootMotionBone && targetBytes
        ? retargetedRootMotionFrom(sourceBytesByModel.get(modelGuid)!, targetBytes, clipName, [], source.rootMotionBone)
        : null,
    });
    await options.createAsset(
      options.rootId,
      joinRelative(options.folderRelative, `${safeAssetFileStem(name)}.hasset`),
      retargetedAnimationImport({
        name,
        guid: newAssetGuid(),
        payload,
      }),
    );
    created += 1;
  }
  return { created, skipped };
}
