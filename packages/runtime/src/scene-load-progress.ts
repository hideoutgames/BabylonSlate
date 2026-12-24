/**
 * What each part of a Scene's loading progress stands for, the main Scene's and a streamed Scene's alike:
 * 0 to 0.4 its files, 0.4 to 0.5 its actors, 0.5 to 1 its models, textures, shaders and first frame. It is 1 only once
 * the load has completed.
 */
export const SCENE_FILES_PROGRESS = 0.4;
export const SCENE_ACTORS_PROGRESS = 0.5;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

export function sceneFilesProgress(fraction: number): number {
  return SCENE_FILES_PROGRESS * clamp01(fraction);
}

export function sceneActorsProgress(realized: number, actors: number): number {
  return SCENE_FILES_PROGRESS + (SCENE_ACTORS_PROGRESS - SCENE_FILES_PROGRESS) * clamp01(realized / Math.max(1, actors));
}

/** `fraction` as the host reports it (`sceneLoadProgress`, `sceneStreamProgress`). */
export function sceneResourcesProgress(fraction: number): number {
  return SCENE_ACTORS_PROGRESS + (1 - SCENE_ACTORS_PROGRESS) * Math.min(0.999, clamp01(fraction));
}
