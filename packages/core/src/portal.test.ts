import { describe, expect, it } from "vitest";
import { eulerDegreesToQuaternion } from "./euler";
import type { Quat, Vec3 } from "./math-rng";
import {
  composePortalMaps, mapPortalPoint, mapPortalRotation, mapPortalVector, parsePortalProperties, portalDistance, portalEntry, portalFrame, portalLinkOf, portalLinkValue,
  portalLocalPoint, portalMap, portalPath, type PortalFrame, type PortalOpening,
} from "./portal";
import { normalizeScene } from "./scene";
import { clearScenePropertyReferences, remapScenePropertyReferences } from "./scene-property-references";
import { remapSceneStreamingReferences } from "./scene-streaming";

const vec = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const yaw = (degrees: number): Quat => {
  const [x, y, z, w] = eulerDegreesToQuaternion([0, degrees, 0]);
  return { x, y, z, w };
};
/** A 200 × 300 opening at `position`, its front toward -Z turned by `degrees` about the up axis. */
const opening = (position: Vec3, degrees = 0): PortalFrame =>
  portalFrame({ position, rotation: yaw(degrees), scale: vec(1, 1, 1) }, 200, 300);
const expectVec = (actual: Vec3, x: number, y: number, z: number) => {
  expect(actual.x).toBeCloseTo(x, 5);
  expect(actual.y).toBeCloseTo(y, 5);
  expect(actual.z).toBeCloseTo(z, 5);
};

describe("portal authoring", () => {
  it("reads a link only when it names an actor and a component, and stores it as a typed Scene reference", () => {
    expect(portalLinkOf({ actorId: "b", componentId: "surface" })).toEqual({ actorId: "b", componentId: "surface" });
    expect(portalLinkOf({ actorId: "b" })).toBeNull();
    expect(portalLinkOf("b")).toBeNull();
    expect(parsePortalProperties({ linkTo: { $sceneValue: "reference", actorId: "b", componentId: "surface", extra: 1 } }).linkTo)
      .toEqual({ $sceneValue: "reference", actorId: "b", componentId: "surface" });
    expect(parsePortalProperties({ linkTo: 3 }).linkTo).toBeNull();
  });

  it("replaces invalid sizes and clamps the rest", () => {
    expect(parsePortalProperties({ width: 0, height: "tall", maxRecursion: 40, maxViewDistance: -5, resolutionScale: 0, materialGuid: "  " }))
      .toEqual({
        enabled: true, linkTo: null, linkBack: true, width: 200, height: 250, materialGuid: null, teleportEnabled: true, maxRecursion: 6, maxViewDistance: 0, resolutionScale: 0.1,
      });
    expect(parsePortalProperties({ maxRecursion: 1.6, teleportEnabled: false })).toMatchObject({ maxRecursion: 2, teleportEnabled: false });
  });

  it("normalizes Portal components when a scene loads", () => {
    const scene = normalizeScene({ actors: [{ id: "a", name: "Portal", components: [
      { id: "p", classId: "PortalComponent", properties: { width: 150, linkTo: { $sceneValue: "reference", actorId: "b", componentId: "q" } } },
    ] }] });
    expect(scene.actors[0]!.components[0]!.properties).toMatchObject({
      width: 150, height: 250, enabled: true, linkTo: { $sceneValue: "reference", actorId: "b", componentId: "q" },
    });
  });
});

describe("going through a portal", () => {
  it("comes out of the other portal's front, facing away from it, on the same side and at the same height", () => {
    // Both fronts face -Z: whoever walks +Z into the first leaves the second walking -Z.
    const map = portalMap(opening(vec(0, 0, 0)), opening(vec(1000, 0, 500)));
    expectVec(mapPortalPoint(map, vec(0, 0, 0)), 1000, 0, 500);
    // A step before the first is a step inside the second: behind its plane.
    expectVec(mapPortalPoint(map, vec(30, 20, -100)), 970, 20, 600);
    expectVec(mapPortalVector(map, vec(0, 0, 1)), 0, 0, -1);
    // To the walker's right (+X going +Z) stays to its right (-X going -Z).
    expectVec(mapPortalVector(map, vec(1, 0, 0)), -1, 0, 0);
  });

  it("turns by the difference between the two openings", () => {
    // The second faces -X (turned 90 degrees): the walker leaves it going -X.
    const map = portalMap(opening(vec(0, 0, 0)), opening(vec(0, 0, 1000), 90));
    expectVec(mapPortalVector(map, vec(0, 0, 1)), -1, 0, 0);
    const turned = mapPortalRotation(map, yaw(0));
    expect(Math.abs(turned.y)).toBeCloseTo(Math.SQRT1_2, 5);
  });

  it("is undone by going back, whatever the openings' poses", () => {
    const a = portalFrame({ position: vec(120, -40, 77), rotation: yaw(33), scale: vec(2, 0.5, 1) }, 200, 300);
    const [x, y, z, w] = eulerDegreesToQuaternion([70, 200, 15]);
    const b = portalFrame({ position: vec(-900, 300, 12), rotation: { x, y, z, w }, scale: vec(1, 1, 1) }, 200, 300);
    const there = portalMap(a, b), back = portalMap(b, a);
    expectVec(mapPortalPoint(back, mapPortalPoint(there, vec(5, 6, 7))), 5, 6, 7);
    expectVec(mapPortalPoint(composePortalMaps(there, back), vec(5, 6, 7)), 5, 6, 7);
  });

  it("lines up the bottom edges of openings of different sizes", () => {
    // Both stand on y = 0: 300 high at the first, 600 at the second.
    const small = opening(vec(0, 150, 0)), tall = portalFrame({ position: vec(1000, 300, 0), rotation: yaw(0), scale: vec(1, 2, 1) }, 200, 300);
    expectVec(mapPortalPoint(portalMap(small, tall), vec(0, 0, 0)), 1000, 0, 0);
    expectVec(mapPortalPoint(portalMap(tall, small), vec(1050, 100, 0)), -50, 100, 0);
  });

  it("turns back through a portal that leads to itself", () => {
    const frame = opening(vec(500, 150, 40), 30), itself = portalMap(frame, frame);
    // Its middle stays, and what is before it is as far behind it on the other side.
    expectVec(mapPortalPoint(itself, frame.position), 500, 150, 40);
    const before = vec(470, 100, -60), behind = mapPortalPoint(itself, before);
    expect(portalDistance(frame, behind)).toBeCloseTo(-portalDistance(frame, before), 5);
    expectVec(mapPortalPoint(itself, behind), 470, 100, -60);
  });

  it("keeps its front and top where a negative scale shows them", () => {
    const flipped = (scale: Vec3) => portalFrame({ position: vec(0, 0, 0), rotation: yaw(0), scale }, 200, 300);
    // In front is -Z, unless Z is turned over; a mirrored X changes neither.
    expect(portalDistance(flipped(vec(-1, 1, 1)), vec(0, 0, -5))).toBeCloseTo(5, 5);
    expect(portalDistance(flipped(vec(1, 1, -1)), vec(0, 0, 5))).toBeCloseTo(5, 5);
    expect(portalLocalPoint(flipped(vec(1, -1, 1)), vec(0, 10, 0)).y).toBeCloseTo(-10, 5);
    expect(portalLocalPoint(flipped(vec(1, -1, -1)), vec(0, 10, 0)).y).toBeCloseTo(-10, 5);
  });

  it("scales the opening, never what goes through", () => {
    const wide = portalFrame({ position: vec(0, 0, 0), rotation: yaw(0), scale: vec(3, -2, 1) }, 200, 300);
    expect(wide).toMatchObject({ halfWidth: 300, halfHeight: 300 });
    const map = portalMap(wide, opening(vec(0, 0, 500)));
    expect(Math.hypot(...Object.values(mapPortalVector(map, vec(1, 2, 2))))).toBeCloseTo(3, 5);
  });

  it("is entered only from the front and inside the opening", () => {
    const frame = opening(vec(0, 150, 0));
    const path = (from: Vec3, to: Vec3) => portalEntry(frame, portalLocalPoint(frame, from), portalLocalPoint(frame, to));
    expect(path(vec(0, 150, -10), vec(0, 150, 30))).toBeCloseTo(0.25, 5);
    expect(path(vec(0, 150, 30), vec(0, 150, -10))).toBeNull();
    expect(path(vec(101, 150, -10), vec(101, 150, 10))).toBeNull();
    expect(path(vec(99, 1, -10), vec(99, 1, 10))).not.toBeNull();
    expect(path(vec(0, 301, -10), vec(0, 301, 10))).toBeNull();
    expect(portalDistance(frame, vec(0, 0, -25))).toBeCloseTo(25, 5);
  });
});

describe("a camera beside a portal", () => {
  // 1 leads to 2, 2 to 3 and 3 back to 2; every front faces -Z, 1000 apart along X.
  const chain: PortalOpening[] = [
    { frame: opening(vec(0, 0, 0)), link: 1 },
    { frame: opening(vec(1000, 0, 0)), link: 2 },
    { frame: opening(vec(2000, 0, 0)), link: 1 },
  ];
  /** An actor just out of 2, its camera 300 behind it: behind 2's plane, looking after the actor (-Z). */
  const actor = vec(1000, 0, -100), camera = vec(1000, 0, 200), looking = vec(0, 0, -1);

  it("sees its actor through the portal the actor came by", () => {
    const path = portalPath(actor, camera, looking, chain, (into) => (into === 1 ? 0 : -1))!;
    expect(path.passages).toEqual([{ into: 1, out: 0 }]);
    // 200 before 1, looking into it: where the camera was before the actor went through.
    expectVec(mapPortalPoint(path.map, camera), 0, 0, -200);
    expectVec(mapPortalVector(path.map, looking), 0, 0, 1);
    expect(path.lengths[0]).toBeCloseTo(100, 5);
    expect(path.lengths[1]).toBeCloseTo(200, 5);
  });

  it("without that, prefers the portal that leads back, then any that leads there", () => {
    expect(portalPath(actor, camera, looking, chain)!.passages).toEqual([{ into: 1, out: 2 }]);
    const oneWay = chain.slice(0, 2).map((entry, index) => ({ ...entry, link: index === 0 ? 1 : -1 }));
    expect(portalPath(actor, camera, looking, oneWay)!.passages).toEqual([{ into: 1, out: 0 }]);
  });

  it("stays behind a portal nothing leads to", () => {
    // Behind 1, which no portal leads to.
    expect(portalPath(vec(0, 0, -100), vec(0, 0, 200), looking, chain)).toBeNull();
  });

  it("goes where the portal leads when it looks ahead of its actor", () => {
    // An eye ahead of an actor about to enter 1.
    const path = portalPath(vec(0, 0, -10), vec(0, 0, 5), vec(0, 0, 1), chain)!;
    expect(path.passages).toEqual([{ into: 0, out: 1 }]);
    expectVec(mapPortalPoint(path.map, vec(0, 0, 5)), 1000, 0, -5);
  });

  it("stays put when no portal is in the way", () => {
    expect(portalPath(vec(0, 0, -300), vec(0, 0, -100), looking, chain)).toBeNull();
    expect(portalPath(vec(1200, 0, -100), vec(1200, 0, 100), looking, chain)).toBeNull();
  });

  it("ends for portals that pass it back and forth", () => {
    // Two that face each other, 100 apart: a camera 1000 back goes through again and again.
    const facing: PortalOpening[] = [{ frame: opening(vec(0, 0, 100)), link: 1 }, { frame: opening(vec(0, 0, 0), 180), link: 0 }];
    expect(portalPath(vec(0, 0, 50), vec(0, 0, 1050), looking, facing)!.passages.length).toBeLessThanOrEqual(4);
  });
});

it("stores a link into a streamed Scene by ids that no copy, paste or deletion of this Scene's actors takes for its own", () => {
  const link = { streamingActorId: "cave", actorId: "door", componentId: "door-surface" }, stored = portalLinkValue(link);
  expect(portalLinkOf(stored)).toEqual(link);
  expect(parsePortalProperties({ linkTo: stored })).toMatchObject({ linkTo: stored, linkBack: true });
  expect(portalLinkOf({ ...stored, streamedActor: "" })).toBeNull();
  const own = { linkTo: portalLinkValue({ actorId: "door", componentId: "door-surface" }) }, into = { linkTo: stored };
  const actors = new Map([["cave", "cave-2"], ["door", "door-2"]]), components = new Map([["door", new Map([["door-surface", "surface-2"]])]]);
  expect(remapScenePropertyReferences(own, actors, components)).toEqual({ linkTo: portalLinkValue({ actorId: "door-2", componentId: "surface-2" }) });
  const moved = { linkTo: portalLinkValue({ ...link, streamingActorId: "cave-2" }) };
  expect(remapScenePropertyReferences(into, actors, components)).toEqual(moved);
  expect(remapSceneStreamingReferences(into, actors, new Map([["door-surface", "surface-2"]]))).toEqual(moved);
  // The Scene Streaming actor stays behind, or is deleted; an actor of this Scene with the same id as the other Portal's is neither.
  expect(remapSceneStreamingReferences(into, new Map([["cave", null]]))).toEqual({ linkTo: null });
  expect(clearScenePropertyReferences(into, new Set(["cave"]))).toEqual({ linkTo: null });
  expect(clearScenePropertyReferences(into, new Set(["door"]))).toBe(into);
});
