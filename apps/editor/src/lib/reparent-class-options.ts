import type { ClassAssetRef } from "./class-asset-lookup";
import { buildParentClassTreeRows, parentClassPickerScope } from "./content-browser-helpers";
import { reparentRefusal, type ParentOf } from "./reparent-class";

/**
 * The parents the Inspector offers a Class: the rows New Asset's Parent Class tree lists for a Class
 * (`buildParentClassTreeRows`, so both lists hold the same candidates and depth limit), less those
 * {@link reparentRefusal} refuses. Tree order.
 */
export function reparentParentOptions(
  classId: string,
  assets: ReadonlyArray<ClassAssetRef>,
  parentOf: ParentOf,
): { id: string; group: "Engine" | "Project" }[] {
  return buildParentClassTreeRows(assets, parentClassPickerScope("Class"))
    .filter((row) => row.selectable && reparentRefusal(classId, row.id, parentOf) === null)
    .map((row) => ({ id: row.id, group: row.group }));
}
