import { describe, expect, it } from "vitest";
import {
  classHeaderMeta, createActor, expandSceneLayerNestedPreview, resolveOverlayLayout, type SerializedActor, type SerializedComponent,
  type SerializedGraph,
} from "@haptic/core";
import { classGraphFromHeaderPayload } from "./logic-graph-document";
import { overlayLaidOut } from "./overlay-laid-out";
import { PREFAB_ROOT_ID, previewSceneFor } from "./prefab-preview";
import {
  nestedPreviewKey, prefabPreviewSwitcherRoot, previewPickOwner, sceneLayerPreviewClasses, stableNestedPreview, withoutPreviewActors,
} from "./scene-layer-nested-preview";

const surface = (id: string, scale: [number, number], parentId: string | null = null): SerializedComponent =>
  ({ id, classId: "2DMaterialComponent", properties: {}, parentId, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [scale[0], scale[1], 1] } });
const graph = (components?: SerializedComponent[], properties?: Record<string, unknown>): SerializedGraph =>
  ({ nodes: [], edges: [], members: [], ...(components ? { components } : {}), ...(properties ? { actorDefaults: { properties } } : {}) });
/** A Class graph as a closed Class gives it: from its saved header only. */
const closed = (value: SerializedGraph): SerializedGraph => classGraphFromHeaderPayload(classHeaderMeta(value) as unknown as Record<string, unknown>);

const PARENTS: Record<string, string> = {
  CardBase: "SceneLayerActor", Card: "CardBase", Row: "SceneLayerActor", RowMenu: "SceneLayerActorSwitcher", Menu: "SceneLayerActorSwitcher", SubMenu: "Menu", Prop: "Actor",
  SceneLayerActorSwitcher: "SceneLayerActor", SceneLayerActor: "Actor", Actor: "Object",
};
const parentOf = (id: string) => PARENTS[id] ?? null;

const graphs: Record<string, SerializedGraph> = {
  // Open in its tab: its unsaved graph, Actor Defaults and all.
  CardBase: graph([surface("face", [2, 1])], { title: "Base" }),
  Card: closed(graph([{ ...surface("face", [3, 1]), overrideKeys: [] }, surface("badge", [0.5, 0.5])])),
  Row: closed(graph([surface("background", [4, 0.5])])),
  RowMenu: closed(graph([surface("background", [4, 0.5])], { sceneLayerActors: ["Card"] })),
  Menu: closed(graph([], { sceneLayerActors: ["Card", "Row"], initialIndex: 1 })),
  SubMenu: closed(graph(undefined, { initialIndex: 0 })),
  Prop: closed(graph([surface("mesh", [1, 1])])),
};

const menu = (id = "menu", extra: Partial<SerializedActor> = {}): SerializedActor => createActor(id, "Menu", {
  classId: "Menu", layoutContainer: { sizeToContent: true }, components: [surface("frame", [1, 1])], ...extra,
});
const list = (itemClassId = "Row"): SerializedActor => createActor("list", "List", { classId: "SceneLayerActor", components: [
  { id: "items", classId: "2DVirtualizedListComponent", properties: { width: 4, height: 1.5, itemClassId, itemCount: 9, itemHeight: 0.5, overscan: 2 } },
] });

describe("Scene Layer nested preview in the editor", () => {
  it("resolves closed Classes from their headers: lineage components, a Switcher's own entries and Initial Index, nothing for other Classes", () => {
    const classOf = sceneLayerPreviewClasses(graphs, parentOf);
    expect(classOf("Card")?.components.map((component) => [component.id, component.transform?.scale[0]])).toEqual([["face", 2], ["badge", 0.5]]);
    expect(classOf("Card")?.properties).toEqual({ title: "Base" });
    // A Switcher subclass inherits its parent's entries and replaces its Initial Index.
    expect(classOf("SubMenu")).toMatchObject({ switcher: true, properties: { sceneLayerActors: ["Card", "Row"], initialIndex: 0 } });
    expect(classOf("Card")?.switcher).toBe(false);
    expect(classOf("Prop")).toBeNull();
    expect(classOf("Missing")).toBeNull();
  });

  it("previews a closed Switcher Class's Play-start entry and sizes its Size To Content frame to it, as the Inspector reads it", () => {
    const preview = expandSceneLayerNestedPreview([menu()], { classOf: sceneLayerPreviewClasses(graphs, parentOf) });
    // Initial Index 1: the Row.
    expect(preview.generated.map((actor) => [actor.id, actor.classId, actor.parentId])).toEqual([["menu:preview:entry@1", "Row", "menu"]]);
    const laidOut = overlayLaidOut(preview.actors, {});
    expect(laidOut.size("menu")).toEqual([4, 0.5]);
    // A Preview Entry choice draws Card instead, and the frame takes Card's size.
    const card = expandSceneLayerNestedPreview([menu()], { classOf: sceneLayerPreviewClasses(graphs, parentOf), previewEntry: (id) => id === "menu" ? 0 : undefined });
    expect(card.generated.map((actor) => actor.classId)).toEqual(["Card"]);
    expect(overlayLaidOut(card.actors, {}).size("menu")).toEqual([2, 1]);
  });

  it("selects a nested element's authored owner and leaves preview content out of a marquee", () => {
    const preview = expandSceneLayerNestedPreview([list("RowMenu"), menu()], { classOf: sceneLayerPreviewClasses(graphs, parentOf) });
    // Each item is a Switcher showing a Card, whose picks select the list that made the item.
    const nestedCard = preview.generated.find((actor) => actor.parentId === "list:preview:items@0")!;
    expect(nestedCard.classId).toBe("Card");
    expect(previewPickOwner(preview, nestedCard.id)).toBe("list");
    expect(previewPickOwner(preview, "menu:preview:entry@1")).toBe("menu");
    expect(previewPickOwner(preview, "menu")).toBe("menu");
    expect(previewPickOwner(preview, null)).toBeNull();
    expect(withoutPreviewActors(preview, ["list", nestedCard.id, "menu:preview:entry@1", "menu"])).toEqual(["list", "menu"]);
  });

  it("keeps generated actors as the same objects with the same ids across an unrelated edit, and replaces only what an edit changed", () => {
    const classOf = sceneLayerPreviewClasses(graphs, parentOf);
    const first = expandSceneLayerNestedPreview([list(), menu()], { classOf });
    expect(first.generated.filter((actor) => actor.parentId === "list").map((actor) => actor.id))
      .toEqual(["list:preview:items@0", "list:preview:items@1", "list:preview:items@2"]);
    // The menu moves: its entry and the list's items keep their objects, so the viewport keeps their meshes.
    const moved = [list(), menu("menu", { transform: { position: [5, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } })];
    const second = stableNestedPreview(first, expandSceneLayerNestedPreview(moved, { classOf }));
    expect(second.generated).toHaveLength(first.generated.length);
    second.generated.forEach((actor, index) => expect(actor).toBe(first.generated[index]));
    expect(nestedPreviewKey(second)).toBe(nestedPreviewKey(first));
    expect(second.actors.slice(0, 2)).toEqual(moved);
    // Nothing changed at all: the same preview.
    expect(stableNestedPreview(second, expandSceneLayerNestedPreview(second.actors.slice(0, 2), { classOf }))).toBe(second);

    // An unsaved Row edit replaces the items only.
    const edited = sceneLayerPreviewClasses({ ...graphs, Row: graph([surface("background", [4, 0.25])]) }, parentOf);
    const third = stableNestedPreview(second, expandSceneLayerNestedPreview(moved, { classOf: edited }));
    const entry = (preview: typeof first) => preview.generated.find((actor) => actor.parentId === "menu");
    expect(third.generated.filter((actor) => actor.parentId === "list").every((actor, index) => actor !== second.generated[index])).toBe(true);
    expect(entry(third)).not.toBe(entry(second));
    expect(entry(third)?.components[0]?.transform?.scale[1]).toBe(0.25);
    expect(nestedPreviewKey(third)).not.toBe(nestedPreviewKey(second));
  });

  it("hangs a Switcher Class's Prefab entry where an instance lays its child actor out", () => {
    const box: SerializedComponent = { id: "column", classId: "2DVerticalBoxComponent", properties: {}, parentId: null };
    expect(prefabPreviewSwitcherRoot("Menu", [surface("frame", [1, 1]), box])).toEqual({ id: PREFAB_ROOT_ID, classId: "Menu", parentId: "column" });
    expect(prefabPreviewSwitcherRoot("Menu", [surface("inner", [1, 1], "column-missing"), surface("frame", [1, 1])]).parentId).toBe("frame");
    expect(prefabPreviewSwitcherRoot("Menu", []).parentId).toBeNull();

    // In the Prefab preview, the entry is centred in the frame's stand-in and picks select the Prefab Root.
    const components = [{ ...surface("frame", [6, 4]), properties: { layoutContainer: { sizeToContent: false } } }];
    const standIns = previewSceneFor(components, "2d").actors;
    const preview = expandSceneLayerNestedPreview(standIns, {
      classOf: sceneLayerPreviewClasses(graphs, parentOf), roots: [prefabPreviewSwitcherRoot("Menu", components)], ancestorClassIds: ["Menu"],
    });
    expect(preview.generated.map((actor) => [actor.id, actor.parentId])).toEqual([[`${PREFAB_ROOT_ID}:preview:entry@1`, "frame"]]);
    expect(previewPickOwner(preview, `${PREFAB_ROOT_ID}:preview:entry@1`)).toBe(PREFAB_ROOT_ID);
    expect(resolveOverlayLayout(preview.actors).entries.get(`${PREFAB_ROOT_ID}:preview:entry@1`)?.rect).toMatchObject({ x: 0, y: 0, width: 4, height: 0.5 });
  });
});
