import { describe, expect, it, vi } from "vitest";
import {
  createActor, createSeededRng, resolveOverlayLayout, type OverlayLayoutCanvas, type OverlayLayoutEntry, type SerializedActor, type SerializedComponent, type SerializedTransform,
} from "@haptic/core";
import { ClassRegistry, World, type Actor, type ActorComponent } from "@haptic/object-model";
import { SceneLayerLayout } from "./scene-layer-layout";
import { layoutUpdateVerification } from "./scene-layer-layout-verification";
import { SceneLayerWrites } from "./scene-layer-writes";
import { sceneLayerActors } from "./world-layer-index";

const LAYER = "layer";
const live = ([x, y, z]: readonly number[], [rx, ry, rz, rw]: readonly number[], [sx, sy, sz]: readonly number[]) =>
  ({ position: { x: x!, y: y!, z: z! }, rotation: { x: rx!, y: ry!, z: rz!, w: rw! }, scale: { x: sx!, y: sy!, z: sz! } });

/** A layer in a World, kept beside its document: every edit goes to both. */
function layerFixture() {
  const world = new World({ seed: 1, dt: 0.1, classRegistry: new ClassRegistry() });
  const layout = new SceneLayerLayout(new SceneLayerWrites(world));
  const document: SerializedActor[] = [];
  const attach = (actor: Actor, { id, classId, parentId, properties, transform }: SerializedComponent) => {
    const component = world.createComponent({ guid: id, classId, parentId: parentId ?? null, variables: { ...properties } });
    if (transform) component.transform = live(transform.position, transform.rotation, transform.scale);
    actor.attachComponent(component);
  };
  const spawn = (entry: SerializedActor) => {
    document.push(entry);
    const { layoutSlot, layoutContainer, canvasSlot, visibility } = entry;
    const actor = world.createActor({ guid: entry.id, classId: "SceneLayerActor", sceneLayerId: LAYER,
      variables: { name: entry.name, ...(entry.parentId ? { parentId: entry.parentId } : {}), ...(layoutSlot ? { layoutSlot } : {}), ...(layoutContainer ? { layoutContainer } : {}), ...(canvasSlot ? { canvasSlot } : {}), ...(visibility ? { visibility } : {}) } });
    actor.transform = live(entry.transform.position, entry.transform.rotation, entry.transform.scale);
    for (const component of entry.components) attach(actor, component);
    world.spawnActorNow(actor);
  };
  return { world, layout, document, spawn, attach, actor: (id: string) => world.findActor(id)! };
}

describe("Scene Layer layout by trees", () => {
  it.each([
    ...[1, 2, 3, 4, 5, 6].map((seed) => ({ seed, layer: "of many trees", rooted: false })),
    ...[7, 8, 9, 10, 11, 12].map((seed) => ({ seed, layer: "under one root", rooted: true })),
  ])("places and reports every element as laying the whole layer out does, whatever changed (seed $seed, $layer)", { timeout: 20_000 }, ({ seed, rooted }) => {
    // The breaks: a tree left as it was though something in it, or something every tree reads, changed; an element that
    // moved to another tree or went; an entry reported from an older layout, or not reported. Under one root, a HUD's
    // usual shape, most changes are laid out in part, without the Masks that cut across a tree.
    const f = layerFixture(), rng = createSeededRng(seed);
    const pick = <T,>(values: readonly T[]): T => values[Math.floor(rng.nextFloat() * values.length)]!;
    const number = (limit: number) => Math.round(rng.nextFloat() * limit);
    let turn = 0;
    // A written pose is never one the layout placed: writing a placed rotation or scale back keeps the design's.
    const pose = (written = false): SerializedTransform => {
      const angle = pick([0, 0, 0.3]) + (written ? (turn += 0.001) : 0);
      return { position: [number(400) - 200, number(300) - 150, number(5)], rotation: [0, 0, Math.sin(angle), Math.cos(angle)], scale: [0.5 + number(4) / 2 + (written ? turn : 0), 0.5 + number(4) / 2 + (written ? turn : 0), 1] };
    };
    const slotOf = () => pick([undefined, { size: "fill" as const, fillWeight: 1 + number(2) }, { horizontalAlignment: "fill" as const, verticalAlignment: "top" as const }, { paddingLeft: number(20) }]);
    const containerOf = () => pick([undefined, undefined, { sizeToContent: true }, { clipping: "clip" as const }, { paddingTop: number(12) }]);
    const PROPERTIES: Record<string, () => Record<string, unknown>> = {
      "2DVerticalBoxComponent": () => ({ width: 100 + number(300), height: 100 + number(300), gap: number(10), heightMode: pick(["fixed", "content"]) }),
      "2DHorizontalBoxComponent": () => ({ width: 100 + number(300), height: 40 + number(100), widthMode: pick(["fixed", "content"]) }),
      "2DOverlayBoxComponent": () => ({ width: 100 + number(300), height: 100 + number(300), paddingLeft: number(20) }),
      "2DScrollBoxComponent": () => ({ width: 200, height: 100 + number(100), scrollY: number(200) }),
      "2DScaleBoxComponent": () => ({ width: 100 + number(300), height: 100 + number(100) }),
      "2DTextComponent": () => ({ text: "word ".repeat(1 + number(4)), size: 16 + number(20), overflowPolicy: pick(["overflow", "clip"]) }),
      "2DPanelComponent": () => ({}),
      "2DTextureComponent": () => ({ textureGuid: pick(["small", "wide"]) }),
      "2DButtonComponent": () => ({ enabled: pick([true, false]) }),
      "2DMaskComponent": () => ({}),
    };
    if (rooted) delete PROPERTIES["2DMaskComponent"];
    const textures: Record<string, { width: number; height: number }> = { small: { width: 32, height: 32 }, wide: { width: 256, height: 64 } };
    let canvas: OverlayLayoutCanvas | undefined, safeArea = {}, serial = 0;
    const component = (id: string, parentId: string | null = null): SerializedComponent => {
      const classId = pick(Object.keys(PROPERTIES)), layoutSlot = slotOf(), layoutContainer = containerOf();
      return { id, classId, parentId, transform: pose(), properties: { ...PROPERTIES[classId]!(), ...(layoutSlot ? { layoutSlot } : {}), ...(layoutContainer ? { layoutContainer } : {}) } };
    };
    const under = (id: string, ancestor: string): boolean => {
      for (let at: string | null | undefined = id; at; at = f.document.find((entry) => entry.id === at)?.parentId) if (at === ancestor) return true;
      return false;
    };
    const spawn = (id = `actor-${++serial}`) => {
      const layoutSlot = slotOf(), layoutContainer = containerOf();
      const visual = component(`${id}-a`);
      f.spawn(createActor(id, id, { classId: "SceneLayerActor", parentId: rooted ? f.document.length ? pick(f.document).id : null : f.document.length > 3 && rng.nextFloat() < 0.75 ? pick(f.document).id : null, transform: pose(),
        ...(layoutSlot ? { layoutSlot } : {}), ...(layoutContainer ? { layoutContainer } : {}), ...(rng.nextFloat() < 0.3 ? { canvasSlot: { alignmentX: 0.25, anchorMinX: 0, anchorMinY: 1, anchorMaxX: pick([0, 1]), anchorMaxY: 1 } } : {}),
        components: [visual, ...(rng.nextFloat() < 0.4 ? [component(`${id}-b`, pick([null, visual.id]))] : [])] }));
    };
    const destroy = (entry: SerializedActor) => {
      // Under one root, its children go with it.
      if (rooted) for (const child of f.document.filter(({ parentId }) => parentId === entry.id)) destroy(child);
      f.world.destroyActorInstance(f.actor(entry.id));
      f.world.flushPending();
      f.document.splice(f.document.indexOf(entry), 1);
    };
    /** Any actor, but the one root every other is under. */
    const removable = () => rooted ? f.document.slice(1) : f.document;
    const edits: Array<() => void> = [
      () => spawn(), () => spawn(),
      // Destroys an actor; without one root, its children stay, without a parent.
      () => { if (removable().length) destroy(pick(removable())); },
      () => { // Another actor under the guid of one that ends before the next layout.
        const leaves = removable().filter(({ id }) => !f.document.some(({ parentId }) => parentId === id));
        if (!leaves.length) return;
        const entry = pick(leaves);
        destroy(entry);
        spawn(entry.id);
      },
      () => { // Moves an actor under another, or out.
        const entry = pick(f.document), parent = pick([...rooted ? [] : [null], ...f.document.map(({ id }) => id)]);
        if (parent && under(parent, entry.id) || rooted && entry === f.document[0]) return;
        entry.parentId = parent;
        if (parent) f.actor(entry.id).setVariable("parentId", parent); else f.actor(entry.id).variables.delete("parentId");
      },
      () => { const entry = pick(f.document); entry.transform = pose(true); f.actor(entry.id).transform = live(entry.transform.position, entry.transform.rotation, entry.transform.scale); },
      () => { const entry = pick(f.document), visibility = pick([undefined, "hidden", "collapsed", "selfHitTestInvisible"] as const); entry.visibility = visibility; f.actor(entry.id).setVariable("visibility", visibility); },
      () => { const entry = pick(f.document); entry.layoutSlot = slotOf(); f.actor(entry.id).setVariable("layoutSlot", entry.layoutSlot); },
      () => { const entry = pick(f.document); entry.layoutContainer = containerOf(); f.actor(entry.id).setVariable("layoutContainer", entry.layoutContainer); },
      ...Array.from({ length: 4 }, () => () => {
        const entry = pick(f.document), target = entry.components.length ? pick(entry.components) : undefined;
        if (!target) return;
        const written = PROPERTIES[target.classId]!(), owner = f.actor(entry.id).components.find(({ guid }) => guid === target.id)!;
        Object.assign(target.properties, written);
        for (const [name, value] of Object.entries(written)) owner.setVariable(name, value);
      }),
      ...Array.from({ length: 3 }, () => () => { // New words alone, often as wide as the old: a clock, a score.
        for (const entry of f.document) for (const target of entry.components) {
          if (target.classId !== "2DTextComponent" || rng.nextFloat() < 0.5) continue;
          const text = pick([() => String(100 + number(899)), () => `${number(9)}${number(9)} ${number(9)}`, () => `${number(9)} ${number(9)}${number(9)}`])();
          target.properties.text = text;
          f.actor(entry.id).components.find(({ guid }) => guid === target.id)!.setVariable("text", text);
        }
      }),
      () => { const entry = pick(f.document), target = component(`${entry.id}-${++serial}`); entry.components.push(target); f.attach(f.actor(entry.id), target); },
      () => { // A write the layout does not read, which must change nothing.
        f.actor(pick(f.document).id).setVariable("score", number(100));
      },
      () => { textures.small = { width: 16 + number(64), height: 32 }; },
      () => { safeArea = { left: number(40), top: number(40) }; },
      () => { canvas = pick([undefined, { design: { width: 800, height: 600, center: [0, 0] }, view: { width: 800 + number(400), height: 600, center: [0, 0] }, rootAnchor: "center" }]); },
    ];
    for (let index = 0; index < 12; index++) spawn();
    /** The entries as a listener that was told every change has them. */
    const told = new Map<string, OverlayLayoutEntry>(), orders = new Map<string, readonly [number, number]>();
    let partial = 0, scrolls = 0;
    const checked = layoutUpdateVerification().checks;
    for (let step = 0; step < 160; step++) {
      for (let count = step === 0 ? 0 : 1 + number(1); count > 0; count--) if (f.document.length > 0) pick(edits)(); else spawn();
      f.layout.update(LAYER, sceneLayerActors(f.world, LAYER), textures, safeArea, undefined, canvas);
      const whole = resolveOverlayLayout(f.document, { textureSize: (guid) => textures[guid], safeAreaInsets: safeArea, includeUnmanagedBounds: true, canvas });
      expect(Object.fromEntries(f.layout.entries(LAYER)), `entries at step ${step}`).toEqual(Object.fromEntries(whole.entries));
      const { laid, removed } = f.layout.takeChanges(LAYER);
      if (laid.size > 0 && laid.size < whole.entries.size) partial++;
      for (const key of removed) expect(told.delete(key)).toBe(true);
      for (const [key, { entry, scrollOrder }] of laid) {
        told.set(key, entry);
        expect(!!scrollOrder).toBe(!!entry.scroll);
        if (scrollOrder) orders.set(key, scrollOrder);
      }
      expect(Object.fromEntries(told), `reported at step ${step}`).toEqual(Object.fromEntries(whole.entries));
      // The scrolling boxes in the order the whole layout has them, which decides between two that take a scroll as well.
      const boxes = [...whole.entries].filter(([, { scroll }]) => scroll).map(([key]) => key);
      expect([...boxes].sort((a, b) => orders.get(a)![0] - orders.get(b)![0] || orders.get(a)![1] - orders.get(b)![1]), `scroll order at step ${step}`).toEqual(boxes);
      scrolls = Math.max(scrolls, boxes.length);
      for (const actor of whole.actors) {
        const target = f.actor(actor.id);
        const placed = (element: Actor | ActorComponent, { position, rotation, scale }: SerializedTransform) =>
          expect(element.transform, `${actor.id} ${element.classId} at step ${step}`).toEqual(live(position, rotation, scale));
        placed(target, actor.transform);
        for (const entry of actor.components) placed(target.components.find(({ guid }) => guid === entry.id)!, entry.transform!);
      }
    }
    // Most changes left some of the layer alone.
    expect(partial).toBeGreaterThan(rooted ? 25 : 50);
    expect(scrolls).toBeGreaterThan(1);
    if (rooted) expect(layoutUpdateVerification().checks - checked).toBeGreaterThan(30);
  });

  it("lays every tree out again when an element switches something on for the whole layer", () => {
    const f = layerFixture();
    const element = (id: string, classId: string, extra: Partial<SerializedActor> = {}) =>
      createActor(id, id, { classId: "SceneLayerActor", components: [{ id: `${id}-part`, classId, properties: { width: 100, height: 100 } }], ...extra });
    const same = () => {
      f.layout.update(LAYER, sceneLayerActors(f.world, LAYER));
      expect(Object.fromEntries(f.layout.entries(LAYER))).toEqual(Object.fromEntries(resolveOverlayLayout(f.document, { includeUnmanagedBounds: true }).entries));
    };
    f.spawn(element("panel", "2DPanelComponent"));
    same();
    expect(f.layout.entries(LAYER).get("panel")!.clipping).toBeUndefined();
    // The first layout box of a layer has every slot container resolve its Clipping; without one, none does.
    f.spawn(element("box", "2DVerticalBoxComponent"));
    same();
    expect(f.layout.entries(LAYER).get("panel")!.clipping).toBe("overflow");
    f.world.destroyActorInstance(f.actor("box"));
    f.world.flushPending();
    f.document.pop();
    same();
    expect(f.layout.entries(LAYER).get("panel")!.clipping).toBeUndefined();
  });

  it("neither writes to nor reads the elements of a tree nothing changed in", () => {
    const f = layerFixture();
    const box = (id: string, parentId: string | null, classId: string, properties: Record<string, unknown> = {}) =>
      f.spawn(createActor(id, id, { classId: "SceneLayerActor", parentId, components: [{ id: `${id}-part`, classId, properties }] }));
    for (const root of ["score", "menu"]) {
      box(root, null, "2DVerticalBoxComponent", { width: 300, height: 300 });
      box(`${root}-label`, root, "2DTextComponent", { text: "0" });
    }
    const update = () => f.layout.update(LAYER, sceneLayerActors(f.world, LAYER));
    update();
    f.layout.takeChanges(LAYER);
    const menu = ["menu", "menu-label"].flatMap((id) => [f.actor(id), ...f.actor(id).components]);
    const reads = menu.map((owner) => vi.spyOn(owner, "getVariable"));
    const revisions = () => menu.map((owner) => [owner.transformRevision, owner.variablesRevision]);
    const before = revisions();
    f.actor("score-label").components[0]!.setVariable("text", "1000");
    expect(update()).not.toBeNull();
    expect([...f.layout.takeChanges(LAYER).laid.keys()].sort()).toEqual(["score", "score-label", "score-label/score-label-part", "score/score-part"]);
    // A number that pops up over them, and goes.
    box("damage", null, "2DTextComponent", { text: "42" });
    expect(update()).not.toBeNull();
    expect([...f.layout.takeChanges(LAYER).laid.keys()]).toEqual(["damage", "damage/damage-part"]);
    f.world.destroyActorInstance(f.actor("damage"));
    f.world.flushPending();
    expect(update()).not.toBeNull();
    expect(f.layout.takeChanges(LAYER)).toEqual({ laid: new Map(), removed: ["damage", "damage/damage-part"] });
    expect(revisions()).toEqual(before);
    expect(reads.flatMap((read) => read.mock.calls)).toEqual([]);
  });

  it("leaves a tree as it was when new words measure as the old did, at every width it was measured at", () => {
    const f = layerFixture();
    const row = { size: "auto" as const };
    f.spawn(createActor("row", "Row", { classId: "SceneLayerActor", components: [{ id: "row-box", classId: "2DHorizontalBoxComponent", properties: { widthMode: "content", heightMode: "content" } }] }));
    for (const id of ["score", "unit"]) f.spawn(createActor(id, id, { classId: "SceneLayerActor", parentId: "row", layoutSlot: row,
      components: [{ id: `${id}-text`, classId: "2DTextComponent", properties: { text: id === "score" ? "100" : "points" } }] }));
    // A text in a narrow cell, whose lines wrap there.
    f.spawn(createActor("note", "Note", { classId: "SceneLayerActor", components: [{ id: "note-box", classId: "2DVerticalBoxComponent", properties: { width: 60, height: 300 } }] }));
    f.spawn(createActor("words", "Words", { classId: "SceneLayerActor", parentId: "note", layoutSlot: { horizontalAlignment: "fill" },
      components: [{ id: "words-text", classId: "2DTextComponent", properties: { text: "11 1111 1", size: 24 } }] }));
    const say = (id: string, text: string) => {
      f.actor(id).components[0]!.setVariable("text", text);
      f.document.find((entry) => entry.id === id)!.components[0]!.properties.text = text;
      f.layout.update(LAYER, sceneLayerActors(f.world, LAYER));
      expect(Object.fromEntries(f.layout.entries(LAYER))).toEqual(Object.fromEntries(resolveOverlayLayout(f.document, { includeUnmanagedBounds: true }).entries));
      return [...f.layout.takeChanges(LAYER).laid.keys()].sort();
    };
    const score = ["row", "row/row-box", "score", "score/score-text", "unit", "unit/unit-text"], note = ["note", "note/note-box", "words", "words/words-text"];
    say("score", "100");
    // Digits are equally wide: a score counts without its row being laid out.
    expect(say("score", "257")).toEqual([]);
    expect(say("score", "999")).toEqual([]);
    expect(say("score", "1000")).toEqual(score);
    expect(say("score", "1001")).toEqual([]);
    // As wide on one line, and as high in its cell.
    expect(say("words", "22 2222 2")).toEqual([]);
    // As wide on one line, but broken into other lines there.
    expect(say("words", "2 22 2222")).toEqual(note);
    // The words are kept too: saying the old ones again is a change like any other.
    expect(say("words", "11 1111 1")).toEqual(note);
  });

  it("reports an actor again once it draws from another render slot", () => {
    const f = layerFixture();
    f.spawn(createActor("label", "Label", { classId: "SceneLayerActor", components: [{ id: "text", classId: "2DTextComponent", properties: { text: "a" } }] }));
    f.layout.update(LAYER, sceneLayerActors(f.world, LAYER));
    const first = f.layout.takeChanges(LAYER).laid;
    expect(f.layout.hasChanges(LAYER)).toBe(false);
    f.layout.resend(f.actor("label"));
    expect(f.layout.hasChanges(LAYER)).toBe(true);
    expect(f.layout.takeChanges(LAYER).laid).toEqual(first);
  });

  it("lays out everything after a layout that threw half way, and reports what left before it", () => {
    const f = layerFixture(), texture = (id: string, textureGuid: string) => f.spawn(createActor(id, id, { classId: "SceneLayerActor",
      components: [{ id: `${id}-image`, classId: "2DTextureComponent", properties: { textureGuid } }] }));
    let failing = false;
    const sizes = { small: { width: 32, height: 32 }, get broken(): { width: number; height: number } { if (failing) throw new Error("no size"); return { width: 64, height: 64 }; } };
    const update = () => f.layout.update(LAYER, sceneLayerActors(f.world, LAYER), sizes);
    texture("kept", "small");
    texture("gone", "small");
    update();
    f.layout.takeChanges(LAYER);
    f.world.destroyActorInstance(f.actor("gone"));
    f.world.flushPending();
    f.document.splice(1, 1);
    texture("added", "broken");
    failing = true;
    expect(update).toThrow("no size");
    f.actor("kept").components[0]!.setVariable("textureGuid", "broken");
    f.document[0]!.components[0]!.properties.textureGuid = "broken";
    failing = false;
    update();
    const { laid, removed } = f.layout.takeChanges(LAYER);
    expect([...removed].sort()).toEqual(["gone", "gone/gone-image"]);
    expect([...laid.keys()].sort()).toEqual(["added", "added/added-image", "kept", "kept/kept-image"]);
    expect(Object.fromEntries(f.layout.entries(LAYER))).toEqual(Object.fromEntries(resolveOverlayLayout(f.document, { includeUnmanagedBounds: true, textureSize: () => ({ width: 64, height: 64 }) }).entries));
  });

  it("lays out what an actor holds now after a layout that threw, not a value written for that one and put back since", () => {
    const f = layerFixture(), texture = (id: string, textureGuid: string) => f.spawn(createActor(id, id, { classId: "SceneLayerActor",
      components: [{ id: `${id}-image`, classId: "2DTextureComponent", properties: { textureGuid } }] }));
    let failing = false;
    const sizes = { small: { width: 32, height: 32 }, large: { width: 96, height: 96 }, get broken(): { width: number; height: number } { if (failing) throw new Error("no size"); return { width: 64, height: 64 }; } };
    const update = () => f.layout.update(LAYER, sceneLayerActors(f.world, LAYER), sizes);
    const laidOut = () => JSON.stringify(f.layout.entries(LAYER).get("shown"));
    texture("shown", "small");
    update();
    const before = laidOut();
    f.actor("shown").components[0]!.setVariable("textureGuid", "large");
    texture("added", "broken");
    failing = true;
    expect(update).toThrow("no size");
    f.actor("shown").components[0]!.setVariable("textureGuid", "small");
    failing = false;
    update();
    expect(laidOut()).toBe(before);
  });
});
