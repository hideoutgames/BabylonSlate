import { describe, expect, it } from "vitest";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, expandSceneLayerNestedPreview, resolveOverlayLayout, SCENE_LAYER_PREVIEW_ACTOR_LIMIT, SCENE_LAYER_SPAWN_DEPTH_LIMIT,
  type SceneLayerPreviewClass, type SerializedActor, type SerializedComponent,
} from "@haptic/core";
import type { Actor } from "@haptic/object-model";
import { actorWorldTransform } from "./actor-world-transform";
import { createInProcessRuntime } from "./driver";

/** One Class of a fixture: what Play compiles (`loadScripts`) and what the editor's preview reads (`classOf`). */
type FixtureClass = { classId: string; parent: "SceneLayerActor" | "SceneLayerActorSwitcher"; components?: SerializedComponent[]; properties?: Record<string, unknown> };

const material = (id: string, scale: [number, number], parentId: string | null = null): SerializedComponent =>
  ({ id, classId: "2DMaterialComponent", properties: {}, parentId, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [scale[0], scale[1], 1] } });

/**
 * Play the layer and preview it: each realized actor by its place in the content (`<parent>/<Class>#<item index or e>`)
 * with its laid-out world position and, in the preview, its laid-out rectangle.
 */
async function playAndPreview(actors: SerializedActor[], classes: FixtureClass[]) {
  const layer = createDefaultSceneLayer();
  layer.actors = actors;
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { layer }, onCommand: () => {} });
  const played = new Map<string, { x: number; y: number; sx: number; sy: number }>();
  try {
    await runtime.loadScripts(classes.map((cls) => ({
      assetGuid: `${cls.classId}-guid`, classId: cls.classId, parentClassId: cls.parent, source: "", anchors: [], entryPoints: [],
      ...(cls.components ? { components: cls.components } : {}), ...(cls.properties ? { actorDefaults: { properties: cls.properties } } : {}),
    })));
    runtime.realizePlayWorld();
    const live = runtime.createSceneLayer("layer")!;
    runtime.start();
    for (let tick = 0; tick < 6; tick++) runtime.tick();
    const world = runtime.getWorld();
    const byGuid = world.liveActorsByGuid();
    const signature = (actor: Actor): string => {
      const authored = actor.guid.startsWith(`${live.guid}:`) ? actor.guid.slice(live.guid.length + 1) : null;
      if (authored && actors.some((entry) => entry.id === authored)) return authored;
      const parent = byGuid.get(String(actor.getVariable("parentId")));
      const index = actor.getVariable("itemIndex");
      return `${parent ? signature(parent) : "?"}/${actor.classId}#${typeof index === "number" ? index : "e"}`;
    };
    for (const actor of world.getActors()) {
      if (actor.sceneLayerId !== live.guid || actor.destroyed) continue;
      const pose = actorWorldTransform(actor, byGuid)!;
      played.set(signature(actor), { x: pose.position.x, y: pose.position.y, sx: pose.scale.x, sy: pose.scale.y });
    }
  } finally { runtime.stop(); }

  const byClass = new Map(classes.map((cls) => [cls.classId, cls]));
  const preview = expandSceneLayerNestedPreview(actors, {
    classOf: (classId): SceneLayerPreviewClass | null => {
      const cls = byClass.get(classId);
      return cls ? { components: cls.components ?? [], properties: cls.properties ?? {}, switcher: cls.parent === "SceneLayerActorSwitcher", name: classId } : null;
    },
  });
  const layout = resolveOverlayLayout(preview.actors);
  const previewById = new Map(preview.actors.map((actor) => [actor.id, actor]));
  const previewSignature = (actor: SerializedActor): string => {
    if (!preview.owners.has(actor.id)) return actor.id;
    const parent = actor.parentId ? previewById.get(actor.parentId) : undefined;
    const index = actor.properties?.itemIndex;
    return `${parent ? previewSignature(parent) : "?"}/${actor.classId}#${typeof index === "number" ? index : "e"}`;
  };
  const previewed = new Map(preview.actors.map((actor) => {
    const rect = layout.entries.get(actor.id)?.rect;
    return [previewSignature(actor), { x: rect?.x ?? NaN, y: rect?.y ?? NaN, width: rect?.width ?? NaN, height: rect?.height ?? NaN }] as const;
  }));
  return { played, previewed, preview };
}

/** The preview realized exactly what Play did, each at Play's laid-out position. */
function expectSamePicture(played: ReadonlyMap<string, { x: number; y: number }>, previewed: ReadonlyMap<string, { x: number; y: number }>): void {
  expect([...previewed.keys()].sort()).toEqual([...played.keys()].sort());
  for (const [key, pose] of played) {
    const shown = previewed.get(key)!;
    expect(shown.x, key).toBeCloseTo(pose.x, 6);
    expect(shown.y, key).toBeCloseTo(pose.y, 6);
  }
}

const switcherFrame = (properties: Record<string, unknown> = {}): SerializedActor => createActor("menu", "Menu", {
  classId: "Menu", transform: { position: [100, 200, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, properties,
  layoutContainer: { sizeToContent: true, paddingLeft: 25, paddingTop: 25, paddingRight: 25, paddingBottom: 25 },
  components: [{ id: "frame", classId: "2DPanelComponent", properties: {} }],
});
const cardA: FixtureClass = { classId: "CardA", parent: "SceneLayerActor", components: [
  { id: "column", classId: "2DVerticalBoxComponent", properties: { widthMode: "content", heightMode: "content", gap: 10 } },
  material("title", [2, 0.5], "column"), material("body", [1, 0.75], "column"),
] };
const cardB: FixtureClass = { classId: "CardB", parent: "SceneLayerActor", components: [
  { id: "rows", classId: "2DVirtualizedListComponent", properties: { width: 300, height: 200, itemClassId: "Row", itemCount: 20, itemWidth: 300, itemHeight: 50, gap: 10, overscan: 0 } },
] };
const row: FixtureClass = { classId: "Row", parent: "SceneLayerActorSwitcher", components: [material("background", [2.5, 0.4])],
  properties: { sceneLayerActors: ["Chip"], initialIndex: 0 } };
const chip: FixtureClass = { classId: "Chip", parent: "SceneLayerActor", components: [material("dot", [0.2, 0.2])] };
const menu = (entries: unknown[], initialIndex?: number): FixtureClass => ({ classId: "Menu", parent: "SceneLayerActorSwitcher",
  properties: { sceneLayerActors: entries, ...(initialIndex === undefined ? {} : { initialIndex }) } });

describe("Scene Layer nested content preview", () => {
  it("previews a Switcher's Play-start entry inside its Size To Content frame where Play lays it out", async () => {
    const { played, previewed } = await playAndPreview([switcherFrame()], [menu(["CardA", "CardB"]), cardA, cardB, row, chip]);
    expect([...previewed.keys()]).toContain("menu/CardA#e");
    expectSamePicture(played, previewed);
    // The frame sizes to the entry (200 × 135 plus 25 padding on each side), as Play's does: scale 2.5 × 1.85 of its 100 px square.
    expect(previewed.get("menu")?.width).toBeCloseTo(250, 6);
    expect(previewed.get("menu")?.height).toBeCloseTo(185, 6);
    expect(played.get("menu")?.sx).toBeCloseTo(2.5, 6);
    expect(played.get("menu")?.sy).toBeCloseTo(1.85, 6);
  });

  it("previews the items a list shows, and a list in a Switcher entry whose items are Switchers, as Play realizes them", async () => {
    const list = createActor("list", "List", { classId: "SceneLayerActor", transform: { position: [-300, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ id: "items", classId: "2DVirtualizedListComponent", properties: { width: 400, height: 260, itemClassId: "Row", itemCount: 30, itemWidth: 400, itemHeight: 60, gap: 20, overscan: 0 } }] });
    const { played, previewed } = await playAndPreview([switcherFrame({ initialIndex: 1 }), list], [menu(["CardA", "CardB"]), cardA, cardB, row, chip]);
    // 260 / (60 + 20) shows 4 rows; the entry's 200 / (50 + 10) shows 4; each row shows its Chip.
    expect([...previewed.keys()].filter((key) => key.startsWith("list/Row#"))).toHaveLength(4 * 2);
    expect(previewed.has("menu/CardB#e/Row#3/Chip#e")).toBe(true);
    expectSamePicture(played, previewed);
  });

  it("realizes no list item inside a Class it already shows, and stops Switchers at Play's spawn depth", async () => {
    const loop: FixtureClass = { classId: "Loop", parent: "SceneLayerActor", components: [
      { id: "again", classId: "2DVirtualizedListComponent", properties: { width: 100, height: 100, itemClassId: "Loop", itemCount: 3, overscan: 0 } },
      material("tile", [0.5, 0.5]),
    ] };
    const deep: FixtureClass = { classId: "Deep", parent: "SceneLayerActorSwitcher", components: [material("step", [0.1, 0.1])], properties: { sceneLayerActors: ["Deep"] } };
    const host = createActor("host", "Host", { classId: "SceneLayerActor",
      components: [{ id: "list", classId: "2DVirtualizedListComponent", properties: { width: 100, height: 200, itemClassId: "Loop", itemCount: 5, overscan: 0 } }] });
    const tower = createActor("tower", "Tower", { classId: "Deep", components: [material("step", [0.1, 0.1])] });
    const { played, previewed } = await playAndPreview([host, tower], [loop, deep]);
    expect([...previewed.keys()].filter((key) => key.startsWith("host/"))).toEqual(["host/Loop#0", "host/Loop#1"]);
    expect([...previewed.keys()].filter((key) => key.startsWith("tower/"))).toHaveLength(SCENE_LAYER_SPAWN_DEPTH_LIMIT);
    expectSamePicture(played, previewed);
  });

  it("shows nothing for an entry that names a missing Class, for Initial Index -1 and for an out-of-range index", async () => {
    for (const [entries, initialIndex] of [[["Missing"], 0], [["CardA"], -1], [["CardA"], 3]] as const) {
      const { played, previewed } = await playAndPreview([switcherFrame()], [menu([...entries], initialIndex), cardA]);
      expect([...previewed.keys()]).toEqual(["menu"]);
      expectSamePicture(played, previewed);
    }
  });

  it("bounds a list of self-referencing Switchers by the preview's actor limit, in one layout pass", () => {
    // Each of the 50 rows is a Switcher whose entry is its own Class: Play nests 32 deep in each, 1,650 actors in all.
    const list = createActor("list", "List", { classId: "SceneLayerActor", components: [
      { id: "items", classId: "2DVirtualizedListComponent", properties: { width: 400, height: 10000, itemClassId: "Deep", itemCount: 500, itemHeight: 100, overscan: 0 } },
    ] });
    const preview = expandSceneLayerNestedPreview([list], {
      classOf: (classId) => classId === "Deep" ? { components: [material("step", [0.5, 0.5])], properties: { sceneLayerActors: ["Deep"] }, switcher: true, name: "Deep" } : null,
    });
    expect(preview.generated).toHaveLength(SCENE_LAYER_PREVIEW_ACTOR_LIMIT);
    const rows = preview.generated.filter((actor) => actor.parentId === "list");
    expect(rows.length).toBeLessThanOrEqual(50);
    // Rows realize in order, each with its whole chain, until the limit stops one.
    expect(preview.generated.filter((actor) => actor.parentId === rows[0]!.id)).toHaveLength(1);
    // One layout finds the list's window; no realized Class holds a list, so none follows.
    expect(preview.layoutPasses).toBe(1);
  });

  it("previews only the visible items, without the overscan, up to the item limit", () => {
    const list = createActor("list", "List", { classId: "SceneLayerActor", components: [
      { id: "items", classId: "2DVirtualizedListComponent", properties: { width: 400, height: 10000, itemClassId: "Row", itemCount: 500, itemHeight: 100, overscan: 8 } },
      { id: "few", classId: "2DVirtualizedListComponent", properties: { width: 400, height: 300, itemClassId: "Row", itemCount: 500, itemHeight: 100, overscan: 8, scrollY: 1000 } },
    ] });
    const preview = expandSceneLayerNestedPreview([list], {
      classOf: (classId) => classId === "Row" ? { components: [material("background", [1, 1])], properties: {}, switcher: false, name: "Row" } : null,
    });
    const indices = (component: string) => preview.generated.filter((actor) => actor.properties?.virtualizedContainerId === component).map((actor) => actor.properties?.itemIndex);
    expect(indices("items")).toEqual(Array.from({ length: 50 }, (_, index) => index));
    // Scrolled to 10 with three rows showing: rows 10, 11 and 12, none of the overscan's.
    expect(indices("few")).toEqual([10, 11, 12]);
  });
});
