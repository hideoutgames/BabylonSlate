import { describe, expect, it, vi } from "vitest";
import { applyPrefabPropertyDefaults, componentPropertyRows } from "./component-property-rows";
import { saveGameVariables } from "./save-game-property-rows";

const BASE_CONTEXT = { sortingLayers: [], collisionLayers: [], assetLabel: () => undefined, physicsWorld: "3d", onPickAsset: () => undefined } as const;

describe("Save Game component selection", () => {
  it("selects individual actor and prefab component variables by member id without losing other choices", () => {
    const update = vi.fn();
    const rows = componentPropertyRows("hero", { id: "save", classId: "SaveGameComponent", properties: { actorVariables: ["v-health"], componentVariables: { inventory: ["v-coins"] } } }, update, {
      ...BASE_CONTEXT,
      actorSaveVariables: () => ({ className: "Hero", variables: [{ id: "v-health", name: "Health" }, { id: "v-level", name: "Level" }] }),
      componentSaveVariables: () => ({ className: "InventoryComponent", variables: [{ id: "v-coins", name: "Coins" }, { id: "v-items", name: "Items" }] }),
      actorComponents: () => [{ id: "instance-id", sourceId: "inventory", classId: "InventoryComponent", properties: {} }],
    });
    const level = rows.find((row) => row.label === "Save Level");
    const items = rows.find((row) => row.label === "Save Inventory Items");
    if (level?.kind !== "boolean" || items?.kind !== "boolean") throw new Error("Missing typed variable controls");
    expect(rows.find((row) => row.label === "Save Health")?.value).toBe(true);
    level.onChange(true);
    expect(update).toHaveBeenLastCalledWith("actorVariables", ["v-health", "v-level"]);
    items.onChange(true);
    expect(update).toHaveBeenLastCalledWith("componentVariables", { inventory: ["v-coins", "v-items"] });
  });

  it("keeps a selection whose variable is gone and shows it with Remove; an engine class's property stays by name", () => {
    const update = vi.fn();
    const rows = componentPropertyRows("hero", { id: "save", classId: "SaveGameComponent", properties: { actorVariables: ["v-health", "v-gone"], componentVariables: { layer: ["space"] } } }, update, {
      ...BASE_CONTEXT,
      actorSaveVariables: () => ({ className: "Hero", variables: [{ id: "v-health", name: "Health" }] }),
      componentSaveVariables: () => null,
      actorComponents: () => [{ id: "layer", classId: "LayerComponent", properties: {} }],
    });
    expect(rows.slice(2).map((row) => [row.label, row.error ?? null, row.kind === "custom" ? null : row.value])).toEqual([
      ["Save Health", null, true],
      ["Save Unknown Variable", "Hero no longer has the variable this selection was for. Remove it", null],
      ["Save Layer Space", null, true],
    ]);
    const dangling = rows.find((row) => row.label === "Save Unknown Variable");
    if (dangling?.kind !== "custom") throw new Error("Missing Remove row");
    const button = dangling.render({ id: dangling.id, name: dangling.id, disabled: false }) as { props: { onClick: () => void; children: string } };
    expect(button.props.children).toBe("Remove");
    button.props.onClick();
    expect(update).toHaveBeenLastCalledWith("actorVariables", ["v-health"]);
  });

  it("shows the selection of a component the actor no longer has with Remove, which leaves the other components' alone", () => {
    const update = vi.fn();
    const rows = componentPropertyRows("hero", { id: "save", classId: "SaveGameComponent",
      properties: { componentVariables: { layer: ["space"], deleted: ["v-coins"], emptied: [] } } }, update, {
      ...BASE_CONTEXT,
      componentSaveVariables: () => null,
      actorComponents: () => [{ id: "layer", classId: "LayerComponent", properties: {} }],
    });
    expect(rows.slice(2).map((row) => [row.label, row.error ?? null])).toEqual([
      ["Save Layer Space", null],
      ["Save Unknown Component", "This actor no longer has the component this selection was for. Remove it"],
    ]);
    const dangling = rows.at(-1);
    if (dangling?.kind !== "custom") throw new Error("Missing Remove row");
    (dangling.render({ id: dangling.id, name: dangling.id, disabled: false }) as { props: { onClick: () => void } }).props.onClick();
    expect(update).toHaveBeenLastCalledWith("componentVariables", { layer: ["space"], emptied: [] });
  });

  it("gives no prefab default to a variable row named like a Save Game property", () => {
    const properties = { saveTransform: true, persistDestruction: true, actorVariables: [], componentVariables: {} };
    const rows = componentPropertyRows("hero", { id: "save", classId: "SaveGameComponent", sourceId: "tpl", properties }, vi.fn(), {
      ...BASE_CONTEXT,
      actorSaveVariables: () => ({ className: "Hero", variables: [{ id: "saveTransform", name: "saveTransform" }] }),
    });
    const withDefaults = applyPrefabPropertyDefaults(rows, { id: "tpl", classId: "SaveGameComponent", properties });
    const row = withDefaults.find((entry) => entry.id === "hero-save-actor-variable-saveTransform");
    expect(row).toBeDefined();
    expect(row?.defaultValue).toBeUndefined();
  });

  it("offers inherited persistent variables once by member id while excluding functions and their locals", () => {
    expect(saveGameVariables("Hero", {
      Hero: { nodes: [], edges: [], members: [{ id: "h", kind: "variable", name: "Health", typeId: "int" }, { id: "f", kind: "function", name: "Jump" }, { id: "local", kind: "variable", name: "Temporary", typeId: "int", functionId: "f" }] },
      Base: { nodes: [], edges: [], members: [{ id: "h", kind: "variable", name: "Health", typeId: "int" }, { id: "s", kind: "variable", name: "Score", typeId: "int" }] },
    }, (id) => id === "Hero" ? "Base" : null)).toEqual({ className: "Hero", variables: [{ id: "h", name: "Health" }, { id: "s", name: "Score" }] });
    expect(saveGameVariables("LayerComponent", {}, () => null)).toBeNull();
  });
});
