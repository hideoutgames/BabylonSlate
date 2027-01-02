import type { RuntimeAssetCatalogEntry } from "@haptic/core";
import type { RuntimeDriverOptions } from "./driver-types";

/**
 * The Classes that a script can name by text: those the game's asset catalog holds. Play names every Class of the
 * project, and its catalog is what a package would hold, so a Class outside it is missing in Play too. A session without
 * a catalog keeps all it was given.
 *
 * Play also enters a Scene that nothing in the game refers to (`changescene`). It is part of this game from then on, and
 * so is what it refers to (`ofScene`).
 */
export class GameClasses {
  /** Every Class the host named, by class id. */
  private readonly named: ReadonlyMap<string, string>;
  /** What the catalog holds; null without one. */
  private readonly held: Set<string> | null;
  private readonly unpackaged: ReadonlyMap<string, RuntimeAssetCatalogEntry>;

  constructor({ classAssetGuids = {}, assetCatalog, unpackagedAssetCatalog = [] }: Pick<RuntimeDriverOptions, "classAssetGuids" | "assetCatalog" | "unpackagedAssetCatalog">) {
    this.named = new Map(Object.entries(classAssetGuids));
    this.held = assetCatalog?.length ? new Set(assetCatalog.map((entry) => entry.guid)) : null;
    this.unpackaged = new Map(unpackagedAssetCatalog.map((entry) => [entry.guid, entry]));
  }

  /** The asset of each Class of the game, by class id. */
  guids(): Readonly<Record<string, string>> {
    return Object.fromEntries([...this.named].filter(([, guid]) => !this.held || this.held.has(guid)));
  }

  /** The Classes that the game gains as it enters this Scene: none for one that it holds. */
  ofScene(sceneGuid: string): Array<[classId: string, guid: string]> {
    if (!this.held || this.held.has(sceneGuid)) return [];
    const entered = new Set<string>(), waiting = [sceneGuid];
    for (let guid = waiting.pop(); guid !== undefined; guid = waiting.pop()) {
      const entry = this.unpackaged.get(guid);
      if (!entry || this.held.has(guid)) continue;
      this.held.add(guid);
      entered.add(guid);
      waiting.push(...entry.dependencies);
      const parent = entry.parentClass && this.named.get(entry.parentClass);
      if (parent) waiting.push(parent);
    }
    return [...this.named].filter(([, guid]) => entered.has(guid));
  }
}
