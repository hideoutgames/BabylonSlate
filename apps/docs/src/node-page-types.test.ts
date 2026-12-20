import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ASSET_TYPES, assetTypeLabel } from "@haptic/core";
import { PARTICLE_CATALOG } from "@haptic/particle-graph";
import { ENGINE_ENUMS, ENGINE_STRUCTS, pinTypeDisplayName } from "@haptic/scripting";
import { allNodeDefinitions } from "@haptic/scripting-nodes";
import { MATERIAL_CATALOG } from "@haptic/shader-graph";
import { docsRoot, NODE_GRAPHS } from "./sidebar";

/** A type name as compared: letters and digits only, lowercased, so `Float Curve Object` is `FloatCurveObject`. */
const spelling = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "");

type PinTypeLike = { kind: string; [key: string]: unknown };

/** Every type name a pin shows, for each type a catalog pin can hold, the types inside arrays and maps included. */
function pinTypeNames(): Set<string> {
  const names = new Set<string>();
  const add = (type: PinTypeLike) => {
    if (type.kind === "array") return add(type.element as PinTypeLike);
    if (type.kind === "map") {
      add(type.key as PinTypeLike);
      return add(type.value as PinTypeLike);
    }
    names.add(spelling(pinTypeDisplayName(type)));
  };
  // The type of every kind a pin can be, by its own name, then every type a catalog pin has.
  for (const kind of [
    "exec", "bool", "int", "float", "string", "tag", "vec2", "vec3", "vec4", "rotator", "quat", "color", "paletteColor",
    "transform", "objectRef", "classRef", "assetRef", "structRef", "enumRef", "delegate", "wildcard", "pose", "frame",
  ]) add({ kind });
  for (const def of allNodeDefinitions()) for (const pin of def.pins({})) add(pin.type as PinTypeLike);
  for (const entry of [...ENGINE_ENUMS, ...ENGINE_STRUCTS]) {
    names.add(spelling(entry.name));
    names.add(spelling(entry.id.replace(/^engine:/, "")));
  }
  for (const type of ASSET_TYPES) names.add(spelling(assetTypeLabel(type)));
  // Material and Particle pins: the same names for the same value types, plus their own kinds.
  for (const def of [...MATERIAL_CATALOG, ...PARTICLE_CATALOG]) {
    for (const pin of [...def.inputs, ...def.outputs]) add(pin.type as PinTypeLike);
  }
  return names;
}

/**
 * The type names a node page's Type cell holds, as written: `Array of X`, `Map of K to V`, `A, B or C`, a class with
 * ` Reference` or ` Class`, an asset with ` Asset`, and a unit after the type in brackets (`Float (°)`).
 */
function cellTypeNames(cell: string): string[] {
  const text = cell.replace(/\s*\([^)]*\)\s*$/, "").trim();
  const container = /^Array of (.+)$/.exec(text) ?? /^Map of (.+) to (.+)$/.exec(text);
  if (container) return container.slice(1).flatMap(cellTypeNames);
  if (/,| or /.test(text)) return text.split(/,\s*|\s+or\s+/).flatMap(cellTypeNames);
  return [text.replace(/ (Reference|Class|Asset)$/, "")];
}

/** Every Type cell of every node page's Inputs and Outputs tables, with its page and row. */
function typeCells(): { where: string; cell: string }[] {
  const cells: { where: string; cell: string }[] = [];
  for (const { dir } of NODE_GRAPHS) {
    for (const file of readdirSync(path.join(docsRoot, dir))) {
      if (!file.endsWith(".md") || file === "index.md") continue;
      let section = "";
      let typeColumn = -1;
      for (const line of readFileSync(path.join(docsRoot, dir, file), "utf8").split("\n")) {
        if (line.startsWith("## ")) {
          section = line.slice(3).trim();
          typeColumn = -1;
          continue;
        }
        if ((section !== "Inputs" && section !== "Outputs") || !line.startsWith("|")) continue;
        const row = line.split("|").slice(1, -1).map((cell) => cell.trim());
        if (row[0] === "Pin") {
          typeColumn = row.indexOf("Type");
        } else if (typeColumn >= 0 && !/^[-: ]+$/.test(row.join(""))) {
          cells.push({ where: `${dir}/${file} ${section} ${row[0]}`, cell: row[typeColumn] ?? "" });
        }
      }
    }
  }
  return cells;
}

describe("node reference pages", () => {
  it("name each pin's type as pins show types (Int, Bool, Float, Vector3), or Any for a wildcard", () => {
    const known = pinTypeNames();
    // A wildcard is Any on these pages, and a Delegate pin's type is Delegate (`pin-types.md`).
    known.add("any");
    known.add("delegate");
    const cells = typeCells();
    expect(cells.length).toBeGreaterThan(1000);
    const unknown = cells.flatMap(({ where, cell }) =>
      cellTypeNames(cell).filter((name) => !known.has(spelling(name))).map((name) => `${where}: ${name}`));
    expect(unknown).toEqual([]);
  });
});
