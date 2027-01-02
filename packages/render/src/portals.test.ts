import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { Camera } from "@babylonjs/core/Cameras/camera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { parsePortalProperties, portalFrame, portalLocalPoint, type PortalProperties } from "@haptic/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installPlayViewCulling, settlePlayViewCulling } from "./play-view-culling";
import { availableManagedRenderBytes, beginManagedRenderAllocation, limitManagedRenderBytes } from "./managed-render-resources";
import { writeViewOpening } from "./portal-openings";
import { portalEyes, portalSurfaceBinding, portalViewDrawer, SCENE_VIEWER } from "./portal-surface-state";
import {
  authoredPortalSurface, configurePortalSurface, createPortalSurfaceMesh, PORTAL_VIEWS_PER_VIEWER, portalDiagnostics, portalViewsPreparing,
  scenePortalOpenings, setPortalLinks, setPortalSightReporter,
} from "./portals";
import { drawSceneAuxiliaryViews } from "./scene-auxiliary-views";
import { sceneShadowController, type ViewShadows } from "./shadow-controller";
import { reproducesOutlineCoverage } from "./shared-outline-mask";

/** NullEngine has no GPU: the real owner plans and places; each view it would draw is recorded instead. */
type Drawn = { eye: number[]; forward: number[]; meshes: string[]; preparedOnly?: true };
const drawn = vi.hoisted(() => ({ views: [] as Drawn[], ready: true, asked: [] as string[] }));
vi.mock("./scene-render-coordinator", () => ({
  SceneRenderCoordinator: class {
    preparing = false;
    private readonly auxiliary: { camera: Camera; objects: { meshes: AbstractMesh[] } };
    constructor(_scene: Scene, options: { auxiliary: { camera: Camera; objects: { meshes: AbstractMesh[] } } }) { this.auxiliary = options.auxiliary; }
    render() {
      const { camera, objects } = this.auxiliary, m = camera.getViewMatrix().m, p = camera.globalPosition;
      if (drawn.ready) drawn.views.push({ eye: [p.x, p.y, p.z], forward: [m[2]!, m[6]!, m[10]!], meshes: objects.meshes.map((mesh) => mesh.name) });
      return { rendered: drawn.ready };
    }
    isReady() { drawn.asked.push("ready"); this.preparing = !drawn.ready; return drawn.ready; }
    dispose() {}
    whenReleased() { return Promise.resolve(); }
  },
}));

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); drawn.views.length = drawn.asked.length = 0; drawn.ready = true; });

function host(eye: [number, number, number] = [0, 0, -500]) {
  const engine = new NullEngine({ renderWidth: 800, renderHeight: 600, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1 });
  engines.push(engine);
  // NullEngine does not record the allocator's format metadata the ledger reconciles.
  const allocate = engine.createRenderTargetTexture.bind(engine);
  vi.spyOn(engine, "createRenderTargetTexture").mockImplementation((size, options) => {
    const target = allocate(size, options);
    target.texture!.format = Constants.TEXTUREFORMAT_RGBA;
    return target;
  });
  const scene = new Scene(engine);
  const camera = new FreeCamera("eye", Vector3.FromArray(eye), scene);
  camera.minZ = 10;
  camera.maxZ = 10_000;
  const portal = (key: string, link: string | null, position: [number, number, number], properties: Partial<PortalProperties> = {}): Mesh => {
    const mesh = createPortalSurfaceMesh(scene, key, { key, link, properties: { ...parsePortalProperties({ width: 200, height: 300 }), ...properties } });
    mesh.position.fromArray(position);
    return mesh;
  };
  const box = (name: string, position: [number, number, number]) => {
    const mesh = MeshBuilder.CreateBox(name, { size: 40 }, scene);
    mesh.position.fromArray(position);
    return mesh;
  };
  /** One frame of the scene's own view: what it drew, and the counters it left. */
  const frame = (occluded: ReadonlySet<AbstractMesh> = new Set()) => {
    drawn.views.length = 0;
    camera.getViewMatrix(true);
    for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    drawSceneAuxiliaryViews(scene, "portals", { camera, width: 800, height: 600, occluded });
    scene.onAfterRenderObservable.notifyObservers(scene);
    return { views: [...drawn.views], stats: portalDiagnostics(scene)! };
  };
  return { engine, scene, camera, portal, box, frame };
}

describe("what a portal shows", () => {
  it("draws the other place from the eye carried through, with only what the opening can show in front of it", () => {
    const { portal, box, frame } = host([50, 20, -500]);
    portal("a", "b", [0, 0, 0]);
    portal("b", null, [5000, 0, 0]);
    box("seen", [5000, 0, -300]);
    box("behindExit", [5000, 0, 300]);
    box("beside", [6500, 0, -300]);
    box("home", [0, 0, -100]);
    const { views, stats } = frame();
    expect(views).toHaveLength(1);
    // Half a turn: as far behind b as it stands before a, on the other side of its middle.
    views[0]!.eye.forEach((value, axis) => expect(value).toBeCloseTo([4950, 20, 500][axis]!, 3));
    views[0]!.forward.forEach((value, axis) => expect(value).toBeCloseTo([0, 0, -1][axis]!, 5));
    expect(views[0]!.meshes).toEqual(["seen"]);
    expect(stats).toMatchObject({ portals: 2, views: 1, nested: 0, held: 0 });
  });

  it("follows each portal's own link through one another, as deep as Max Recursion says", () => {
    const scenery = (maxRecursion: number) => {
      const { portal, frame } = host();
      // a shows b's place, where c stands in view; c shows d's, where a second a-like portal e does.
      portal("a", "b", [0, 0, 0], { maxRecursion });
      portal("b", null, [5000, 0, 0]);
      portal("c", "d", [5000, 0, -600]).rotationQuaternion = Quaternion.RotationAxis(Vector3.UpReadOnly, Math.PI);
      portal("d", null, [10_000, 0, 0]);
      portal("e", "b", [10_000, 0, -900]).rotationQuaternion = Quaternion.RotationAxis(Vector3.UpReadOnly, Math.PI);
      return frame().stats;
    };
    // The places repeat for ever, so one more is always wanted.
    expect(scenery(2)).toMatchObject({ views: 3, nested: 2, held: 1 });
    expect(scenery(1)).toMatchObject({ views: 2, nested: 1, held: 1 });
    expect(scenery(0)).toMatchObject({ views: 1, nested: 0, held: 1 });
  });

  it("draws at most its share of views a frame, the largest first", () => {
    const { portal, frame, scene } = host([0, 0, -2500]);
    portal("exit", null, [90_000, 0, 0]);
    for (let index = 0; index < PORTAL_VIEWS_PER_VIEWER + 3; index++) portal(`p${index}`, "exit", [(index - 5) * 210, 0, index * 5], { width: 40 + index * 10 });
    const { stats } = frame();
    expect(stats).toMatchObject({ views: PORTAL_VIEWS_PER_VIEWER, held: 3 });
    const shown = scene.meshes.filter((mesh) => portalSurfaceBinding(mesh)?.last && !mesh.name.endsWith(":cap")).map((mesh) => mesh.name);
    expect(shown).not.toContain("p0");
    expect(shown).toContain("p10");
  });

  it("turns back through a portal that leads to itself, and never sees it in its own view", () => {
    const { portal, frame } = host();
    portal("a", "a", [0, 0, 0]);
    const { views, stats } = frame();
    views[0]!.eye.forEach((value, axis) => expect(value).toBeCloseTo([0, 0, 500][axis]!, 3));
    expect(stats).toMatchObject({ views: 1, held: 0 });
  });
});

describe("what a portal does not draw", () => {
  it("draws nothing for one that no eye sees, and says why", () => {
    const { portal, frame, scene, camera } = host();
    const a = portal("a", "b", [0, 0, 0]);
    portal("b", null, [50_000, 0, 0]);
    const why = (change: () => void, undo: () => void, occluded?: ReadonlySet<AbstractMesh>) => {
      change();
      const { views, stats } = frame(occluded);
      undo();
      expect(views).toEqual([]);
      return Object.entries(stats.culled).filter(([, count]) => count).map(([reason]) => reason);
    };
    expect(frame().stats.views).toBe(1);
    expect(why(() => { a.rotation.y = Math.PI; }, () => { a.rotation.y = 0; })).toContain("behind");
    expect(why(() => { camera.rotation.y = Math.PI; }, () => { camera.rotation.y = 0; })).toContain("outside");
    expect(why(() => configurePortalSurface(a, { properties: parsePortalProperties({ maxViewDistance: 400 }) }), () => configurePortalSurface(a, { properties: parsePortalProperties({}) }))).toContain("distant");
    expect(why(() => { a.scaling.setAll(0.005); }, () => { a.scaling.setAll(1); })).toContain("small");
    expect(why(() => {}, () => {}, new Set([a]))).toContain("occluded");
    expect(why(() => configurePortalSurface(a, { link: "gone" }), () => configurePortalSurface(a, { link: "b" }))).toContain("closed");
    expect(why(() => a.setEnabled(false), () => a.setEnabled(true)), "only b, which leads nowhere").toEqual(["closed"]);
    expect(frame().stats.views).toBe(1);
    // Play says where they lead, whatever their surfaces were made with.
    setPortalLinks(scene, new Map([["a", null], ["b", null]]));
    expect(frame().stats).toMatchObject({ views: 0 });
    setPortalLinks(scene, new Map([["a", "b"], ["b", null]]));
    expect(frame().stats).toMatchObject({ views: 1 });
  });

  it("keeps the last picture while a view is not ready, and prepares it before one is in sight", () => {
    const { portal, frame, scene, camera } = host();
    camera.rotation.y = Math.PI;
    portal("a", "b", [0, 0, 0]);
    portal("b", null, [5000, 0, 0]);
    drawn.ready = false;
    frame();
    expect(portalViewsPreparing(scene)).toBe(true);
    drawn.ready = true;
    frame();
    expect(portalViewsPreparing(scene)).toBe(false);
    camera.rotation.y = 0;
    drawn.ready = false;
    expect(frame().stats).toMatchObject({ views: 0, held: 1 });
  });

  it("prepares with sun maps of its own, as it will draw, and not again once it has drawn", () => {
    const { portal, frame, scene, camera } = host();
    const attach = vi.spyOn(sceneShadowController(scene), "attachView").mockImplementation(() => { drawn.asked.push("maps"); return {} as ViewShadows; });
    camera.rotation.y = Math.PI;
    portal("a", "b", [0, 0, 0]);
    portal("b", null, [5000, 0, 0]);
    drawn.ready = false;
    frame();
    expect(drawn.asked).toEqual(["maps", "ready"]);
    expect(attach.mock.calls[0]![0]).not.toBe(camera);
    // It draws, and goes out of sight again: nothing is left to prepare.
    drawn.ready = true;
    camera.rotation.y = 0;
    expect(frame().stats.views).toBe(1);
    camera.rotation.y = Math.PI;
    frame();
    expect(drawn.asked).toEqual(["maps", "ready"]);
  });

  it("prepares for a portal that leads nowhere yet, so linking it in sight shows at once", () => {
    const { portal, frame, scene } = host();
    portal("a", null, [0, 0, 0]);
    drawn.ready = false;
    frame();
    expect(portalViewsPreparing(scene)).toBe(true);
  });

  it.each([
    ["is unlinked", ({ scene }) => setPortalLinks(scene, new Map([["a", null], ["b", null]]))],
    ["loses its exit to Disable Portal", ({ b }) => {
      configurePortalSurface(b, { properties: parsePortalProperties({ enabled: false }) });
      b.setEnabled(false);
    }],
    ["loses its exit with its actor", ({ b }) => b.dispose()],
  ] as [string, (view: { scene: Scene; b: Mesh }) => void][])("is black at once when it %s, and gives its picture back", (_how, close) => {
    const { portal, frame, scene } = host();
    const binding = portalSurfaceBinding(portal("a", "b", [0, 0, 0]))!, b = portal("b", null, [5000, 0, 0]);
    setPortalLinks(scene, new Map([["a", "b"], ["b", null]]));
    frame();
    expect(binding.last).not.toBeNull();
    close({ scene, b });
    frame();
    // What the surface draws without a picture of its own; none is the black texel.
    expect([binding.last, binding.pictures.size]).toEqual([null, 0]);
    for (let render = 0; render < 130; render++) frame();
    expect(frame().stats.pictures).toBe(0);
  });

  it("frees its pictures once no surface shows them", () => {
    const { portal, frame } = host();
    const a = portal("a", "b", [0, 0, 0]);
    portal("b", null, [5000, 0, 0]);
    expect(frame().stats.pictures).toBeGreaterThan(0);
    a.dispose();
    for (let render = 0; render < 130; render++) frame();
    expect(frame().stats.pictures).toBe(0);
  });
});

describe("a capture that sees a portal", () => {
  it("draws a view of its own, from its own eye", () => {
    const { portal, scene, frame } = host();
    const a = portal("a", "b", [0, 0, 0]);
    portal("b", null, [5000, 0, 0]);
    frame();
    const monitor = {}, eye = new FreeCamera("monitor", new Vector3(80, 0, -300), scene);
    eye.getViewMatrix(true);
    drawn.views.length = 0;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    portalViewDrawer(scene)!(monitor, eye, 256, 256);
    expect(drawn.views.map((view) => Math.round(view.eye[0]!))).toEqual([4920]);
    expect([...portalSurfaceBinding(a)!.pictures.keys()]).toEqual([monitor]);
    expect(portalSurfaceBinding(a)!.pictures.has(SCENE_VIEWER)).toBe(false);
  });
});

describe("where an opening is", () => {
  it("follows position, turn, scale and parents as the game worker has it, mirrored scales too", () => {
    const { portal, scene } = host();
    const parent = new TransformNode("parent", scene);
    parent.position.set(300, 40, -20);
    parent.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.7, -0.2, 0.1);
    const mesh = portal("a", null, [10, 20, 30]);
    mesh.parent = parent;
    mesh.rotationQuaternion = Quaternion.RotationYawPitchRoll(-0.4, 0.3, 0.9);
    for (const scale of [[1, 1, 1], [2, 0.5, 1], [-1, 1, 1], [1, -1.5, 1], [1, 1, -1], [-1, -1, -1]] as const) {
      mesh.scaling.fromArray(scale);
      const { frame } = scenePortalOpenings(scene)!.openings[0]!;
      const turn = parent.rotationQuaternion.multiply(mesh.rotationQuaternion), at = mesh.getAbsolutePosition();
      const expected = portalFrame({ position: { x: at.x, y: at.y, z: at.z }, rotation: { x: turn.x, y: turn.y, z: turn.z, w: turn.w }, scale: { x: scale[0], y: scale[1], z: scale[2] } }, 200, 300);
      expect([frame.halfWidth, frame.halfHeight]).toEqual([expect.closeTo(expected.halfWidth, 3), expect.closeTo(expected.halfHeight, 3)]);
      const probe = { x: 41, y: -13, z: 77 }, a = portalLocalPoint(frame, probe), b = portalLocalPoint(expected, probe);
      for (const axis of ["x", "y", "z"] as const) expect(a[axis], `${scale.join()} ${axis}`).toBeCloseTo(b[axis], 2);
    }
  });

  it("answers where an eye looks from through each portal it faces, so far lights rank by it", () => {
    const { portal, scene } = host();
    portal("a", "b", [0, 0, 0]);
    portal("b", null, [5000, 0, 0]);
    portal("c", "d", [300, 0, 100]);
    portal("d", null, [0, 0, 9000]);
    portal("turned", "b", [0, 0, 200]).rotation.y = Math.PI;
    const eyes = portalEyes(scene, new Vector3(20, 0, -500));
    expect(eyes.map(({ x, z }) => [Math.round(x), Math.round(z)])).toEqual([[4980, 500], [280, 9600]]);
  });
});

describe("a portal's surface", () => {
  it("names itself and its link by the scene's ids", () => {
    const properties = { linkTo: { $sceneValue: "reference", actorId: "garden", componentId: "opening" }, width: 120 };
    expect(authoredPortalSurface("hall", { id: "door", properties })).toMatchObject({ key: "hall/door", link: "garden/opening", properties: { width: 120 } });
    expect(authoredPortalSurface("hall", { id: "door", properties: {} }).link).toBeNull();
  });

  it("keeps its whole opening under a Material that is no Portal Material, and says so once", () => {
    const { portal, scene } = host();
    const mesh = portal("a", null, [0, 0, 0]), own = mesh.material;
    // Selected, it is outlined whole, which is what the built-in surface covers.
    expect(reproducesOutlineCoverage(own!)).toBe(true);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const brick = new StandardMaterial("Brick", scene);
    mesh.material = brick;
    expect(mesh.material).toBe(own);
    mesh.material = brick;
    mesh.material = null;
    expect(mesh.material).toBe(own);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("Brick is not a Portal Material");
    const rift = new StandardMaterial("Rift", scene);
    rift.metadata = { materialDomain: "portal" };
    mesh.material = rift;
    expect(mesh.material).toBe(rift);
    warn.mockRestore();
  });

  it("covers the part of its opening that the eye's near plane cuts, on that plane, and only then", () => {
    const { portal, frame, scene, camera, engine } = host([0, 0, -500]);
    portal("a", "b", [0, 0, 0]);
    portal("b", null, [5000, 0, 0]);
    const cap = () => scene.getMeshByName("a:cap");
    const corners = () => {
      const positions = cap()!.getVerticesData("position")!, view = camera.getViewMatrix();
      return Array.from({ length: positions.length / 3 }, (_, index) => Vector3.TransformNormal(Vector3.FromArray(positions, index * 3), view));
    };
    const depths = () => corners().map(({ z }) => z);
    frame();
    expect(cap()).toBeNull();
    // Near, but every part of the opening is past the near plane (10): folded away.
    camera.position.z = -200;
    frame();
    expect(depths().every((depth) => depth === 0)).toBe(true);
    // Its middle is 4 away. Play's cull, which trusts bounds, takes it whatever they are.
    camera.position.z = -4;
    const release = installPlayViewCulling(scene);
    settlePlayViewCulling(scene);
    frame();
    expect(cap()!.alwaysSelectAsActiveMesh).toBe(true);
    release();
    // Ahead of the wall the opening hangs on, which may be nearer than the cap; and nothing after it is.
    const drawn = cap() as Mesh;
    drawn.onBeforeDrawObservable.notifyObservers(drawn);
    expect(engine.getZOffsetUnits()).toBeLessThan(-1e6);
    drawn.onAfterRenderObservable.notifyObservers(drawn);
    expect(engine.getZOffsetUnits()).toBeCloseTo(0);
    expect(depths().every((depth) => Math.abs(depth - 10.1) < 1e-3)).toBe(true);
    // Looking along the opening, part of which is beside the eye: still about the size of the near plane, or its corners
    // are so far out that rounding puts them before that plane, where nothing is drawn.
    for (const [pitch, yaw] of [[1, 0], [0, 1.2], [-0.7, -0.9]] as const) {
      camera.rotation.set(pitch, yaw, 0);
      frame();
      expect(depths().every((depth) => Math.abs(depth - 10.1) < 1e-3), `${pitch} ${yaw}`).toBe(true);
      const halfHeight = Math.tan(camera.fov / 2) * 10.1;
      for (const { x, y } of corners()) {
        expect(Math.abs(y)).toBeLessThan(halfHeight * 1.06);
        expect(Math.abs(x)).toBeLessThan(halfHeight * 1.06 * 800 / 600);
      }
    }
    camera.rotation.setAll(0);
    // Its front toward the eye, as the surface's, whatever turns the opening's own axes.
    const facing = ([a, b, c]: Vector3[]) => Math.sign(Vector3.Dot(Vector3.Cross(b!.subtract(a!), c!.subtract(a!)), a!));
    const surface = scene.getMeshByName("a") as Mesh, positions = surface.getVerticesData("position")!, indices = surface.getIndices()!;
    const front = facing([0, 1, 2].map((at) => Vector3.FromArray(positions, indices[at]! * 3).add(new Vector3(0, 0, 4))));
    for (const [x, y] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
      surface.scaling.set(x, y, 1);
      frame();
      expect(facing(corners()), `${x} ${y}`).toBe(front);
    }
    surface.scaling.setAll(1);
    camera.position.z = -900;
    frame();
    expect(cap()!.isEnabled()).toBe(false);
  });
});

describe("openings occlusion leaves out", () => {
  it("gives the place across an opening and one over the distance, linear in the view ray", () => {
    const rows = new Float32Array(12);
    // 300 ahead and 50 to the right, 100 half wide and 75 half high, turned about its upright.
    const across = [80, 0, 60] as const, up = [0, 75, 0] as const, center = [50, 10, 300] as const;
    expect(writeViewOpening(across, up, center, rows, 0)).toBe(true);
    const at = (u: number, v: number) => center.map((value, axis) => value + across[axis]! * u + up[axis]! * v);
    for (const [u, v] of [[0, 0], [1, -1], [-0.3, 0.8]] as const) {
      const [x, y, z] = at(u, v) as [number, number, number], ray = [x / z, y / z, 1];
      const row = (index: number) => rows[index * 4]! * ray[0]! + rows[index * 4 + 1]! * ray[1]! + rows[index * 4 + 2]! * ray[2]!;
      expect(1 / row(2)).toBeCloseTo(z, 2);
      expect(row(0) / row(2)).toBeCloseTo(u, 4);
      expect(row(1) / row(2)).toBeCloseTo(v, 4);
    }
    // Seen edge-on it covers nothing.
    expect(writeViewOpening([0, 0, 50], [0, 75, 0], [0, 0, 300], rows, 0)).toBe(false);
  });
});

describe("a portal into a Scene that streams in", () => {
  const sight = (scene: Scene) => {
    const reports: [string, number][][] = [], ignored = new Set<Camera>();
    setPortalSightReporter(scene, { counts: (camera) => !ignored.has(camera), report: (portals) => { reports.push(portals); } });
    return { reports, ignored };
  };
  const links = new Map([["a", "b"], ["b", null]]);

  it("is black until its Scene was there once, and keeps its last image while that is away", () => {
    const { portal, frame, scene } = host();
    const binding = portalSurfaceBinding(portal("a", "b", [0, 0, 0]))!;
    portal("b", null, [5000, 0, 0]);
    setPortalLinks(scene, links, new Map([["a", false]]));
    expect(frame().stats).toMatchObject({ views: 0, culled: { closed: 2 } });
    expect(binding.last).toBeNull();
    expect(scenePortalOpenings(scene)!.openings[0]!.link).toBe(-1);
    setPortalLinks(scene, links, new Map([["a", true]]));
    expect(frame().stats.views).toBe(1);
    const last = binding.last;
    expect(last).not.toBeNull();
    setPortalLinks(scene, links, new Map([["a", false]]));
    for (let render = 0; render < 130; render++) expect(frame().stats.views).toBe(0);
    expect(binding.last).not.toBeNull();
    // The same view from the same eye, and smaller.
    expect(binding.last!.viewProjection.equals(last!.viewProjection)).toBe(true);
    expect(binding.last!.texture.getSize()).toEqual({ width: 200, height: 150 });
  });

  it("keeps small images for many closed doors, and frees each once its Scene is back or the door is gone", () => {
    const { portal, frame, scene, camera } = host(), doors = Array.from({ length: 20 }, (_, index) => `door${index}`);
    portal("exit", null, [90_000, 0, 0]);
    const meshes = doors.map((key, index) => portal(key, "exit", [index * 3000, 0, 0]));
    const all = new Map<string, string | null>([...doors.map((key): [string, string] => [key, "exit"]), ["exit", null]]);
    const there = new Map(doors.map((key) => [key, true]));
    setPortalLinks(scene, all, there);
    // Past each door in turn, whose room goes once it is behind.
    doors.forEach((key, index) => {
      camera.position.x = index * 3000;
      frame();
      setPortalLinks(scene, all, there.set(key, false));
      frame();
    });
    camera.rotation.y = Math.PI;
    for (let render = 0; render < 130; render++) frame();
    expect(frame().stats).toMatchObject({ waiting: 20, pictures: 20 });
    expect(frame().stats.pictureBytes).toBeLessThan(800 * 600 * 4 * 1.5);
    meshes[0]!.dispose();
    setPortalLinks(scene, all, there.set("door1", true));
    frame();
    expect(frame().stats.waiting).toBe(18);
    for (let render = 0; render < 130; render++) frame();
    expect(frame().stats.pictures).toBe(18);
  });

  describe("and many more doors than the budget for rendering has room for", () => {
    /** Passes `count` doors in turn, each of whose rooms goes once it is behind, with room for 32 MB. */
    const passed = (count: number) => {
      const view = host(), doors = Array.from({ length: count }, (_, index) => `door${index}`);
      limitManagedRenderBytes(view.engine, 32 * 1000 * 1000);
      view.portal("exit", null, [900_000, 0, 0]);
      const meshes = doors.map((key, index) => view.portal(key, "exit", [index * 3000, 0, 0]));
      const all = new Map<string, string | null>([...doors.map((key): [string, string] => [key, "exit"]), ["exit", null]]), there = new Map(doors.map((key) => [key, true]));
      setPortalLinks(view.scene, all, there);
      doors.forEach((key, index) => {
        view.camera.position.x = index * 3000;
        view.frame();
        setPortalLinks(view.scene, all, there.set(key, false));
        view.frame();
      });
      return { ...view, all, there, kept: () => meshes.map((mesh) => portalSurfaceBinding(mesh)!.last !== null) };
    };

    it("keeps the last images seen latest in a sixteenth of it, and turns the other doors black", () => {
      const { frame, kept } = passed(40);
      // 2 MB hold 16 images of 200 by 150.
      expect(frame().stats.waiting).toBe(16);
      expect(kept()).toEqual(Array.from({ length: 40 }, (_, index) => index >= 24));
    });

    it("gives them up for a view that finds no memory", () => {
      const { engine, frame, camera, scene, portal, all, there } = passed(16);
      camera.rotation.y = Math.PI;
      for (let render = 0; render < 130; render++) frame();
      expect(frame().stats).toMatchObject({ waiting: 16, pictures: 16 });
      // Everything else of the game takes what is left.
      beginManagedRenderAllocation(engine, availableManagedRenderBytes(engine));
      portal("open", "exit", [0, 0, -1000], {}).rotation.y = Math.PI;
      camera.position.x = 0;
      setPortalLinks(scene, new Map([...all, ["open", "exit"]]), there);
      // One full picture is as large as the 16 small ones.
      expect(frame().stats).toMatchObject({ views: 1, waiting: 0 });
    });
  });

  it("shows its small image until a view of the Scene that is back has drawn", () => {
    const { portal, frame, scene } = host();
    const binding = portalSurfaceBinding(portal("a", "b", [0, 0, 0]))!;
    portal("b", null, [5000, 0, 0]);
    const there = (ready: boolean) => setPortalLinks(scene, links, new Map([["a", ready]]));
    there(true); frame();
    there(false); frame();
    const small = binding.last;
    there(true);
    drawn.ready = false;
    frame();
    expect(binding.last).toBe(small);
    drawn.ready = true;
    expect(frame().stats.waiting).toBe(0);
    expect(binding.last!.texture.getSize()).toEqual({ width: 800, height: 600 });
  });

  it("asks for its Scene from a ten-thousandth of the picture on, and keeps it down to half of that", () => {
    const { portal, frame, scene } = host([0, 0, -500]), { reports } = sight(scene), shown = () => reports.at(-1)?.map(([key]) => key) ?? [];
    const a = portal("a", "b", [0, 0, 0]);
    portal("b", null, [5000, 0, 0]);
    const at = (share: number, ready: boolean) => {
      // What it covers grows with the square of its scale.
      a.scaling.setAll(1);
      a.scaling.setAll(Math.sqrt(share / full));
      setPortalLinks(scene, links, new Map([["a", ready]]));
      const { stats } = frame();
      return [shown(), stats.views];
    };
    setPortalLinks(scene, links, new Map([["a", false]]));
    frame();
    const f = 1 / Math.tan(scene.activeCamera!.fov / 2), full = (200 / 500 * f / 2) * (300 / 500 * f / 2) * (600 / 800);
    expect(at(0.8e-4, false)).toEqual([[], 0]);
    expect(at(1.3e-4, false)).toEqual([["a"], 0]);
    expect(at(0.7e-4, true)).toEqual([["a"], 1]);
    // It still shows its view: only its Scene is no longer asked for.
    expect(at(0.4e-4, true)).toEqual([[], 1]);
  });

  it("is reported as it comes into view and leaves it, by Max View Distance too, whether its Scene is there or not", () => {
    const { portal, frame, scene, camera } = host();
    const a = portal("a", "b", [0, 0, 0]), { reports } = sight(scene);
    portal("b", null, [5000, 0, 0]);
    setPortalLinks(scene, links, new Map([["a", false]]));
    frame(); frame();
    expect(reports).toEqual([[["a", expect.any(Number)]]]);
    expect(Number.isInteger(Math.log2(reports[0]![0]![1]))).toBe(true);
    // Its Scene arrives: the same is in view, said once more as the links may be a new Scene's.
    setPortalLinks(scene, links, new Map([["a", true]]));
    frame(); frame();
    expect(reports).toHaveLength(2);
    camera.rotation.y = Math.PI;
    frame();
    expect(reports.at(-1)).toEqual([]);
    camera.rotation.y = 0;
    configurePortalSurface(a, { properties: parsePortalProperties({ maxViewDistance: 400 }) });
    frame();
    expect(reports).toHaveLength(3);
    camera.position.z = -390;
    frame();
    expect(reports).toHaveLength(4);
    frame(new Set([a]));
    expect(reports.at(-1)).toEqual([]);
  });

  it("is reported through other portals as deep as their Max Recursion says, and takes its place among the views", () => {
    const seen = (maxRecursion: number) => {
      const { portal, frame, scene } = host(), { reports } = sight(scene);
      portal("a", "b", [0, 0, 0], { maxRecursion });
      portal("b", null, [5000, 0, 0]);
      portal("c", "d", [5000, 0, -600]).rotationQuaternion = Quaternion.RotationAxis(Vector3.UpReadOnly, Math.PI);
      portal("d", null, [10_000, 0, 0]);
      setPortalLinks(scene, new Map([["a", "b"], ["b", null], ["c", "d"], ["d", null]]), new Map([["c", false]]));
      const { stats } = frame();
      return [stats.views, reports.at(-1)?.map(([key]) => key) ?? []];
    };
    expect(seen(1)).toEqual([1, ["c"]]);
    expect(seen(0)).toEqual([1, []]);

    const { portal, frame, scene } = host([0, 0, -2500]), { reports } = sight(scene), keys: string[] = [];
    portal("exit", null, [90_000, 0, 0]);
    for (let index = 0; index < PORTAL_VIEWS_PER_VIEWER + 3; index++) {
      keys.push(`p${index}`);
      portal(`p${index}`, "exit", [(index - 5) * 210, 0, index * 5], { width: 40 + index * 10 });
    }
    setPortalLinks(scene, new Map(keys.map((key) => [key, "exit"])), new Map(keys.map((key) => [key, key === "p0"])));
    expect(frame().stats).toMatchObject({ views: 0, held: 3 });
    expect(reports.at(-1)!.map(([key]) => key)).toEqual(keys.slice(3).sort());
  });

  it("is brought by the game's own view alone: a capture and a free camera change no report", () => {
    const { portal, frame, scene, camera } = host(), { reports, ignored } = sight(scene);
    portal("a", "b", [0, 0, 0]);
    portal("b", null, [5000, 0, 0]);
    setPortalLinks(scene, links, new Map([["a", false]]));
    camera.rotation.y = Math.PI;
    frame();
    expect(reports).toEqual([[]]);
    const eye = new FreeCamera("monitor", new Vector3(80, 0, -300), scene);
    eye.getViewMatrix(true);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    portalViewDrawer(scene)!({}, eye, 256, 256);
    scene.onAfterRenderObservable.notifyObservers(scene);
    camera.rotation.y = 0;
    ignored.add(camera);
    frame();
    expect(reports).toEqual([[]]);
    ignored.clear();
    frame();
    expect(reports).toHaveLength(2);
  });

  it("reports nothing in a game without such Scenes", () => {
    const { portal, frame, scene } = host(), { reports } = sight(scene);
    portal("a", "b", [0, 0, 0]);
    portal("b", null, [5000, 0, 0]);
    setPortalLinks(scene, links);
    frame();
    expect(reports).toEqual([]);
  });
});
