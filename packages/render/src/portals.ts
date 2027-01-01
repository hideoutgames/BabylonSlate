/**
 * Portal components: an opening (Width × Height in its local X-Y plane, front toward local -Z, as a Plane mesh faces)
 * that shows what lies in front of the portal it links to, as if one stood in the other.
 *
 * Each surface is an ordinary scene mesh drawing the built-in portal material, or the component's Portal Material,
 * whose Mask cuts the opening. One owner per scene plans, right before a viewer draws, which portals that viewer sees,
 * and draws what lies through them into pictures the surfaces then show texel for pixel. A viewer is the scene's own
 * view or a Render Target Capture's.
 *
 * Seamless: the far place is drawn from the viewer's eye carried through the portal, by a full Forward view (lights,
 * sun shadows of its own, transparents, particles, spatial effects) at the viewer's size, samples and colour, which
 * leaves the stages that run once over the whole picture to the viewer (`seamless-view.ts`). Its near plane is the far
 * portal's plane, so nothing behind that one shows. A viewer closer to an opening than its near plane would cut a hole
 * into it: a flat cap on the near plane covers what is cut (`updateCap`).
 *
 * Nothing is drawn that is not seen (`plan`): a portal must face the viewer, lie in its frustum, within its Max View
 * Distance, cover a few pixels of what is left of the picture, and not stand wholly behind occluders. A view then
 * culls and shades only what the opening shows. Portals seen through a portal are drawn inside it, deepest first, as
 * deep as Max Recursion says and within `PORTAL_VIEWS_PER_VIEWER`, the largest first; past that a surface shows its
 * last picture from where the viewer stands.
 *
 * A portal into a streamed Scene that is not there waits: it keeps its last picture, made small (each closed door of a
 * level has one, the ones seen latest within `WAITING_BUDGET_SHARE`), or is black without one. Nothing is drawn for it, but one that covers enough of the picture takes its
 * place among the views, and Play hears that it is in view (`setPortalSightReporter`), as it does of every portal into
 * such a Scene.
 *
 * One prepared graph per viewer size draws every view (their programs are the same, so a portal that comes into sight
 * compiles nothing), and pictures come from a pool that keeps only what a surface still shows.
 */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { ThinTexture } from "@babylonjs/core/Materials/Textures/thinTexture";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { NodeMaterialBlock } from "@babylonjs/core/Materials/Node/nodeMaterialBlock";
import type { Material } from "@babylonjs/core/Materials/material";
import { ShaderLanguage } from "@babylonjs/core/Materials/shaderLanguage";
import { Frustum } from "@babylonjs/core/Maths/math.frustum";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import type { Scene } from "@babylonjs/core/scene";
import {
  mapPortalPoint, mapPortalVector, parsePortalProperties, portalLinkOf, portalMap,
  type PortalFrame, type PortalMap, type PortalOpening, type PortalProperties, type SerializedComponent,
} from "@haptic/core";
import { onContextRestored } from "./context-restore";
import { enterDrawPass, leaveDrawPass } from "./draw-passes";
import { connectGeometrySurfaceOutput, GeometrySurfaceOutputBlock } from "./geometry-surface-output-block";
import { beginManagedRenderAllocation, managedRenderReservations, releaseManagedRenderLeaseAfterDisposal, type ManagedRenderLease } from "./managed-render-resources";
import type { MaterialPlumbing } from "./material-block-registry";
import { isMaterialFallback } from "./material-fallback";
import { setPixelArtTextureFilter } from "./nearest-textures";
import { drawWhateverTheView } from "./play-view-culling";
import { notePassListed } from "./pass-list-signal";
import type { TargetArea } from "./draw-area";
import { drawsInsidePlanes, obliqueNearPlane, type ObliqueScratch } from "./planar-mirror";
import {
  bindPortalSurface, createPortalSurfaceBinding, markBuiltInPortalMaterial, portalFallbackTexture, registerPortalEyes, registerPortalViewDrawer, SCENE_VIEWER, withPortalViewer,
  type PortalPicture, type PortalSurfaceBinding,
} from "./portal-surface-state";
import { registerViewOpenings } from "./portal-openings";
import { createPortalOpening, PortalViewBlock } from "./portal-view-block";
import { shrinkPicture, WAITING_BUDGET_SHARE, WAITING_PICTURE_SCALE } from "./portal-waiting-picture";
import { drawOutsideSceneView } from "./render-target-capture";
import { isRenderTargetCaptureCandidate } from "./render-target-capture-state";
import { managedRenderTargetResources, renderTargetAllocationBytes } from "./render-target-resource-cost";
import { registerSceneAuxiliaryViews } from "./scene-auxiliary-views";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { admitSceneMeshWith, admittedSceneMeshes, admittedSceneParticles } from "./scene-stream-admission";
import { findSceneShadowController, type ViewShadows } from "./shadow-controller";
import { createSurfacePlumbing } from "./surface-material-plumbing";

/** Views one viewer's frame draws at most, whatever it sees: each is about one more render of what the opening shows. */
export const PORTAL_VIEWS_PER_VIEWER = 8;
/** An opening smaller than this in the picture (pixels) keeps its last picture. */
const MIN_AREA = 16;
/** The share of the picture an opening covers for the view to ask for the streamed Scene behind it; half of it keeps that. */
const SIGHT_SHARE = 1e-4;
/** Texels of margin around an opening's area: a filtered or offset sample at its edge reads the next one out. */
const AREA_MARGIN = 2;
/** Clip-space w below which a corner counts as behind the eye. */
const MIN_W = 1e-4;
/** Renders a picture or a viewer's graph outlives its last use. */
const IDLE_RENDERS = 120;
/** The nearest a far portal's plane may be to the eye as a near plane (0.25 cm): closer, depth loses its precision. */
const MIN_NEAR = 0.25;
/** How far past the near plane the cap reaches, as a share of it: where it and the surface overlap, both show the same. */
const CAP_OVERLAP = 1.1;
/** A cap mesh joins the scene's draws once the viewer is this many near planes from the opening, well before it covers. */
const CAP_WAKE = 40;

/** How a portal names itself and the one it leads to: unique among the scene's live portals. */
export type PortalSurfaceOptions = { key: string; link: string | null; properties: PortalProperties };

/** Counters for proofs, tests and `stat draws`; null when the scene has no Portal. */
export interface PortalDiagnostics {
  /** Portals in the scene. */
  readonly portals: number;
  /** Views the last frame drew, for every viewer, and of those the ones seen through another portal. */
  readonly views: number;
  readonly nested: number;
  /** Portals the last frame's viewers passed over, by reason. */
  readonly culled: Readonly<Record<PortalCull, number>>;
  /** Portals seen and not drawn: past Max Recursion or `PORTAL_VIEWS_PER_VIEWER`, or their graph was not ready. */
  readonly held: number;
  /** Views drawn so far. */
  readonly draws: number;
  /** Meshes the last frame's views listed. */
  readonly meshes: number;
  /** Pictures holding GPU storage, and how much. */
  readonly pictures: number;
  readonly pictureBytes: number;
  /** Portals that hold the small last picture of a Scene that went. */
  readonly waiting: number;
}
/** Hears which portals into streamed Scenes the scene's own view sees, when that changes. */
export interface PortalSightReporter {
  /** Whether what this camera sees counts: a free camera's view does not, and leaves the last report as it is. */
  counts(camera: Camera): boolean;
  /** Each with the power of two nearest its share of the picture, so moving about seldom changes it. */
  report(portals: [key: string, size: number][]): void;
}
export const PORTAL_CULLS = ["closed", "behind", "outside", "distant", "small", "occluded"] as const;
export type PortalCull = (typeof PORTAL_CULLS)[number];

type Surface = {
  readonly mesh: Mesh;
  key: string;
  link: string | null;
  properties: PortalProperties;
  readonly binding: PortalSurfaceBinding;
  /** Its place this frame; null while it is closed or hidden. */
  frame: PortalFrame | null;
  target: Surface | null;
  /** It leads into a Scene that is not there yet: closed, with its last picture. */
  waiting: boolean;
  cap: Mesh | null;
  /** The pooled picture behind `binding.last`, and how it ranked this frame (its depth first; Infinity before). */
  lastPicture: Picture | null;
  lastDepth: number;
  /** `lastPicture` is a small one, kept from before its Scene went. */
  small: boolean;
  /** The render a viewer last saw it in. */
  seenIn: number;
};

/** Pooled GPU storage for one picture. */
type Picture = {
  readonly target: RenderTargetTexture;
  readonly thin: ThinTexture;
  readonly lease: ManagedRenderLease;
  readonly width: number;
  readonly height: number;
  readonly type: number;
  holders: number;
  idleSince: number;
  readonly viewProjection: Matrix;
  readonly origin: Vector3;
};

/** A camera written directly: the viewer's eye carried through portals. */
class PortalCamera extends Camera {
  readonly written = Matrix.Identity();
  override _getViewMatrix(): Matrix { return this.written; }
  override getClassName(): string { return "PortalCamera"; }
}

/** An eye as doubles: where it is and its axes. */
type Eye = { x: number; y: number; z: number; right: Vec; up: Vec; forward: Vec };
type Vec = { x: number; y: number; z: number };

type View = {
  /** What it is drawn for; the viewer its nested portals' pictures belong to. */
  readonly surface: Surface;
  readonly eye: Eye;
  readonly depth: number;
  /** Levels of portals left to draw inside it. */
  readonly remaining: number;
  /** NDC rectangle its opening covers: min x, min y, max x, max y. */
  readonly rect: Rect;
  readonly children: View[];
  /** Its picture, held until the view it is seen in has drawn (the scene's own: until the next render). */
  picture: Picture | null;
};
type Rect = readonly [number, number, number, number];
type Candidate = { surface: Surface; rect: Rect; area: number };

/** What one viewer's frame draws with. */
type Drawing = { viewer: object; camera: Camera; projection: Matrix; width: number; height: number; type: number };

/** One viewer's prepared graph and the state its next view draws with. */
type Renderer = {
  camera: PortalCamera;
  coordinator: SceneRenderCoordinator;
  objects: { meshes: AbstractMesh[]; particleSystems: IParticleSystem[] };
  ordinary: Matrix;
  oblique: Matrix;
  area: TargetArea;
  picture: Picture | null;
  shadows: ViewShadows | null;
  width: number;
  height: number;
  type: number;
  usedAt: number;
  /** The size and colour type it was prepared for while no portal was in sight (`prepareAhead`). */
  preparedFor: string;
};

const owners = new WeakMap<Scene, ScenePortals>();
/** Where Play's portals lead, by key, as the game worker says; a scene without has them from its surfaces. */
const playLinks = new WeakMap<Scene, ReadonlyMap<string, string | null>>();
/** The portals into Scenes with Auto Load, by key, and whether their Scene is there. */
const playStreamed = new WeakMap<Scene, ReadonlyMap<string, boolean>>();
/** Who hears which of them the scene's own view sees. */
const sightReporters = new WeakMap<Scene, PortalSightReporter & { sent: string }>();
const builtInMaterials = new WeakMap<Scene, NodeMaterial>();
const wholeArea: Rect = [-1, -1, 1, 1];

class ScenePortals {
  readonly surfaces: Surface[] = [];
  private readonly byKey = new Map<string, Surface>();
  private readonly pictures: Picture[] = [];
  /** Each viewer's prepared graphs, by the Resolution Scale they draw at. */
  private readonly renderers = new Map<object, Map<number, Renderer>>();
  private readonly candidates: AbstractMesh[] = [];
  private readonly emitters = new Set<AbstractMesh>();
  private readonly planes = Frustum.GetPlanes(Matrix.Identity());
  private readonly scratch: ObliqueScratch = { inverse: new Matrix(), values: new Float64Array(16) };
  private readonly viewProjection = new Matrix();
  private readonly crop = new Matrix();
  private readonly cropped = new Matrix();
  private readonly corners = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  private readonly up = new Vector3();
  private readonly back = new Vector3();
  private readonly right = new Vector3();
  private readonly rotation = new Quaternion();
  private readonly releases: (() => void)[] = [];
  private readonly scene: Scene;
  private render = 0;
  private placedAt = -1;
  private candidatesAt = -1;
  private drawing = false;
  /** Pictures viewers of this render show, given back as the next one starts. */
  private readonly shown: Picture[] = [];
  /** Surfaces the scene's own view found wholly behind occluders this frame. */
  private occluded: ReadonlySet<AbstractMesh> | null = null;
  /** The largest share of the picture of each portal the scene's own view sees this frame; null without one that counts. */
  private sighted: Map<string, number> | null = null;
  /** The scene's own view looked for portals this render. */
  private planned = false;
  readonly counts = { views: 0, nested: 0, held: 0, draws: 0, meshes: 0, culled: emptyCulls() };
  private last = { views: 0, nested: 0, held: 0, meshes: 0, culled: emptyCulls() };

  constructor(scene: Scene) {
    this.scene = scene;
    portalFallbackTexture(scene);
    this.releases.push(
      registerSceneAuxiliaryViews(scene, ({ camera, width, height, occluded }) => {
        this.occluded = occluded ?? null;
        this.drawFor(SCENE_VIEWER, camera, width, height);
      }, "portals"),
      registerViewOpenings(scene, () => this.drawn()),
      registerPortalEyes(scene, (eye) => this.eyesFrom(eye)),
      registerPortalViewDrawer(scene, (viewer, camera, width, height, projection) => this.drawFor(viewer, camera, width, height, projection)),
    );
    const before = scene.onBeforeRenderObservable.add(() => this.beginRender());
    const after = scene.onAfterRenderObservable.add(() => this.endRender());
    this.releases.push(() => scene.onBeforeRenderObservable.remove(before), () => scene.onAfterRenderObservable.remove(after));
    // A restored context's pictures are empty: every surface draws again.
    onContextRestored(scene, () => this.releasePictures());
    scene.onDisposeObservable.addOnce(() => this.dispose());
  }

  add(mesh: Mesh, options: PortalSurfaceOptions): void {
    const surface: Surface = {
      mesh, key: options.key, link: options.link, properties: options.properties, binding: createPortalSurfaceBinding(),
      frame: null, target: null, waiting: false, cap: null, lastPicture: null, lastDepth: Infinity, small: false, seenIn: -1,
    };
    bindPortalSurface(mesh, surface.binding);
    this.surfaces.push(surface);
    this.byKey.set(options.key, surface);
    // Two surfaces sharing a Material and Effect would otherwise skip the second one's bind (its picture).
    mesh.onBeforeBindObservable.add(() => this.scene.resetCachedMaterial());
    mesh.onDisposeObservable.addOnce(() => this.remove(surface));
  }

  /** Changes a live portal's settings, keeping its picture. */
  configure(mesh: Mesh, options: Partial<PortalSurfaceOptions>): void {
    const surface = this.surfaces.find((entry) => entry.mesh === mesh);
    if (!surface) return;
    if (options.key !== undefined && options.key !== surface.key) {
      if (this.byKey.get(surface.key) === surface) this.byKey.delete(surface.key);
      surface.key = options.key;
      this.byKey.set(surface.key, surface);
    }
    if (options.link !== undefined) surface.link = options.link;
    if (options.properties) surface.properties = options.properties;
  }

  private remove(surface: Surface): void {
    const index = this.surfaces.indexOf(surface);
    if (index >= 0) this.surfaces.splice(index, 1);
    if (this.byKey.get(surface.key) === surface) this.byKey.delete(surface.key);
    this.keepLast(surface, null, Infinity);
    surface.binding.pictures.clear();
    surface.cap?.dispose();
    surface.cap = null;
    if (!this.surfaces.length) this.releaseIdle(true);
  }

  diagnostics(): PortalDiagnostics {
    return { portals: this.surfaces.length, ...this.last, draws: this.counts.draws, pictures: this.pictures.length,
      pictureBytes: this.pictures.reduce((bytes, { width, height, type }) => bytes + pictureBytes(width, height, type), 0),
      waiting: this.surfaces.filter(({ small }) => small).length,
    };
  }

  /** The openings paths can go through now, in the order of their list's keys (`portalPath`). */
  openings(): { openings: PortalOpening[]; keys: string[] } {
    this.place(true);
    const live = this.surfaces.filter((surface) => surface.frame);
    return {
      openings: live.map((surface) => ({ frame: surface.frame!, link: surface.target ? live.indexOf(surface.target) : -1 })),
      keys: live.map((surface) => surface.key),
    };
  }

  /** The openings drawn now, wherever they lead. */
  private drawn(): PortalSurfaceBinding[] {
    this.place();
    return this.surfaces.filter((surface) => surface.frame && surface.mesh.isVisible).map((surface) => surface.binding);
  }

  /** Where an eye looks from through each open portal it faces, in sight or not, so nothing changes as one comes into it. */
  private eyesFrom(eye: Vector3): { x: number; y: number; z: number }[] {
    this.place();
    const eyes = [];
    for (const { frame, target, binding, properties } of this.surfaces) {
      if (!frame || !target) continue;
      const dx = eye.x - binding.center.x, dy = eye.y - binding.center.y, dz = eye.z - binding.center.z;
      if (!(dx * binding.normal.x + dy * binding.normal.y + dz * binding.normal.z > 0)) continue;
      const reach = properties.maxViewDistance;
      if (reach > 0 && openingDistance(dx, dy, dz, binding.halfWidth, binding.halfHeight, frame) > reach) continue;
      eyes.push(mapPortalPoint(portalMap(frame, target.frame!), eye));
    }
    return eyes;
  }

  private beginRender(): void {
    this.render++;
    for (const picture of this.shown.splice(0)) this.release(picture);
    for (const surface of this.surfaces) {
      surface.binding.pictures.clear();
      surface.lastDepth = Infinity;
    }
    this.counts.views = this.counts.nested = this.counts.held = this.counts.meshes = 0;
    this.counts.culled = emptyCulls();
    this.sighted = null;
    this.planned = false;
  }

  private endRender(): void {
    const { views, nested, held, meshes, culled } = this.counts;
    this.last = { views, nested, held, meshes, culled };
    this.reportSight();
    for (const surface of this.surfaces) {
      if (surface.waiting && surface.lastPicture && !surface.small) this.shrinkLast(surface);
      // Its Scene is back: a view draws anew as it comes into sight, and one in sight shows this until it has drawn.
      else if (surface.small && !surface.waiting && this.planned && surface.seenIn !== this.render) this.keepLast(surface, null, Infinity);
    }
    this.releaseIdle(false);
  }

  private reportSight(): void {
    const reporter = sightReporters.get(this.scene), streamed = playStreamed.get(this.scene), { sighted } = this;
    if (!reporter || !sighted || (!streamed?.size && reporter.sent === "[]")) return;
    const seen = [...sighted].filter(([key]) => streamed?.has(key)).map(([key, share]): [string, number] => [key, 2 ** Math.round(Math.log2(share))])
      .sort(([a], [b]) => a < b ? -1 : 1);
    const sent = JSON.stringify(seen);
    if (sent === reporter.sent) return;
    reporter.sent = sent;
    reporter.report(seen);
  }

  /** Where every portal is this frame. `fresh` asks again, for a caller before the frame's own evaluation. */
  private place(fresh = false): void {
    if (this.placedAt === this.render && !fresh) return;
    this.placedAt = fresh ? -1 : this.render;
    for (const surface of this.surfaces) {
      const { mesh, properties, binding } = surface;
      surface.frame = null;
      if (!properties.enabled || mesh.isDisposed() || !mesh.isEnabled()) continue;
      const m = mesh.computeWorldMatrix(true).m, halfWidth = properties.width / 2, halfHeight = properties.height / 2;
      binding.center.set(m[12]!, m[13]!, m[14]!);
      binding.halfWidth.set(m[0]! * halfWidth, m[1]! * halfWidth, m[2]! * halfWidth);
      binding.halfHeight.set(m[4]! * halfHeight, m[5]! * halfHeight, m[6]! * halfHeight);
      if (!(binding.halfWidth.lengthSquared() > 0 && binding.halfHeight.lengthSquared() > 0)) continue;
      // Its axes as they show, whatever turned or mirrored them (`portalFrame` has the same from a transform).
      const up = Vector3.NormalizeToRef(binding.halfHeight, this.up);
      const back = Vector3.CrossToRef(binding.halfWidth, up, this.back).normalize();
      if (back.x * m[8]! + back.y * m[9]! + back.z * m[10]! < 0) back.negateInPlace();
      const { x, y, z, w } = Quaternion.RotationQuaternionFromAxisToRef(Vector3.CrossToRef(up, back, this.right), up, back, this.rotation);
      binding.normal.copyFrom(back).negateInPlace();
      surface.frame = {
        position: { x: m[12]!, y: m[13]!, z: m[14]! }, rotation: { x, y, z, w },
        halfWidth: binding.halfWidth.length(), halfHeight: binding.halfHeight.length(),
      };
    }
    const links = playLinks.get(this.scene), streamed = playStreamed.get(this.scene);
    for (const surface of this.surfaces) {
      const link = links ? links.get(surface.key) : surface.link;
      const target = link ? this.byKey.get(link) : undefined;
      surface.waiting = !!surface.frame && streamed?.get(surface.key) === false;
      surface.target = surface.frame && target?.frame && !surface.waiting ? target : null;
      // One that leads nowhere is black: only an open way keeps its last picture, and one that waits to open.
      if (!surface.target && !surface.waiting && surface.lastPicture) this.keepLast(surface, null, Infinity);
    }
  }

  /** Draws the views of the portals `camera` sees; their surfaces show them to `viewer` until the next render. */
  private drawFor(viewer: object, camera: Camera, width: number, height: number, projection: Matrix = camera.getProjectionMatrix()): void {
    if (viewer === SCENE_VIEWER) this.planned = true;
    if (viewer === SCENE_VIEWER && !this.drawing) this.sighted = sightReporters.get(this.scene)?.counts(camera) ? new Map() : null;
    if (this.drawing || !this.surfaces.length || camera.mode !== Camera.PERSPECTIVE_CAMERA || !(width >= 1 && height >= 1)) return;
    const engine = this.scene.getEngine();
    enterDrawPass(engine, "portals", true);
    this.drawing = true;
    try {
      this.place();
      const eye = eyeOf(camera);
      this.updateCaps(viewer, camera, eye, projection);
      const views = this.plan(viewer, camera, eye, projection, width, height);
      const type = this.scene.imageProcessingConfiguration.applyByPostProcess ? Constants.TEXTURETYPE_HALF_FLOAT : Constants.TEXTURETYPE_UNSIGNED_BYTE;
      if (!views.length) {
        if (viewer === SCENE_VIEWER) this.prepareAhead(camera, projection, eye, width, height, type);
        return;
      }
      const into: Drawing = { viewer, camera, projection, width, height, type };
      // What shows through a portal is part of the picture it is seen in, Pixel Art's textures too; a capture's has none.
      if (viewer !== SCENE_VIEWER) setPixelArtTextureFilter(engine, false);
      for (const view of views) {
        this.drawView(view, viewer, eye, into, into);
        if (view.picture) this.shown.push(view.picture);
      }
    } finally {
      this.drawing = false;
      leaveDrawPass(engine);
    }
  }

  // ---- What a viewer sees -----------------------------------------------------------------------------------------

  /**
   * The views to draw: the portals the viewer sees, then those seen through them, level by level and the largest
   * first, until `PORTAL_VIEWS_PER_VIEWER` are taken.
   */
  private plan(viewer: object, camera: Camera, eye: Eye, projection: Matrix, width: number, height: number): View[] {
    const roots: View[] = [];
    let level: { parent: View | null; candidates: Candidate[] }[] = [
      { parent: null, candidates: this.visible(viewer, camera, eye, projection, wholeArea, null, width, height) },
    ];
    let left = PORTAL_VIEWS_PER_VIEWER;
    while (level.length) {
      const next: typeof level = [];
      const wanted = level.flatMap(({ parent, candidates }) => candidates.map((candidate) => ({ parent, candidate })))
        .sort((a, b) => b.candidate.area - a.candidate.area);
      for (const { parent, candidate: { surface, rect, area } } of wanted) {
        const inSight = this.inSight(surface, area / (width * height));
        if (surface.waiting && !inSight) { this.counts.culled.small++; continue; }
        const remaining = Math.min(surface.properties.maxRecursion, parent ? parent.remaining - 1 : Infinity);
        if (left <= 0 || (parent && parent.remaining <= 0)) {
          this.counts.held++;
          continue;
        }
        left--;
        if (viewer === SCENE_VIEWER && inSight) this.sighted?.set(surface.key, Math.max(area / (width * height), this.sighted.get(surface.key) ?? 0));
        if (surface.waiting) { this.counts.culled.closed++; continue; }
        const carried = carryEye(portalMap(surface.frame!, surface.target!.frame!), parent?.eye ?? eye);
        const view: View = { surface, eye: carried, depth: (parent?.depth ?? -1) + 1, remaining, rect, children: [], picture: null };
        (parent?.children ?? roots).push(view);
        const candidates = this.visible(viewer, camera, carried, projection, rect, surface.target!, width, height);
        if (candidates.length) next.push({ parent: view, candidates });
      }
      level = next;
    }
    return roots;
  }

  /** Whether the streamed Scene behind the portal is wanted for what it covers: less keeps one that is there, so it does not come and go. */
  private inSight(surface: Surface, share: number): boolean {
    return share >= (playStreamed.get(this.scene)?.get(surface.key) ? SIGHT_SHARE / 2 : SIGHT_SHARE);
  }

  /** The portals an eye sees within `within` of the picture; `through` is the one it looks out of. */
  private visible(
    viewer: object, camera: Camera, eye: Eye, projection: Matrix, within: Rect, through: Surface | null, width: number, height: number,
  ): Candidate[] {
    const found: Candidate[] = [];
    writeView(eye, this.viewProjection);
    this.viewProjection.multiplyToRef(projection, this.viewProjection);
    for (const surface of this.surfaces) {
      if (surface === through || !surface.frame || !surface.mesh.isVisible || !(surface.mesh.layerMask & camera.layerMask)) continue;
      // A capture brings no Scene: a monitor would hold its room for ever.
      if (!surface.target && !(surface.waiting && viewer === SCENE_VIEWER)) { this.counts.culled.closed++; continue; }
      const { center, normal, halfWidth: u, halfHeight: v } = surface.binding;
      const dx = eye.x - center.x, dy = eye.y - center.y, dz = eye.z - center.z;
      if (!(dx * normal.x + dy * normal.y + dz * normal.z > 0)) { this.counts.culled.behind++; continue; }
      const reach = surface.properties.maxViewDistance;
      if (reach > 0 && openingDistance(dx, dy, dz, u, v, surface.frame) > reach) { this.counts.culled.distant++; continue; }
      const [a, b, c, d] = this.corners as [Vector3, Vector3, Vector3, Vector3];
      a.set(center.x - u.x - v.x, center.y - u.y - v.y, center.z - u.z - v.z);
      b.set(center.x + u.x - v.x, center.y + u.y - v.y, center.z + u.z - v.z);
      c.set(center.x + u.x + v.x, center.y + u.y + v.y, center.z + u.z + v.z);
      d.set(center.x - u.x + v.x, center.y - u.y + v.y, center.z - u.z + v.z);
      const rect = coveredRect(this.viewProjection, this.corners, through?.binding ?? null, within);
      if (!rect) { this.counts.culled.outside++; continue; }
      const area = (rect[2] - rect[0]) * width / 2 * (rect[3] - rect[1]) * height / 2;
      if (area < MIN_AREA) { this.counts.culled.small++; continue; }
      if (!through && viewer === SCENE_VIEWER && this.occluded?.has(surface.mesh)) { this.counts.culled.occluded++; continue; }
      surface.seenIn = this.render;
      found.push({ surface, rect, area });
    }
    return found;
  }

  // ---- Drawing ----------------------------------------------------------------------------------------------------

  /** Draws `view`, the views seen through it first, for the viewer whose eye is `from` and that shows it at `seenAt`'s size. */
  private drawView(view: View, viewer: object, from: Eye, drawing: Drawing, seenAt: { width: number; height: number }): void {
    const { surface } = view, { camera, projection } = drawing, scale = pictureScale(surface.properties);
    const renderer = this.rendererFor(drawing.viewer, scale, drawing);
    for (const child of view.children) this.drawView(child, view, view.eye, drawing, renderer);
    const picture = this.acquire(renderer);
    const drawn = picture !== null && this.drawPicture(view, camera, projection, renderer, picture);
    // What lay through the portals inside this view is in its picture now.
    for (const child of view.children) {
      child.surface.binding.pictures.delete(view);
      if (child.picture) this.release(child.picture);
      child.picture = null;
    }
    if (!drawn) {
      if (picture) this.release(picture);
      this.counts.held++;
      return;
    }
    view.picture = picture;
    // Another viewer finds its place in this picture by the eye it was drawn for.
    const { x, y, z } = this.scene.floatingOriginMode ? from : Vector3.ZeroReadOnly;
    picture.origin.copyFromFloats(x, y, z);
    writeView({ ...from, x: from.x - x, y: from.y - y, z: from.z - z }, picture.viewProjection);
    picture.viewProjection.multiplyToRef(projection, picture.viewProjection);
    const shown: PortalPicture = {
      texture: picture.thin, gammaSpace: renderer.type === Constants.TEXTURETYPE_UNSIGNED_BYTE,
      viewWidth: seenAt.width, viewHeight: seenAt.height, rim: rimOf(seenAt.width / renderer.width),
      bounds: [
        (renderer.area.x + 0.5) / renderer.width, (renderer.area.y + 0.5) / renderer.height,
        (renderer.area.x + renderer.area.width - 0.5) / renderer.width, (renderer.area.y + renderer.area.height - 0.5) / renderer.height,
      ], viewProjection: picture.viewProjection, origin: picture.origin,
    };
    surface.binding.pictures.set(viewer, shown);
    // The scene's own view before a capture's, and the least deep before the rest.
    const rank = view.depth + (drawing.viewer === SCENE_VIEWER ? 0 : PORTAL_VIEWS_PER_VIEWER);
    if (rank < surface.lastDepth) this.keepLast(surface, { picture, shown }, rank);
    this.counts.views++;
    this.counts.draws++;
    if (view.depth) this.counts.nested++;
  }

  private drawPicture(view: View, viewCamera: Camera, projection: Matrix, renderer: Renderer, picture: Picture): boolean {
    const scene = this.scene, target = view.surface.target!;
    this.aim(renderer, viewCamera, projection, view.eye, picture);
    // The far portal's plane in view space, its front positive: the near plane.
    const { normal: n, center } = target.binding, { right, up, forward } = view.eye;
    const behind = (center.x - view.eye.x) * n.x + (center.y - view.eye.y) * n.y + (center.z - view.eye.z) * n.z;
    const distance = Math.max(MIN_NEAR, behind);
    if (!obliqueNearPlane(projection, dot(n, right), dot(n, up), dot(n, forward), -distance, scene.getEngine().useReverseDepthBuffer,
      this.scratch, renderer.oblique)) renderer.oblique.copyFrom(projection);
    areaOf(view.rect, renderer.width, renderer.height, renderer.area);
    renderer.picture = picture;
    this.list(view, viewCamera, projection, renderer);
    this.counts.meshes += renderer.objects.meshes.length;
    this.attachShadows(renderer);
    renderer.usedAt = this.render;
    try {
      const drawn = withPortalViewer(scene, view, () => drawOutsideSceneView(scene, () => renderer.coordinator.render(false).rendered));
      if (drawn) renderer.preparedFor = sizeKey(renderer);
      return drawn;
    } finally {
      renderer.picture = null;
    }
  }

  /** What the view draws: the meshes the opening can show, in front of the far portal, and every particle system. */
  private list(view: View, viewCamera: Camera, projection: Matrix, renderer: Renderer): void {
    this.collect(viewCamera.layerMask);
    writeView(view.eye, this.viewProjection);
    this.viewProjection.multiplyToRef(projection, this.viewProjection);
    const [left, bottom, right, top] = view.rect;
    const sx = 2 / (right - left), sy = 2 / (top - bottom);
    Matrix.FromValuesToRef(sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, -(left + right) / 2 * sx, -(bottom + top) / 2 * sy, 0, 1, this.crop);
    this.viewProjection.multiplyToRef(this.crop, this.cropped);
    Frustum.GetPlanesToRef(this.cropped, this.planes);
    // The far portal's own surface is only ever seen from behind here, where it shows nothing.
    const { mesh: far, binding: { normal, center } } = view.surface.target!;
    const near = this.planes[0]!;
    near.normal.copyFrom(normal);
    near.d = -Vector3.Dot(normal, center);
    const meshes = renderer.objects.meshes;
    let count = 0;
    for (const mesh of this.candidates) {
      if (mesh === far || (!this.emitters.has(mesh) && !drawsInsidePlanes(mesh, this.planes))) continue;
      meshes[count++] = mesh;
      // Babylon keeps a camera's level of detail for the frame; this one looks from somewhere else in each view.
      (mesh as unknown as { _internalAbstractMeshDataInfo: { _currentLOD: Map<Camera, unknown> } })._internalAbstractMeshDataInfo._currentLOD.delete(renderer.camera);
    }
    meshes.length = count;
    notePassListed(this.scene, meshes);
  }

  /** The scene's drawable world meshes and particle systems, collected once a render for every view. */
  private collect(layerMask: number): void {
    if (this.candidatesAt === this.render) return;
    this.candidatesAt = this.render;
    this.emitters.clear();
    const renderers = [...this.renderers.values()].flatMap((scales) => [...scales.values()]);
    for (const renderer of renderers) renderer.objects.particleSystems.length = 0;
    for (const system of admittedSceneParticles(this.scene) ?? this.scene.particleSystems) {
      for (const renderer of renderers) renderer.objects.particleSystems.push(system);
      const emitter = system.emitter;
      if (emitter && "position" in emitter) this.emitters.add(emitter);
    }
    let count = 0;
    for (const mesh of admittedSceneMeshes(this.scene) ?? this.scene.meshes) {
      if (mesh.isDisposed() || !mesh.isEnabled() || !mesh.isVisible || mesh.visibility <= 0 || !(mesh.layerMask & layerMask)) continue;
      // Babylon draws a particle system only while its emitter, a mesh without geometry, is in the pass's list.
      if (mesh.getTotalVertices() === 0 && !this.emitters.has(mesh)) continue;
      if (!isRenderTargetCaptureCandidate(mesh)) continue;
      this.candidates[count++] = mesh;
    }
    this.candidates.length = count;
  }

  /**
   * The scene's own view prepares the portals' graph while none is in sight, for the size it draws at now: the first to
   * come into sight then shows at once. Nothing is drawn.
   */
  private prepareAhead(camera: Camera, projection: Matrix, eye: Eye, width: number, height: number, type: number): void {
    // One frame prepares one: scenes mostly draw every portal at one scale. Also for one that leads nowhere yet, or is
    // disabled: a script may link or enable it in sight.
    const scales = new Set(this.surfaces.map((surface) => pictureScale(surface.properties)));
    const renderer = [...scales].map((scale) => this.rendererFor(SCENE_VIEWER, scale, { width, height, type })).find((entry) => entry.preparedFor !== sizeKey(entry));
    if (!renderer) return;
    const key = sizeKey(renderer);
    const picture = this.acquire(renderer);
    if (!picture) return;
    try {
      this.aim(renderer, camera, projection, eye, picture);
      this.collect(camera.layerMask);
      renderer.objects.meshes.length = 0;
      renderer.objects.meshes.push(...this.candidates);
      // With its own sun maps, as it will draw.
      this.attachShadows(renderer);
      if (drawOutsideSceneView(this.scene, () => renderer.coordinator.isReady())) renderer.preparedFor = key;
    } catch (error) {
      // A preparation that failed tries again when a view draws; the surface shows its last picture meanwhile.
      renderer.preparedFor = key;
      console.warn(`[render] Portals could not prepare their view: ${String(error)}`);
    } finally {
      this.release(picture);
    }
  }

  private attachShadows(renderer: Renderer): void {
    renderer.shadows ??= findSceneShadowController(this.scene)?.attachView(renderer.camera) ?? null;
  }

  /** Points `renderer`'s camera from `eye`, with the viewer's lens, into `picture`. */
  private aim(renderer: Renderer, viewer: Camera, projection: Matrix, eye: Eye, picture: Picture): void {
    const { camera } = renderer;
    writeView(eye, camera.written);
    camera.position.set(eye.x, eye.y, eye.z);
    camera.minZ = viewer.minZ;
    camera.maxZ = viewer.maxZ;
    camera.fov = viewer.fov;
    camera.fovMode = viewer.fovMode;
    camera.layerMask = viewer.layerMask;
    camera.outputRenderTarget = picture.target;
    camera.getViewMatrix(true);
    renderer.ordinary.copyFrom(projection);
    renderer.oblique.copyFrom(projection);
    camera.freezeProjectionMatrix(renderer.oblique);
  }

  private rendererFor(viewer: object, scale: number, { width, height, type }: { width: number; height: number; type: number }): Renderer {
    let scales = this.renderers.get(viewer);
    if (!scales) this.renderers.set(viewer, scales = new Map());
    let renderer = scales.get(scale);
    if (!renderer) {
      const scene = this.scene, blocked = scene._blockEntityCollection;
      // Outside the scene's cameras: membership changes would re-probe strict readiness.
      scene._blockEntityCollection = true;
      let camera: PortalCamera;
      try {
        camera = new PortalCamera("portalView", Vector3.Zero(), scene, false);
      } finally {
        scene._blockEntityCollection = blocked;
      }
      camera.doNotSerialize = true;
      const objects = { meshes: [] as AbstractMesh[], particleSystems: [] as IParticleSystem[] };
      const made: Renderer = {
        camera, objects, ordinary: Matrix.Identity(), oblique: Matrix.Identity(), area: { x: 0, y: 0, width: 1, height: 1 }, picture: null, shadows: null,
        width, height, type, usedAt: this.render, preparedFor: "",
        coordinator: new SceneRenderCoordinator(scene, { waterPlanarReflections: false, auxiliary: { camera, objects, seamless: {
          target: () => made.picture?.target.renderTarget ?? null,
          area: () => made.area,
          fitsShadows: (fitting) => camera.freezeProjectionMatrix(fitting ? made.ordinary : made.oblique),
        } } }),
      };
      renderer = made;
      scales.set(scale, renderer);
      this.candidatesAt = -1;
    }
    renderer.width = Math.max(1, Math.round(width * scale));
    renderer.height = Math.max(1, Math.round(height * scale));
    renderer.type = type;
    return renderer;
  }

  // ---- The near plane ---------------------------------------------------------------------------------------------

  /**
   * An eye closer to an opening than its near plane reaches would see past the surface the near plane cuts: a cap flat
   * on that plane covers exactly the cut part of the opening, showing the same picture. Only the scene's own view gets
   * one; what it covers lies behind the opening, so it may hide everything there.
   */
  private updateCaps(viewer: object, camera: Camera, eye: Eye, projection: Matrix): void {
    if (viewer !== SCENE_VIEWER) return;
    const near = camera.minZ > 0 ? camera.minZ : 0.1;
    for (const surface of this.surfaces) {
      const { binding, frame, mesh } = surface;
      const dx = eye.x - binding.center.x, dy = eye.y - binding.center.y, dz = eye.z - binding.center.z;
      const awake = !!frame && mesh.isVisible && dx * binding.normal.x + dy * binding.normal.y + dz * binding.normal.z > 0 &&
        openingDistance(dx, dy, dz, binding.halfWidth, binding.halfHeight, frame) < near * CAP_WAKE;
      if (!awake) {
        surface.cap?.setEnabled(false);
        continue;
      }
      const cap = surface.cap ??= createCap(surface.mesh, binding);
      if (cap.material !== mesh.material) cap.material = mesh.material;
      cap.layerMask = mesh.layerMask;
      writeCap(cap, binding, eye, near, projection);
      cap.setEnabled(true);
    }
  }

  // ---- Pictures ---------------------------------------------------------------------------------------------------

  private acquire({ width, height, type }: { width: number; height: number; type: number }): Picture | null {
    const free = this.pictures.find((picture) => picture.holders === 0 && picture.width === width && picture.height === height && picture.type === type);
    if (free) { this.hold(free); return free; }
    const engine = this.scene.getEngine();
    const bytes = pictureBytes(width, height, type);
    const lease = beginManagedRenderAllocation(engine, bytes) ?? (this.makeRoom(bytes) ? beginManagedRenderAllocation(engine, bytes) : null);
    if (!lease) return null;
    const scene = this.scene, blocked = scene._blockEntityCollection;
    scene._blockEntityCollection = true;
    try {
      const target = new RenderTargetTexture("portalPicture", { width, height }, scene, {
        generateMipMaps: false, doNotChangeAspectRatio: false, type, format: Constants.TEXTUREFORMAT_RGBA,
        samplingMode: Texture.BILINEAR_SAMPLINGMODE, generateDepthBuffer: false, generateStencilBuffer: false,
      });
      // Only a portal's view writes it; its own renderer never probes or draws the scene.
      target.renderList = [];
      lease.commit(managedRenderTargetResources(target.renderTarget!, { colorCategory: "sceneColor" }));
      const thin = new ThinTexture(target.getInternalTexture());
      thin.wrapU = thin.wrapV = Texture.CLAMP_ADDRESSMODE;
      const picture: Picture = {
        target, thin, lease, width, height, type, holders: 1, idleSince: this.render, viewProjection: Matrix.Identity(), origin: Vector3.Zero(),
      };
      this.pictures.push(picture);
      return picture;
    } catch (error) {
      lease.release();
      throw error;
    } finally {
      scene._blockEntityCollection = blocked;
    }
  }

  /** Frees up to `bytes` for a view: pictures nobody shows, then the small ones of closed doors, the one seen longest ago first. */
  private makeRoom(bytes: number): boolean {
    let freed = 0;
    for (const picture of this.pictures.filter(({ holders }) => holders === 0)) {
      if (freed >= bytes) break;
      freed += pictureBytes(picture.width, picture.height, picture.type);
      this.freePicture(picture);
    }
    for (const surface of this.waitingLongestFirst()) {
      if (freed >= bytes) break;
      freed += this.dropSmall(surface);
    }
    return freed > 0;
  }

  private waitingLongestFirst(): Surface[] {
    return this.surfaces.filter(({ small }) => small).sort((a, b) => a.seenIn - b.seenIn);
  }

  /** The portal turns black; how much that frees. */
  private dropSmall(surface: Surface): number {
    const picture = surface.lastPicture!;
    this.keepLast(surface, null, Infinity);
    if (picture.holders) return 0;
    this.freePicture(picture);
    return pictureBytes(picture.width, picture.height, picture.type);
  }

  private hold(picture: Picture): void { picture.holders++; }

  private release(picture: Picture): void {
    if (--picture.holders <= 0) { picture.holders = 0; picture.idleSince = this.render; }
  }

  private keepLast(surface: Surface, next: { picture: Picture; shown: PortalPicture } | null, depth: number): void {
    if (next) this.hold(next.picture);
    if (surface.lastPicture) this.release(surface.lastPicture);
    surface.lastPicture = next?.picture ?? null;
    surface.binding.last = next?.shown ?? null;
    surface.lastDepth = depth;
    surface.small = false;
  }

  /** Its Scene went: a small copy takes the place of its last picture. Without memory for that it turns black, which frees some. */
  private shrinkLast(surface: Surface): void {
    const from = surface.lastPicture!, shown = surface.binding.last!, { lastDepth } = surface;
    const width = Math.ceil(from.width * WAITING_PICTURE_SCALE), height = Math.ceil(from.height * WAITING_PICTURE_SCALE);
    const picture = this.acquire({ width, height, type: from.type });
    if (!picture) { this.keepLast(surface, null, Infinity); return; }
    shrinkPicture(this.scene.getEngine(), from.target.renderTarget!, picture.target.renderTarget!);
    picture.viewProjection.copyFrom(shown.viewProjection);
    picture.origin.copyFrom(shown.origin);
    // The middles of its own outermost texels.
    const inward = (size: number, was: number) => (0.5 / size) - (0.5 / was), u = inward(width, from.width), v = inward(height, from.height);
    const [left, bottom, right, top] = shown.bounds, across = (left + right) / 2, up = (bottom + top) / 2;
    this.keepLast(surface, { picture, shown: {
      ...shown, texture: picture.thin, rim: rimOf(shown.viewWidth / width), viewProjection: picture.viewProjection, origin: picture.origin,
      bounds: [Math.min(left + u, across), Math.min(bottom + v, up), Math.max(right - u, across), Math.max(top - v, up)],
    } }, lastDepth);
    surface.small = true;
    this.release(picture);
    const waiting = this.waitingLongestFirst(), size = ({ lastPicture }: Surface) => pictureBytes(lastPicture!.width, lastPicture!.height, lastPicture!.type);
    let over = waiting.reduce((sum, entry) => sum + size(entry), 0) - managedRenderReservations(this.scene.getEngine()).limit * WAITING_BUDGET_SHARE;
    for (const entry of waiting) {
      if (over <= 0) break;
      over -= size(entry);
      this.dropSmall(entry);
    }
  }

  private freePicture(picture: Picture): void {
    const index = this.pictures.indexOf(picture);
    if (index >= 0) this.pictures.splice(index, 1);
    // The wrapper borrows the target's texture.
    picture.thin._texture = null;
    picture.target.dispose();
    void releaseManagedRenderLeaseAfterDisposal(this.scene.getEngine(), picture.lease);
  }

  private releasePictures(): void {
    this.shown.length = 0;
    for (const surface of this.surfaces) {
      surface.binding.pictures.clear();
      surface.binding.last = surface.lastPicture = null;
    }
    for (const picture of [...this.pictures]) this.freePicture(picture);
  }

  /** Frees pictures no surface shows and graphs no viewer used for a while; all of them when the last portal goes. */
  private releaseIdle(all: boolean): void {
    if (all) this.releasePictures();
    for (const picture of [...this.pictures])
      if (picture.holders === 0 && this.render - picture.idleSince > IDLE_RENDERS) this.freePicture(picture);
    const kept = new Set(this.surfaces.map((surface) => pictureScale(surface.properties)));
    for (const [viewer, scales] of this.renderers) {
      for (const [scale, renderer] of scales) {
        // The scene's own view keeps its graph prepared, so the first portal to come into sight shows at once.
        if (!all && ((viewer === SCENE_VIEWER && kept.has(scale)) || this.render - renderer.usedAt <= IDLE_RENDERS)) continue;
        scales.delete(scale);
        this.releaseRenderer(renderer);
      }
      if (!scales.size) this.renderers.delete(viewer);
    }
  }

  private releaseRenderer(renderer: Renderer): void {
    renderer.camera.outputRenderTarget = null;
    void renderer.shadows?.release().catch(() => {});
    renderer.coordinator.dispose();
    void renderer.coordinator.whenReleased().catch(() => {}).then(() => renderer.camera.dispose());
  }

  /** Whether a view's graph is preparing: a loading screen waits for it, so the first portal in sight has its picture. */
  preparing(): boolean {
    for (const scales of this.renderers.values()) for (const renderer of scales.values()) if (renderer.coordinator.preparing) return true;
    return false;
  }

  private dispose(): void {
    owners.delete(this.scene);
    for (const release of this.releases.splice(0)) release();
    this.releaseIdle(true);
  }
}

const pictureBytes = (width: number, height: number, type: number): number =>
  renderTargetAllocationBytes({ width, height, format: Constants.TEXTUREFORMAT_RGBA, type });

/** Resolution Scale in steps of a twentieth: each scale in use holds a prepared graph. */
const pictureScale = ({ resolutionScale }: PortalProperties): number => Math.round(resolutionScale * 20) / 20;

/** How far inward a rim pixel reads, in the viewer's pixels, for texels that span `span` of them: past the texels the far plane cuts. */
const rimOf = (span: number): number => span <= 1 ? 1 : 1.5 * span;

function emptyCulls(): Record<PortalCull, number> {
  return { closed: 0, behind: 0, outside: 0, distant: 0, small: 0, occluded: 0 };
}

const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y + a.z * b.z;

function eyeOf(camera: Camera): Eye {
  const v = camera.getViewMatrix().m, at = camera.globalPosition;
  return {
    x: at.x, y: at.y, z: at.z,
    right: { x: v[0]!, y: v[4]!, z: v[8]! }, up: { x: v[1]!, y: v[5]!, z: v[9]! }, forward: { x: v[2]!, y: v[6]!, z: v[10]! },
  };
}

function carryEye(map: PortalMap, eye: Eye): Eye {
  return {
    ...mapPortalPoint(map, eye),
    right: mapPortalVector(map, eye.right), up: mapPortalVector(map, eye.up), forward: mapPortalVector(map, eye.forward),
  };
}

const viewValues = new Float64Array(16);
function writeView(eye: Eye, out: Matrix): void {
  const { right: r, up: u, forward: f } = eye;
  viewValues[0] = r.x; viewValues[1] = u.x; viewValues[2] = f.x; viewValues[3] = 0;
  viewValues[4] = r.y; viewValues[5] = u.y; viewValues[6] = f.y; viewValues[7] = 0;
  viewValues[8] = r.z; viewValues[9] = u.z; viewValues[10] = f.z; viewValues[11] = 0;
  viewValues[12] = -dot(eye, r); viewValues[13] = -dot(eye, u); viewValues[14] = -dot(eye, f); viewValues[15] = 1;
  Matrix.FromArrayToRef(viewValues, 0, out);
}

/** How far an eye, `d` from the opening's centre, is from the nearest point of the opening. */
function openingDistance(dx: number, dy: number, dz: number, u: Vector3, v: Vector3, frame: PortalFrame): number {
  const x = (dx * u.x + dy * u.y + dz * u.z) / frame.halfWidth, y = (dx * v.x + dy * v.y + dz * v.z) / frame.halfHeight;
  const planar = Math.max(0, dx * dx + dy * dy + dz * dz - x * x - y * y);
  const ox = Math.max(0, Math.abs(x) - frame.halfWidth), oy = Math.max(0, Math.abs(y) - frame.halfHeight);
  return Math.sqrt(planar + ox * ox + oy * oy);
}

type ClipPoint = [x: number, y: number, z: number, w: number, side: number];

/** `polygon` cut to where `inside` is not negative. */
function clipPolygon(polygon: readonly ClipPoint[], inside: (point: ClipPoint) => number): ClipPoint[] {
  const out: ClipPoint[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!, da = inside(a), db = inside(b);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push(a.map((value, axis) => value + (b[axis]! - value) * t) as ClipPoint);
    }
  }
  return out;
}

/**
 * The part of `within` (NDC) an opening's rectangle covers through `viewProjection`: only what is before the eye and in
 * front of `beyond`, the portal the eye looks out of. Null when it covers none.
 */
function coveredRect(viewProjection: Matrix, corners: readonly Vector3[], beyond: PortalSurfaceBinding | null, within: Rect): Rect | null {
  const m = viewProjection.m;
  let polygon = corners.map((p): ClipPoint => [
    p.x * m[0]! + p.y * m[4]! + p.z * m[8]! + m[12]!, p.x * m[1]! + p.y * m[5]! + p.z * m[9]! + m[13]!, 0,
    p.x * m[3]! + p.y * m[7]! + p.z * m[11]! + m[15]!,
    beyond ? (p.x - beyond.center.x) * beyond.normal.x + (p.y - beyond.center.y) * beyond.normal.y + (p.z - beyond.center.z) * beyond.normal.z : 0,
  ]);
  polygon = clipPolygon(polygon, (point) => point[3] - MIN_W);
  if (beyond) polygon = clipPolygon(polygon, (point) => point[4]);
  if (polygon.length < 3) return null;
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (const [x, y, , w] of polygon) {
    left = Math.min(left, x / w); right = Math.max(right, x / w);
    bottom = Math.min(bottom, y / w); top = Math.max(top, y / w);
  }
  left = Math.max(left, within[0]); bottom = Math.max(bottom, within[1]);
  right = Math.min(right, within[2]); top = Math.min(top, within[3]);
  return right > left && top > bottom ? [left, bottom, right, top] : null;
}

/** What a renderer's graph is prepared for. */
const sizeKey = ({ width, height, type }: Pick<Renderer, "width" | "height" | "type">): string => `${width}x${height}:${type}`;

/** The pixels of a `width` × `height` picture an opening's rectangle touches, with room for a filtered read. */
function areaOf(rect: Rect, width: number, height: number, out: TargetArea): void {
  out.x = Math.max(0, Math.floor((rect[0] + 1) / 2 * width) - AREA_MARGIN);
  out.y = Math.max(0, Math.floor((rect[1] + 1) / 2 * height) - AREA_MARGIN);
  out.width = Math.min(width, Math.ceil((rect[2] + 1) / 2 * width) + AREA_MARGIN) - out.x;
  out.height = Math.min(height, Math.ceil((rect[3] + 1) / 2 * height) + AREA_MARGIN) - out.y;
}

/** Corners a cap has room for: each of the six planes that cut its rectangle adds one at most. */
const CAP_VERTICES = 10;
/** Depth units that move a cap to the near end of any depth buffer's range, where the range ends it. */
const CAP_DEPTH_UNITS = 1e9;
/** How far past the sides of the view a cap reaches, as a share of it. */
const CAP_SIDES = 1.05;

function createCap(surface: Mesh, binding: PortalSurfaceBinding): Mesh {
  const scene = surface.getScene();
  const cap = new Mesh(`${surface.name}:cap`, scene);
  const data = new VertexData();
  data.positions = new Array<number>(CAP_VERTICES * 3).fill(0);
  data.normals = Array.from({ length: CAP_VERTICES }, () => [0, 0, -1]).flat();
  data.uvs = new Array<number>(CAP_VERTICES * 2).fill(0);
  data.indices = Array.from({ length: CAP_VERTICES - 2 }, (_, index) => [0, index + 1, index + 2]).flat();
  data.applyToMesh(cap, true);
  cap.isPickable = false;
  cap.receiveShadows = false;
  // Its corners follow the eye, not its bounds; Play's cull clears any other mark.
  drawWhateverTheView(cap);
  cap.renderingGroupId = surface.renderingGroupId;
  // It belongs to the one eye it is laid out for: no capture, reflection, probe or pick may take it for part of the world.
  cap.metadata = { playHelperVisual: true };
  admitSceneMeshWith(cap, surface);
  bindPortalSurface(cap, binding);
  cap.onBeforeBindObservable.add(() => scene.resetCachedMaterial());
  // Where it covers, all that shows is behind the opening, though the wall it hangs on may be nearer than this plane:
  // it wins every depth test.
  const engine = scene.getEngine();
  cap.onBeforeDrawObservable.add(() => engine.setZOffsetUnits(-CAP_DEPTH_UNITS));
  cap.onAfterRenderObservable.add(() => engine.setZOffsetUnits(0));
  return cap;
}

/**
 * Lays `cap` over the part of the opening that lies nearer than the viewer's near plane, each point moved along its
 * view ray onto that plane: the same pixels, drawn. Without such a part it is folded into a point, which draws nothing.
 */
function writeCap(cap: Mesh, binding: PortalSurfaceBinding, eye: Eye, near: number, { m }: Matrix): void {
  const { center: c, halfWidth: u, halfHeight: v, normal: n } = binding;
  const corner = (across: number, up: number): ClipPoint => {
    const p = { x: c.x + u.x * across + v.x * up - eye.x, y: c.y + u.y * across + v.y * up - eye.y, z: c.z + u.z * across + v.z * up - eye.z };
    return [dot(p, eye.right), dot(p, eye.up), dot(p, eye.forward), 0, 0];
  };
  const onPlane = near * 1.01;
  // Counterclockwise for the eye, as a mesh's front is, whichever way a negative scale turns the opening's own axes.
  const mirrored = (u.y * v.z - u.z * v.y) * n.x + (u.z * v.x - u.x * v.z) * n.y + (u.x * v.y - u.y * v.x) * n.z > 0 ? -1 : 1;
  let polygon = [corner(-mirrored, -1), corner(mirrored, -1), corner(mirrored, 1), corner(-mirrored, 1)];
  polygon = clipPolygon(polygon, (point) => point[2] - near * 1e-3);
  polygon = clipPolygon(polygon, (point) => near * CAP_OVERLAP - point[2]);
  // Only what the view can show: moved onto the plane, a point beside the eye would land so far out that its depth
  // rounds to the wrong side of the near plane, and the whole cap is gone.
  for (const side of [-1, 1]) {
    polygon = clipPolygon(polygon, ([x, , z]) => z * CAP_SIDES + side * (x * m[0]! + z * m[8]!));
    polygon = clipPolygon(polygon, ([, y, z]) => z * CAP_SIDES + side * (y * m[5]! + z * m[9]!));
  }
  const positions = cap.getVerticesData(VertexBuffer.PositionKind)! as number[];
  const covers = polygon.length >= 3;
  for (let index = 0; index < CAP_VERTICES; index++) {
    const at = index * 3;
    if (!covers) { positions[at] = positions[at + 1] = positions[at + 2] = 0; continue; }
    const [x, y, z] = polygon[Math.min(index, polygon.length - 1)]!, onto = onPlane / z;
    positions[at] = eye.right.x * x * onto + eye.up.x * y * onto + eye.forward.x * onPlane;
    positions[at + 1] = eye.right.y * x * onto + eye.up.y * y * onto + eye.forward.y * onPlane;
    positions[at + 2] = eye.right.z * x * onto + eye.up.z * y * onto + eye.forward.z * onPlane;
  }
  cap.position.set(eye.x, eye.y, eye.z);
  cap.computeWorldMatrix(true);
  cap.updateVerticesData(VertexBuffer.PositionKind, positions, false, false);
}

function ownerFor(scene: Scene): ScenePortals {
  let owner = owners.get(scene);
  if (!owner) {
    owner = new ScenePortals(scene);
    owners.set(scene, owner);
  }
  return owner;
}

/** A Portal of a Scene document: the editor's surfaces name themselves by its ids. */
/** What the editor draws a Portal from. It shows no streamed Scene, so a link into one is black there. */
export function authoredPortalSurface(actorId: string, component: Pick<SerializedComponent, "id" | "properties">): PortalSurfaceOptions {
  const properties = parsePortalProperties(component.properties);
  const link = portalLinkOf(properties.linkTo);
  return { key: `${actorId}/${component.id}`, link: link && !link.streamingActorId ? `${link.actorId}/${link.componentId}` : null, properties };
}

/**
 * The scene's built-in portal material: the picture as it is. Like an authored Material it writes the spatial effects'
 * geometry outputs, since a geometry pass binds every attachment for it.
 */
function builtInPortalMaterial(scene: Scene): NodeMaterial {
  const existing = builtInMaterials.get(scene);
  if (existing) return existing;
  const material = new NodeMaterial("portalSurface", scene, { shaderLanguage: ShaderLanguage.GLSL });
  const created: NodeMaterialBlock[] = [];
  const plumbing: MaterialPlumbing = {};
  const outputs = createSurfacePlumbing("portalSurface", created, plumbing);
  plumbing.worldPosition!.connectTo(plumbing.clipPosition!);
  const opening = createPortalOpening("portalSurface", created, plumbing);
  const view = new PortalViewBlock("portalSurfaceView");
  opening.point.connectTo(view.point);
  opening.uv.connectTo(view.uv);
  const fragment = new GeometrySurfaceOutputBlock("portalSurfaceOutput");
  connectGeometrySurfaceOutput(fragment, plumbing, null, created);
  view.color.connectTo(fragment.rgb);
  material.addOutputNode(outputs[0]!);
  material.addOutputNode(fragment);
  material.build(false);
  material.doNotSerialize = true;
  builtInMaterials.set(scene, material);
  markBuiltInPortalMaterial(material);
  material.onDisposeObservable.addOnce(() => { if (builtInMaterials.get(scene) === material) builtInMaterials.delete(scene); });
  return material;
}

/** Materials of another Domain a Portal was given, each said once. */
const refused = new WeakSet<Material>();

/** Whether `material` is a Portal-domain Material (`compileMaterialPlan` stamps its domain). */
export function isPortalDomainMaterial(material: Material | null | undefined): boolean {
  return (material?.metadata as { materialDomain?: unknown } | null | undefined)?.materialDomain === "portal";
}

/**
 * Creates a Portal component's surface: a Width × Height plane facing local -Z drawing the built-in portal material,
 * registered with the scene's portal owner. A Portal Material replaces the material afterwards; clearing it (a null
 * material) restores the built-in one. A disabled Portal's surface is hidden and never draws a view.
 */
export function createPortalSurfaceMesh(scene: Scene, name: string, options: PortalSurfaceOptions): Mesh {
  const mesh = CreatePlane(name, { width: options.properties.width, height: options.properties.height }, scene);
  const owner = ownerFor(scene);
  const builtIn = builtInPortalMaterial(scene);
  mesh.material = builtIn;
  mesh.onMaterialChangedObservable.add(() => {
    if (mesh.isDisposed() || mesh.material === builtIn || isPortalDomainMaterial(mesh.material)) return;
    // Only a Portal Material shows the view: another one, or the checkerboard of one that does not compile, opens it whole.
    if (mesh.material && !isMaterialFallback(mesh.material) && !refused.has(mesh.material)) {
      refused.add(mesh.material);
      console.warn(`[render] The Material ${mesh.material.name} is not a Portal Material (Domain: Portal), so the Portal shows its whole opening.`);
    }
    mesh.material = builtIn;
  });
  mesh.setEnabled(options.properties.enabled);
  mesh.receiveShadows = false;
  owner.add(mesh, options);
  return mesh;
}

export function setPortalLinks(scene: Scene, links: ReadonlyMap<string, string | null>, streamed: ReadonlyMap<string, boolean> = new Map()): void {
  playLinks.set(scene, links);
  playStreamed.set(scene, streamed);
  // A new main Scene's game has heard nothing yet.
  const reporter = sightReporters.get(scene);
  if (reporter && streamed.size) reporter.sent = "";
}

export function setPortalSightReporter(scene: Scene, reporter: PortalSightReporter): void {
  sightReporters.set(scene, { ...reporter, sent: "[]" });
}

export function configurePortalSurface(mesh: Mesh, options: Partial<PortalSurfaceOptions>): void {
  owners.get(mesh.getScene())?.configure(mesh, options);
}

export function portalDiagnostics(scene: Scene): PortalDiagnostics | null {
  const owner = owners.get(scene);
  return owner?.surfaces.length ? owner.diagnostics() : null;
}

/** The scene's openings as paths go through them now, with their keys in the same order; null without portals. */
export function scenePortalOpenings(scene: Scene): { openings: PortalOpening[]; keys: string[] } | null {
  const owner = owners.get(scene);
  return owner?.surfaces.length ? owner.openings() : null;
}

/** Whether the scene has a portal, whose view a loading screen has to prepare. */
export function sceneHasPortals(scene: Scene): boolean {
  return !!owners.get(scene)?.surfaces.length;
}

/** Whether a portal's view is preparing its graph and variants (Play's starting state waits for it). */
export function portalViewsPreparing(scene: Scene): boolean {
  return owners.get(scene)?.preparing() === true;
}
