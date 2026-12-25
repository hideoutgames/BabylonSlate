/** How far a counted phase is: `done` of `total` (Models, Textures, shader warm-up units). */
export interface SceneLoadCount {
  done: number;
  total: number;
}

/** What a realized Scene still needs before it shows, in order. */
export type SceneResourcePart = "models" | "textures" | "shaders" | "firstFrame";

const PARTS: Readonly<Record<SceneResourcePart, readonly [from: number, to: number]>> = {
  models: [0, 0.15],
  textures: [0.15, 0.3],
  shaders: [0.3, 0.85],
  firstFrame: [0.85, 1],
};

const within = ([from, to]: readonly [from: number, to: number], fraction: number): number => from + (to - from) * Math.min(1, Math.max(0, fraction));

/** `fraction` of `part`, as progress through all of them (0 to 1). The main Scene's load and a streamed Scene's share this scale. */
export function sceneResourceProgress(part: SceneResourcePart, fraction = 0): number {
  return within(PARTS[part], fraction);
}

/** What a latent preparation (a load handle, Spawn Actor's cold load) does before anything of it spawns, in order. */
export type LatentPreparationPart = "sources" | "shaders" | "particles";

const LATENT_PARTS: Readonly<Record<LatentPreparationPart, readonly [from: number, to: number]>> = {
  sources: [0, 0.4],
  shaders: [0.4, 0.85],
  particles: [0.85, 1],
};

export function latentPreparationProgress(part: LatentPreparationPart, fraction = 0): number {
  return within(LATENT_PARTS[part], fraction);
}

export function countFraction({ done, total }: SceneLoadCount): number {
  return total > 0 ? done / total : 0;
}

/**
 * The fraction of a count that goes on past its first total. The main Scene's warm-up knows its Material variants from
 * the start (`first`); the passes prepared after them then ask for programs as they go, so the total grows with the work
 * done and `done / total` would stay at 1 to the end. The known units take the first half; each further one moves
 * towards the end without reaching it.
 */
export function openCountFraction({ done }: SceneLoadCount, first: number): number {
  if (done < first) return (0.5 * done) / first;
  const known = first > 0 ? 0.5 : 0;
  const extra = done - first;
  return known + ((1 - known) * extra) / (extra + Math.max(16, first));
}
