import { createMeshComponent, type SerializedComponent } from "../packages/core/src/index.ts";

/**
 * A placed Class instance's rows, as Place Actors stamps them: each names the Class row it comes from (`sourceId`).
 * Sync would adopt unmarked copies with the Class rows' ids too, but only as it opens or plays the document; sourced rows
 * model what the editor writes, so the saved fixture is already in sync.
 */
export const placedInstanceRows = (components: readonly SerializedComponent[]): SerializedComponent[] =>
  components.map((component) => ({ ...structuredClone(component), sourceId: component.id }));

/**
 * The minimal project's Main Class rows (`minimalProjectFiles`): one box mesh. A spec that replaces Main's graph to give
 * it a script keeps them, as editing the graph in the editor does, and places its instances from them
 * (`placedInstanceRows`), so each instance is what Place Actors would have made of that Class.
 */
export const mainClassComponents = (): SerializedComponent[] => [createMeshComponent("prefab-mesh", "box")];
