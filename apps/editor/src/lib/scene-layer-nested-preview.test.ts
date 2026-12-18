import { describe, expect, it } from "vitest";
import { CONTEXT_MENU_LONG_PRESS_MS, DOUBLE_TAP_MS, doubleTapWindowMs, setGestureTiming } from "@haptic/editor-kit";
import {
  classHeaderMeta, createActor, expandSceneLayerNestedPreview, resolveOverlayLayout, type SerializedActor, type SerializedComponent,
  type SerializedGraph,
} from "@haptic/core";
import { classGraphFromHeaderPayload } from "./logic-graph-document";
import { overlayLaidOut } from "./overlay-laid-out";
import { PREFAB_ROOT_ID, previewSceneFor } from "./prefab-preview";
import {
  nestedPreviewDoubleTaps, nestedPreviewExpander, nestedPreviewKey, prefabPreviewSwitcherRoot, previewPickOwner,
  sceneLayerPreviewClasses, sceneWithNestedPreview, stableNestedPreview, withoutPreviewActors,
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
  { id: "items", classId: "2DVirtualizedListComponent", properties: { width: 400, height: 150, itemClassId, itemCount: 9, itemHeight: 50, overscan: 2 } },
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
    // The Row's 400 × 50 px background (scale 4 × 0.5 of the 100 px surface).
    expect(laidOut.size("menu")).toEqual([400, 50]);
    // A Preview Entry choice draws Card instead, and the frame takes Card's size.
    const card = expandSceneLayerNestedPreview([menu()], { classOf: sceneLayerPreviewClasses(graphs, parentOf), previewEntry: (id) => id === "menu" ? 0 : undefined });
    expect(card.generated.map((actor) => actor.classId)).toEqual(["Card"]);
    expect(overlayLaidOut(card.actors, {}).size("menu")).toEqual([200, 100]);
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

  it("lays a Switcher Class's Prefab entry out exactly where a placed instance of the Class lays it out", () => {
    const classOf = sceneLayerPreviewClasses(graphs, parentOf);
    const at = (component: SerializedComponent, x: number, y: number): SerializedComponent =>
      ({ ...component, transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale: component.transform?.scale ?? [1, 1, 1] } });
    const cases: Record<string, SerializedComponent[]> = {
      // Two root surfaces, apart and of different sizes: the instance's cell is its own rectangle (the larger of them, about its origin).
      "two root surfaces": [at({ ...surface("back", [3, 1]), classId: "2DPanelComponent" }, 1, 0), at(surface("badge", [1, 2]), -2, 0.5)],
      // A root layout box, moved and padded: the entry stacks in it.
      "a root box": [at({ id: "column", classId: "2DVerticalBoxComponent", parentId: null, properties: { width: 500, height: 300, paddingTop: 50 } }, 2, 1),
        at(surface("under", [1, 1]), 0, -3)],
      "no surface": [],
    };
    const entryId = `${PREFAB_ROOT_ID}:preview:entry@1`;
    for (const [name, components] of Object.entries(cases)) {
      const placed = expandSceneLayerNestedPreview([createActor("menu", "Menu", { classId: "Menu", components })], { classOf });
      const placedRect = resolveOverlayLayout(placed.actors, { includeUnmanagedBounds: true }).entries.get("menu:preview:entry@1")?.rect;
      const prefab = expandSceneLayerNestedPreview(previewSceneFor(components, "2d").actors, {
        classOf, roots: [prefabPreviewSwitcherRoot("Menu", components)], ancestorClassIds: ["Menu"],
      });
      const prefabRect = resolveOverlayLayout(prefab.actors, { includeUnmanagedBounds: true }).entries.get(entryId)?.rect;
      expect(placedRect, name).toBeDefined();
      for (const key of ["x", "y", "width", "height"] as const) expect(prefabRect?.[key], `${name} ${key}`).toBeCloseTo(placedRect![key], 9);
      // Picks on it, or on a frame standing for the instance's rectangle, select the Prefab Root.
      for (const actor of prefab.generated) expect(previewPickOwner(prefab, actor.id)).toBe(PREFAB_ROOT_ID);
    }
    // The two surfaces' instance cell is centred on the actor's origin, not on either surface.
    const twoSurfaces = expandSceneLayerNestedPreview([createActor("menu", "Menu", { classId: "Menu", components: cases["two root surfaces"] })], { classOf });
    expect(resolveOverlayLayout(twoSurfaces.actors, { includeUnmanagedBounds: true }).entries.get("menu:preview:entry@1")?.rect).toMatchObject({ x: 0, y: 0 });
  });

  it("regenerates a Timeline frame's nested preview from that frame, keeping the items both frames show", () => {
    const expand = nestedPreviewExpander({ classOf: sceneLayerPreviewClasses(graphs, parentOf) });
    const scene = { actors: [list()] };
    const first = sceneWithNestedPreview(scene, expand);
    const items = (preview: { generated: readonly SerializedActor[] }) => preview.generated.map((actor) => actor.properties?.itemIndex);
    expect(items(first.preview)).toEqual([0, 1, 2]);
    // The same frame again is the same scene object, so the viewport loads nothing again.
    expect(sceneWithNestedPreview(scene, expand).scene).toBe(first.scene);
    // A track scrolls the list by one row: the frame shows rows 1 to 3, two of them the same objects as before.
    const scrolled = { actors: [{ ...scene.actors[0]!, components: scene.actors[0]!.components.map((component) => ({ ...component, properties: { ...component.properties, scrollY: 50 } })) }] };
    const second = sceneWithNestedPreview(scrolled, expand);
    expect(items(second.preview)).toEqual([1, 2, 3]);
    expect(second.preview.generated[0]).toBe(first.preview.generated[1]);
    expect(second.preview.generated[1]).toBe(first.preview.generated[2]);
    expect(second.scene.actors.slice(1)).toEqual(second.preview.generated);
    // Without nested content the frame is shown as it is.
    const plain = { actors: [createActor("plain", "Plain", { components: [surface("face", [1, 1])] })] };
    expect(sceneWithNestedPreview(plain, expand).scene).toBe(plain);
  });

  it("opens a nested Class on a second tap on the same preview actor, and on nothing else", () => {
    const preview = expandSceneLayerNestedPreview([list(), menu()], { classOf: sceneLayerPreviewClasses(graphs, parentOf) });
    const taps = nestedPreviewDoubleTaps();
    const item = "list:preview:items@0";
    const window = doubleTapWindowMs();
    expect(taps(preview, item, 1000)).toBeNull();
    expect(taps(preview, item, 1000 + window)).toBe("Row");
    // A third tap starts again; a slow second tap, another actor or an authored actor never opens anything.
    expect(taps(preview, item, 1100 + window)).toBeNull();
    expect(taps(preview, item, 1101 + 2 * window)).toBeNull();
    expect(taps(preview, "list:preview:items@1", 1210 + 3 * window)).toBeNull();
    expect(taps(preview, "menu", 1220 + 3 * window)).toBeNull();
    expect(taps(preview, "menu", 1230 + 3 * window)).toBeNull();
  });

  it("takes its window from the Double-Tap Time setting", () => {
    const preview = expandSceneLayerNestedPreview([list(), menu()], { classOf: sceneLayerPreviewClasses(graphs, parentOf) });
    const item = "list:preview:items@0";
    setGestureTiming({ holdMs: CONTEXT_MENU_LONG_PRESS_MS, doubleTapMs: 600 });
    try {
      const slow = nestedPreviewDoubleTaps();
      expect(slow(preview, item, 1000)).toBeNull();
      expect(slow(preview, item, 1550)).toBe("Row");
      setGestureTiming({ holdMs: CONTEXT_MENU_LONG_PRESS_MS, doubleTapMs: 200 });
      const quick = nestedPreviewDoubleTaps();
      expect(quick(preview, item, 1000)).toBeNull();
      expect(quick(preview, item, 1250)).toBeNull();
    } finally {
      setGestureTiming({ holdMs: CONTEXT_MENU_LONG_PRESS_MS, doubleTapMs: DOUBLE_TAP_MS });
    }
  });
});
