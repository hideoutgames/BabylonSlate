import { describe, expect, it, vi } from "vitest";
import { ClassRegistry, World, type Actor, type ActorComponent } from "@haptic/object-model";
import { SceneLayerLayout } from "./scene-layer-layout";

function row(world: World, layerId: string, id: string, authoredX: number) {
  const actor = world.createActor({ guid: id, classId: "SceneLayerActor", sceneLayerId: layerId });
  const box = world.createComponent({ guid: "box", classId: "2DHorizontalBoxComponent", variables: { width: 400, height: 200 } });
  // A placed button is its content: its Min Width gives this empty one a 100 px cell.
  const child = world.createComponent({ guid: "child", classId: "2DButtonComponent", parentId: "box", variables: { layoutSize: { minWidth: 100 } } });
  child.transform.position.x = authoredX;
  actor.attachComponent(box); actor.attachComponent(child); world.spawnActorNow(actor);
  return { actor, box, child };
}

describe("runtime layout ownership", () => {
  it("serializes only layout inputs, ignores cyclic runtime references, and preserves authored poses per live owner", () => {
    const world = new World({ seed: 1, dt: 0.1, classRegistry: new ClassRegistry() });
    const layout = new SceneLayerLayout();
    const a = row(world, "layer-a", "a", 7);
    const b = row(world, "layer-b", "b", 9);
    a.child.setVariable("target", a.actor);
    expect(() => layout.update("layer-a", world.getActors(), 100)).not.toThrow();
    layout.update("layer-b", world.getActors(), 100);
    a.child.setVariable("otherRuntimeObject", { self: a.child });
    expect(layout.update("layer-a", world.getActors(), 100)).toBeNull();
    a.box.destroyed = true; a.child.parentId = null;
    layout.update("layer-a", world.getActors(), 100);
    expect(a.child.transform.position.x).toBe(7);
    expect(b.child.transform.position.x).not.toBe(9);
  });

  it("keeps the rest of a slotted pose's design when only its Z (the Z-Order) is written", () => {
    const world = new World({ seed: 1, dt: 0.1, classRegistry: new ClassRegistry() });
    const layout = new SceneLayerLayout();
    const a = row(world, "layer-a", "a", 7);
    layout.update("layer-a", world.getActors(), 100);
    const laidOutX = a.child.transform.position.x;
    expect(laidOutX).not.toBe(7);
    a.child.transform.position.z = -5;
    layout.update("layer-a", world.getActors(), 100);
    expect([a.child.transform.position.x, a.child.transform.position.z]).toEqual([laidOutX, -5]);
    // Out of its slot, the child returns to its authored X and keeps the Z written.
    a.box.destroyed = true; a.child.parentId = null;
    layout.update("layer-a", world.getActors(), 100);
    expect([a.child.transform.position.x, a.child.transform.position.z]).toEqual([7, -5]);
  });

  it("arranges replacement objects even when their serialized source matches the previous instance", () => {
    const world = new World({ seed: 1, dt: 0.1, classRegistry: new ClassRegistry() });
    const layout = new SceneLayerLayout();
    const first = row(world, "layer", "actor", 7);
    layout.update("layer", [first.actor], 100);
    const replacementWorld = new World({ seed: 2, dt: 0.1, classRegistry: new ClassRegistry() });
    const replacement = row(replacementWorld, "layer", "actor", 7);
    expect(layout.update("layer", [replacement.actor], 100)).not.toBeNull();
    expect(replacement.child.transform.position.x).toBe(-1.5);
    expect(layout.update("layer", [replacement.actor], 100)).toBeNull();
  });
});

describe("unchanged layer detection", () => {
  function settled() {
    const world = new World({ seed: 1, dt: 0.1, classRegistry: new ClassRegistry() });
    const layout = new SceneLayerLayout();
    const owner = row(world, "layer", "a", 7);
    expect(layout.update("layer", world.getActors(), 100)).not.toBeNull();
    return { world, layout, ...owner, update: () => layout.update("layer", world.getActors(), 100) };
  }
  const readsVariables = (...owners: Array<Actor | ActorComponent>) => owners.map((owner) => vi.spyOn(owner, "getVariable"));

  it("reads no variable of a layer nothing wrote to, and ignores rewriting a value with itself", () => {
    const f = settled();
    f.actor.setVariable("visibility", undefined);
    f.update();
    const reads = readsVariables(f.actor, f.box, f.child);
    expect(f.update()).toBeNull();
    f.box.setVariable("width", 400);
    f.actor.setVariable("visibility", undefined);
    expect(f.update()).toBeNull();
    expect(reads.flatMap((read) => read.mock.calls)).toHaveLength(0);
  });

  it("arranges again after a variable write, then settles", () => {
    const f = settled();
    f.box.setVariable("width", 800);
    expect(f.update()).not.toBeNull();
    expect(f.child.transform.position.x).toBe(-3.5);
    const reads = readsVariables(f.actor, f.box, f.child);
    expect(f.update()).toBeNull();
    expect(reads.flatMap((read) => read.mock.calls)).toHaveLength(0);
  });

  it("settles after a write the layout does not read instead of re-checking every tick", () => {
    const f = settled();
    f.child.setVariable("hoverCount", 1);
    expect(f.update()).toBeNull();
    const reads = readsVariables(f.child);
    expect(f.update()).toBeNull();
    expect(reads[0]!.mock.calls).toHaveLength(0);
  });

  it("re-reads only the owner written to while a variable the layout does not read changes every tick", () => {
    const f = settled();
    const others = readsVariables(f.actor, f.box);
    for (let tick = 1; tick <= 3; tick++) {
      // An opacity a Timeline animates: the layout arranges by size and text, not by it.
      f.child.setVariable("opacity", tick / 4);
      expect(f.update()).toBeNull();
    }
    expect(others.flatMap((read) => read.mock.calls)).toHaveLength(0);
    others.forEach((read) => read.mockClear());
    const components = readsVariables(f.child);
    for (let tick = 1; tick <= 3; tick++) {
      f.actor.setVariable("score", tick);
      expect(f.update()).toBeNull();
    }
    expect([...components, others[1]!].flatMap((read) => read.mock.calls)).toHaveLength(0);
  });

  it("arranges again when a layout variable changes on an owner that other writes also touched", () => {
    const f = settled();
    f.box.setVariable("opacity", 0.5);
    expect(f.update()).toBeNull();
    f.box.setVariable("opacity", 0.25);
    f.box.setVariable("width", 800);
    expect(f.update()).not.toBeNull();
    expect(f.child.transform.position.x).toBe(-3.5);
    // A value the layout no longer reads as set counts as a change too.
    f.box.setVariable("width", Number.NaN);
    expect(f.update()).not.toBeNull();
  });

  it.each([
    ["its name", (f: ReturnType<typeof settled>) => { f.actor.setVariable("name", "Row"); }],
    ["its parent", (f: ReturnType<typeof settled>) => { f.actor.setVariable("parentId", "other"); }],
    ["its visibility", (f: ReturnType<typeof settled>) => { f.actor.setVariable("visibility", "collapsed"); }],
    ["its enabled state", (f: ReturnType<typeof settled>) => { f.actor.setVariable("enabled", false); }],
    ["the virtualized item it stands for", (f: ReturnType<typeof settled>) => {
      f.actor.setVariable("virtualizedContainerId", "list"); f.actor.setVariable("itemIndex", 2);
    }],
  ])("arranges again after a write to an actor changed %s, then settles", (_, change) => {
    const f = settled();
    f.actor.setVariable("score", 1);
    expect(f.update()).toBeNull();
    change(f);
    expect(f.update()).not.toBeNull();
    const reads = readsVariables(f.actor, f.box, f.child);
    expect(f.update()).toBeNull();
    expect(reads.flatMap((read) => read.mock.calls)).toHaveLength(0);
  });

  it.each([
    ["an actor position", (f: ReturnType<typeof settled>) => { f.actor.transform.position.y = 3; }],
    ["an actor scale", (f: ReturnType<typeof settled>) => { f.actor.transform.scale.x = 2; }],
    ["a component rotation", (f: ReturnType<typeof settled>) => { f.child.transform.rotation.z = 0.5; f.child.transform.rotation.w = Math.sqrt(0.75); }],
    ["a component position", (f: ReturnType<typeof settled>) => { f.child.transform.position.y = 2; }],
    ["a component's parent", (f: ReturnType<typeof settled>) => { f.child.parentId = null; }],
  ])("arranges again after %s changes in place, then settles", (_, change) => {
    const f = settled();
    change(f);
    expect(f.update()).not.toBeNull();
    expect(f.update()).toBeNull();
  });

  it("keeps a script's in-place pose edit as the design pose", () => {
    const f = settled();
    f.actor.transform.position.y = 3;
    f.update();
    expect(f.actor.transform.position.y).toBe(3);
    expect(f.update()).toBeNull();
    expect(f.actor.transform.position.y).toBe(3);
  });

  it("arranges the actors and components it is given when the list changes", () => {
    const f = settled();
    const extra = f.world.createActor({ guid: "extra", classId: "SceneLayerActor", sceneLayerId: "layer" });
    f.world.spawnActorNow(extra);
    expect(f.update()).not.toBeNull();
    const added = f.world.createComponent({ guid: "added", classId: "2DButtonComponent", parentId: "box" });
    f.actor.attachComponent(added);
    expect(f.update()).not.toBeNull();
    added.destroyed = true;
    expect(f.update()).not.toBeNull();
    expect(f.update()).toBeNull();
  });

  it("re-fits to a safe area or pixel density that changed", () => {
    const world = new World({ seed: 1, dt: 0.1, classRegistry: new ClassRegistry() });
    const layout = new SceneLayerLayout();
    const actor = world.createActor({ guid: "screen", classId: "SceneLayerActor", sceneLayerId: "layer" });
    actor.attachComponent(world.createComponent({ guid: "safe", classId: "2DSafeAreaComponent", variables: { width: 1000, height: 1000 } }));
    actor.attachComponent(world.createComponent({ guid: "content", classId: "2DMaterialComponent", parentId: "safe", variables: { layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "fill" } } }));
    world.spawnActorNow(actor);
    const update = (ppu: number, insets: { left?: number; top?: number }) => layout.update("layer", world.getActors(), ppu, {}, insets);
    const content = () => layout.entries("layer").get("screen/content")?.rect;
    expect(update(100, {})).not.toBeNull();
    expect(content()).toEqual({ x: 0, y: 0, width: 10, height: 10 });
    expect(update(100, {})).toBeNull();
    expect(update(100, { left: 1, top: 2 })).not.toBeNull();
    expect(content()).toEqual({ x: 0.5, y: -1, width: 9, height: 8 });
    expect(update(100, { left: 1, top: 2 })).toBeNull();
    expect(update(100, { left: 0, top: 0 })).not.toBeNull();
    expect(content()).toEqual({ x: 0, y: 0, width: 10, height: 10 });
    expect(update(50, { left: 0, top: 0 })).not.toBeNull();
  });

  it("re-measures a texture whose size loads or changes after the layer was laid out", () => {
    const world = new World({ seed: 1, dt: 0.1, classRegistry: new ClassRegistry() });
    const layout = new SceneLayerLayout();
    const actor = world.createActor({ guid: "icon", classId: "SceneLayerActor", sceneLayerId: "layer" });
    actor.attachComponent(world.createComponent({ guid: "tex", classId: "2DTextureComponent", variables: { textureGuid: "atlas" } }));
    world.spawnActorNow(actor);
    const sizes: Record<string, { width: number; height: number }> = {};
    const update = () => layout.update("layer", world.getActors(), 100, sizes);
    const width = () => layout.entries("layer").get("icon/tex")?.rect.width;
    expect(update()).not.toBeNull();
    expect(update()).toBeNull();
    sizes.atlas = { width: 200, height: 100 };
    expect(update()).not.toBeNull();
    expect(width()).toBe(2);
    expect(update()).toBeNull();
    sizes.atlas = { width: 400, height: 100 };
    expect(update()).not.toBeNull();
    expect(width()).toBe(4);
    sizes.atlas!.width = 600;
    expect(update()).not.toBeNull();
    expect(width()).toBe(6);
    expect(update()).toBeNull();
  });

  it("uses transformRevision to skip pose checks on steady frames and allows round-trip transform writes without relayout", () => {
    const f = settled();
    expect(f.update()).toBeNull();

    // Mutating and restoring the same position bumps transformRevision, falls back to value equality, and stays unchanged.
    const originalX = f.actor.transform.position.x;
    const revBefore = f.actor.transformRevision;
    f.actor.transform.position.x = originalX + 5;
    f.actor.transform.position.x = originalX;
    expect(f.actor.transformRevision).toBeGreaterThan(revBefore);
    expect(f.update()).toBeNull();

    // Actually changing a component transform triggers a relayout.
    f.child.transform.position.x += 1;
    expect(f.update()).not.toBeNull();
    expect(f.update()).toBeNull();
  });

  it("moves an anchored actor's design pose by what physics moved its drawn pose, keeping its size", () => {
    const world = new World({ seed: 1, dt: 0.1, classRegistry: new ClassRegistry() });
    const layout = new SceneLayerLayout();
    // An 8 × 6 canvas on a 10 × 6 view: a bottom-right anchored badge is drawn 1 unit right of its design pose.
    const canvas = { design: { width: 8, height: 6, center: [0, 0] as [number, number] }, view: { width: 10, height: 6, center: [0, 0] as [number, number] }, rootAnchor: "center" as const };
    const badge = world.createActor({ guid: "badge", classId: "SceneLayerActor", sceneLayerId: "layer", variables: { canvasSlot: { anchorMinX: 1, anchorMinY: 1, anchorMaxX: 1, anchorMaxY: 1 } } });
    badge.transform = { position: { x: 3, y: -2, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 2, y: 1, z: 1 } };
    badge.attachComponent(world.createComponent({ guid: "panel", classId: "2DPanelComponent" }));
    world.spawnActorNow(badge);
    layout.update("layer", world.getActors(), 100, {}, {}, undefined, canvas);
    expect(badge.transform.position.x).toBeCloseTo(4);
    // A body read back half a unit left and up of where it was drawn, turned.
    const turned = { x: 0, y: 0, z: Math.sin(Math.PI / 8), w: Math.cos(Math.PI / 8) };
    badge.writeTransformPoseFromPhysics({ x: 3.5, y: -1.5, z: 0 }, turned);
    layout.update("layer", world.getActors(), 100, {}, {}, undefined, canvas);
    expect([badge.transform.position.x, badge.transform.position.y]).toEqual([expect.closeTo(3.5), expect.closeTo(-1.5)]);
    expect(badge.transform.rotation.z).toBeCloseTo(turned.z);
    expect([badge.scriptTransform.position.x, badge.scriptTransform.position.y]).toEqual([expect.closeTo(2.5), expect.closeTo(-1.5)]);
    expect(badge.scriptTransform.scale).toEqual({ x: 2, y: 1, z: 1 });
  });
});
