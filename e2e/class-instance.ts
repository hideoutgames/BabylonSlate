import type { SerializedComponent } from "../packages/core/src/index.ts";

/**
 * A placed Class instance's rows, as Place Actors stamps them: each names the Class row it comes from (`sourceId`).
 * Unsourced rows count as components added to the instance, so Play's instance sync would add the Class's rows beside
 * them and draw every component twice.
 */
export const placedInstanceRows = (components: readonly SerializedComponent[]): SerializedComponent[] =>
  components.map((component) => ({ ...structuredClone(component), sourceId: component.id }));
