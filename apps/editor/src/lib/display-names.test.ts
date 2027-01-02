import { describe, expect, it } from "vitest";
import { ASSET_TYPES, assetTypeLabel } from "@haptic/core";
import { lowercaseShortPrepositions } from "@haptic/editor-kit";
import { BT_COMPOSITE_CATALOG, BT_DECORATOR_CATALOG, BT_SERVICE_CATALOG, BT_TASK_CATALOG } from "@haptic/behaviour-tree";
import { ENGINE_CLASS_SCRIPT_APIS } from "@haptic/object-model";
import { PARTICLE_CATALOG } from "@haptic/particle-graph";
import { allNodeDefinitions } from "@haptic/scripting-nodes";
import { MATERIAL_CATALOG } from "@haptic/shader-graph";
import { ENGINE_SETTING_FIELDS, PROJECT_SETTING_FIELDS } from "./settings-search";
import { ENGINE_CATEGORIES, PROJECT_CATEGORIES } from "./settings-catalog";

/** Every catalog name the editor shows, with where it comes from. */
function catalogNames(): { where: string; name: string }[] {
  const names: { where: string; name: string }[] = [];
  const add = (where: string, name: string | undefined) => {
    if (name) names.push({ where, name });
  };
  for (const def of allNodeDefinitions()) {
    add(def.id, def.title);
    for (const pin of def.pins({})) add(`${def.id} pin ${pin.id}`, pin.name);
  }
  for (const def of MATERIAL_CATALOG) {
    add(`material ${def.type}`, def.title);
    for (const pin of [...def.inputs, ...def.outputs]) add(`material ${def.type} pin ${pin.id}`, pin.name);
  }
  for (const def of PARTICLE_CATALOG) {
    add(`particle ${def.type}`, def.title);
    add(`particle ${def.type} category`, def.category);
    for (const pin of [...def.inputs, ...def.outputs]) add(`particle ${def.type} pin ${pin.id}`, pin.name);
  }
  for (const entry of [...BT_COMPOSITE_CATALOG, ...BT_TASK_CATALOG, ...BT_DECORATOR_CATALOG, ...BT_SERVICE_CATALOG]) {
    add(`behaviour tree ${entry.classId}`, entry.title);
  }
  for (const api of ENGINE_CLASS_SCRIPT_APIS) {
    for (const members of [api.variables, api.functions, api.dispatchers, api.events, api.nativeEvents, api.overridableFunctions]) {
      for (const member of members ?? []) add(`member of ${api.classId}`, member.name);
    }
  }
  for (const type of ASSET_TYPES) add(`asset type ${type}`, assetTypeLabel(type));
  for (const category of [...PROJECT_CATEGORIES, ...ENGINE_CATEGORIES]) add(`settings ${category.id}`, category.label);
  for (const field of [...PROJECT_SETTING_FIELDS, ...ENGINE_SETTING_FIELDS]) {
    add(`setting ${field.categoryId}`, field.label);
    add(`setting section ${field.categoryId}`, field.sectionTitle);
  }
  return names;
}

describe("display names", () => {
  it("write to, by, of, at, for, per, via and as in lowercase unless they begin the name", () => {
    const names = catalogNames();
    expect(names.length).toBeGreaterThan(1000);
    expect(names.filter(({ name }) => lowercaseShortPrepositions(name) !== name).map(({ where, name }) => `${where}: ${name}`)).toEqual([]);
  });

  it("write onto and into as one word, never On to or In to", () => {
    expect(catalogNames().filter(({ name }) => /(?<!Sign )\b(on|in) to\b/i.test(name)).map(({ where, name }) => `${where}: ${name}`)).toEqual([]);
    const titles = new Map(allNodeDefinitions().map((def) => [def.id, def.title]));
    expect(titles.get("vector.projectOnTo")).toBe("Project Vector3 Onto Vector3");
    expect(titles.get("vector.projectOnToPlane")).toBe("Project Vector3 Onto Plane");
  });
});
