import {
  composeAffineTransform,
  invertAffineTransform,
  multiplyAffineTransforms,
  parseLandscapeProperties,
  PRIMITIVE_MESH_DIMENSIONS,
  type AffineTransform,
  type Transform,
} from "@haptic/core";
import type { Actor, ActorComponent, World } from "@haptic/object-model";
import {
  bakeColliderLocal,
  colliderAffectsNavigation,
  meshAffectsNavigation,
  navActorStaysPut,
  parseColliderProperties,
  quatToPlanarAngle,
} from "@haptic/physics";
import type { NavigationBackend } from "@haptic/navigation";
import {
  colliderLocalSolid,
  DynamicNavMesh,
  NavHeightSource,
  NavTriangleSource,
  recastMeshesFromCollider2d,
  recastWalkableQuadFromXy,
  solidBlockerMesh,
  xyBoundsFromActors,
  type DynamicNavMeshFault,
  type NavColliderShape,
  type NavTileSource,
} from "@haptic/navigation/dynamic";
import { actorChainWorldTransform, actorParentGuid } from "./actor-world-transform";
import { meshKindOf } from "./component-assets";
import { componentActorTransform } from "./component-actor-transform";
import { meshAssetGuid } from "./physics-mesh-colliders";
import { componentOwners } from "./world-component-index";

export interface NavigationGroundHost {
  world(): World;
  /** The actor belongs to a streamed Scene instance. */
  isStreamActor(actor: Actor): boolean;
  fault(fault: DynamicNavMeshFault): void;
}

/** What an actor can have that agents walk on or around. */
const GROUND_CLASSES = ["ColliderComponent", "MeshComponent", "LandscapeComponent"] as const;

/** An actor as the rules about Affects Navigation read one (`navigation-colliders.ts` in `@haptic/physics`). */
type NavActorView = Parameters<typeof navActorStaysPut>[0] & { id: string };

/**
 * The ground of a Scene whose NavMesh is Dynamic: which actors count, by the rules the editor's bake has, and the
 * triangles they give the tiles. Only a Scene with such a NavMesh loads this file, with the code that builds tiles.
 *
 * Counted now: Colliders, built-in Mesh shapes and Landscapes of the main Scene, as they stand when it starts.
 */
export class NavigationGround {
  readonly mesh: DynamicNavMesh;
  private readonly host: NavigationGroundHost;
  private readonly sources = new Map<Actor, readonly NavTileSource[]>();

  constructor(backend: NavigationBackend, properties: Record<string, unknown>, host: NavigationGroundHost) {
    this.host = host;
    this.mesh = new DynamicNavMesh(backend, properties, (fault) => host.fault(fault));
  }

  /** Counts in every actor of the Scene that is ground. */
  collect(): void {
    const world = this.host.world();
    const actors = new Set<Actor>();
    for (const classId of GROUND_CLASSES) for (const actor of componentOwners(world, classId)) actors.add(actor);
    const walls: NavTriangleSource[] = [];
    for (const actor of actors) for (const source of this.refresh(actor)) if (source instanceof NavTriangleSource) walls.push(source);
    if (this.mesh.settings.plane === "xy") this.addFloor(world, walls);
  }

  /**
   * Counts `actor` in as it is now, in place of how it was counted before. Only the tiles it reached or reaches into
   * are built again.
   */
  refresh(actor: Actor): readonly NavTileSource[] {
    const before = this.sources.get(actor), after = this.sourcesOf(actor);
    if (before) for (const source of before) this.mesh.remove(source);
    for (const source of after) this.mesh.add(source);
    if (after.length > 0) this.sources.set(actor, after);
    else this.sources.delete(actor);
    return after;
  }

  private sourcesOf(actor: Actor): NavTileSource[] {
    if (actor.destroyed || actor.sceneLayerId || this.host.isStreamActor(actor)) return [];
    const flat = this.mesh.settings.plane === "xy";
    const sources: NavTileSource[] = [];
    let view: NavActorView | undefined, ancestors: Map<string, NavActorView> | undefined;
    for (const component of actor.components) {
      const { classId } = component;
      if (component.destroyed || !(classId === "ColliderComponent" || (!flat && (classId === "MeshComponent" || classId === "LandscapeComponent")))) continue;
      view ??= navActorView(actor);
      ancestors ??= this.ancestorsOf(actor);
      const properties = { classId, properties: Object.fromEntries(component.variables) };
      if (classId === "ColliderComponent") {
        if (!colliderAffectsNavigation(view, properties, ancestors, flat ? "2d" : "3d")) continue;
        if (flat) sources.push(...this.walls(actor, component));
        else this.addSolid(sources, actor, component, colliderSolid(component));
      } else if (classId === "MeshComponent") {
        if (!meshAssetGuid(component) && meshAffectsNavigation(view, properties, ancestors)) this.addSolid(sources, actor, component, shapeSolid(meshKindOf(component)));
      } else if (navActorStaysPut(view, ancestors)) {
        const source = this.landscape(actor, component);
        if (source) sources.push(source);
      }
    }
    return sources;
  }

  private ancestorsOf(actor: Actor): Map<string, NavActorView> {
    const views = new Map<string, NavActorView>(), world = this.host.world();
    for (let guid = actorParentGuid(actor); guid && !views.has(guid);) {
      const parent = world.findActor(guid);
      if (!parent) break;
      views.set(guid, navActorView(parent));
      guid = actorParentGuid(parent);
    }
    return views;
  }

  /** Where a component lies in the world, exact under parents that skew it. */
  private placement(actor: Actor, component: ActorComponent): AffineTransform {
    const matrix = composeAffineTransform(componentActorTransform(component)), world = this.host.world(), seen = new Set<Actor>();
    for (let at: Actor | null | undefined = actor; at && !seen.has(at);) {
      seen.add(at);
      multiplyAffineTransforms(matrix, composeAffineTransform(at.transform), matrix);
      const parent = actorParentGuid(at);
      at = parent ? world.findActor(parent) : undefined;
    }
    return matrix;
  }

  private addSolid(sources: NavTileSource[], actor: Actor, component: ActorComponent, solid: Solid | null): void {
    if (!solid) return;
    const m = this.placement(actor, component), { positions, indices } = solid;
    const placed = new Float32Array(positions.length);
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const x = positions[i]!, y = positions[i + 1]!, z = positions[i + 2]!;
      placed[i] = x * m[0]! + y * m[3]! + z * m[6]! + m[9]!;
      placed[i + 1] = x * m[1]! + y * m[4]! + z * m[7]! + m[10]!;
      placed[i + 2] = x * m[2]! + y * m[5]! + z * m[8]! + m[11]!;
    }
    // A mirrored placement turns every face inside out.
    sources.push(new NavTriangleSource(placed, mirrors(m) ? turnedOver(indices) : indices));
  }

  private landscape(actor: Actor, component: ActorComponent): NavHeightSource | null {
    const world = this.placement(actor, component), local = new Float64Array(12);
    if (!invertAffineTransform(world, local)) return null;
    const { width, depth, subdivisions, heights } = parseLandscapeProperties(Object.fromEntries(component.variables));
    const samples = subdivisions + 1;
    return new NavHeightSource({ heights, samplesX: samples, samplesZ: samples, width, depth, world, local });
  }

  /** A 2D Collider's walls, placed as the 2D physics world places them (`collider2dParts` of the editor's bake). */
  private walls(actor: Actor, component: ActorComponent): NavTriangleSource[] {
    const world = this.host.world(), pose: Transform = actorChainWorldTransform(actor, (guid) => world.findActor(guid)) ?? actor.transform;
    let placed: ReturnType<typeof bakeColliderLocal>;
    try {
      const { shape } = parseColliderProperties({ shape: component.getVariable("shape") }, "2d");
      if (shape.kind === "sprite") return [];
      placed = bakeColliderLocal(shape, componentActorTransform(component), pose.scale);
    } catch {
      // Physics takes no such shape either.
      return [];
    }
    const angle = quatToPlanarAngle(pose.rotation), cos = Math.cos(angle), sin = Math.sin(angle), { translation } = placed;
    return recastMeshesFromCollider2d({
      x: pose.position.x + translation.x * cos - translation.y * sin,
      y: pose.position.y + translation.x * sin + translation.y * cos,
      angle: angle + quatToPlanarAngle(placed.rotation),
    }, placed.shape as unknown as Record<string, unknown>).map(({ positions, indices }) => new NavTriangleSource(positions, indices));
  }

  /** The X/Y plane is a floor around every actor and wall, inside the Bounds, as the editor bakes it. */
  private addFloor(world: World, walls: readonly NavTriangleSource[]): void {
    const actors = world.getActors().filter((actor) => !actor.sceneLayerId && !this.host.isStreamActor(actor))
      .map(({ transform: { position } }) => ({ transform: { position: [position.x, position.y, position.z] as [number, number, number] }, components: [] }));
    const around = xyBoundsFromActors(actors, walls.map(({ minX, minZ, maxX, maxZ }) => ({ positions: [minX, 0, minZ, maxX, 0, maxZ], indices: [] })));
    const { bakeBoundsEnabled, bakeBoundsMin: a, bakeBoundsMax: b } = this.mesh.settings;
    if (bakeBoundsEnabled) {
      around.minX = Math.max(around.minX, Math.min(a.x, b.x));
      around.minY = Math.max(around.minY, Math.min(a.y, b.y));
      around.maxX = Math.min(around.maxX, Math.max(a.x, b.x));
      around.maxY = Math.min(around.maxY, Math.max(a.y, b.y));
      if (around.minX >= around.maxX || around.minY >= around.maxY) return;
    }
    const { positions, indices } = recastWalkableQuadFromXy(around);
    this.mesh.add(new NavTriangleSource(positions, indices));
  }

  dispose(): void {
    this.sources.clear();
    this.mesh.dispose();
  }
}

type Solid = { positions: ArrayLike<number>; indices: ArrayLike<number> };

function navActorView(actor: Actor): NavActorView {
  return {
    id: actor.guid,
    parentId: actorParentGuid(actor),
    components: actor.components.filter((component) => !component.destroyed)
      .map((component) => ({ classId: component.classId, properties: Object.fromEntries(component.variables) })),
  };
}

function colliderSolid(component: ActorComponent): Solid | null {
  try {
    return colliderLocalSolid(parseColliderProperties({ shape: component.getVariable("shape") }, "3d").shape as NavColliderShape);
  } catch {
    // Physics takes no such shape either.
    return null;
  }
}

const mirrors = (m: AffineTransform): boolean =>
  m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) - m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) + m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!) < 0;

function turnedOver(indices: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i + 2 < indices.length; i += 3) out.push(indices[i]!, indices[i + 2]!, indices[i + 1]!);
  return out;
}

/** Sides of a round shape: a Cylinder's as it is drawn; a Sphere's error stays under 1 % of its radius. */
const ROUND_SIDES = 24;
const SPHERE_RINGS = 12;
const shapeSolids = new Map<string, Solid>();

/** A built-in Mesh shape's triangles as they are drawn (`buildPrimitiveMesh`), for Recast: a Plane and a Ground have one side. */
function shapeSolid(kind: string): Solid {
  let solid = shapeSolids.get(kind);
  if (!solid) shapeSolids.set(kind, solid = makeShapeSolid(kind));
  return solid;
}

function makeShapeSolid(kind: string): Solid {
  const { size, cylinderDiameter, groundSize } = PRIMITIVE_MESH_DIMENSIONS, half = size / 2;
  switch (kind) {
    case "sphere":
      return revolved(Array.from({ length: SPHERE_RINGS + 1 }, (_, ring) => {
        const angle = (ring / SPHERE_RINGS - 0.5) * Math.PI;
        return [ring === 0 || ring === SPHERE_RINGS ? 0 : Math.cos(angle) * half, Math.sin(angle) * half];
      }));
    case "cylinder":
      return revolved([[0, -half], [cylinderDiameter / 2, -half], [cylinderDiameter / 2, half], [0, half]]);
    case "plane":
    case "quad":
      return { positions: [-half, -half, 0, -half, half, 0, half, half, 0, half, -half, 0], indices: [0, 1, 2, 0, 2, 3] };
    case "ground": {
      const edge = groundSize / 2;
      return { positions: [-edge, 0, -edge, edge, 0, -edge, edge, 0, edge, -edge, 0, edge], indices: [0, 3, 2, 0, 2, 1] };
    }
    default:
      return solidBlockerMesh({ kind: "box", pose: { x: 0, y: 0, z: 0 }, size: { x: size, y: size, z: size } });
  }
}

/** `profile` (radius and height, from the bottom up) turned about Y, faces outward. */
function revolved(profile: ReadonlyArray<readonly number[]>): Solid {
  const positions: number[] = [], indices: number[] = [];
  for (const [radius, y] of profile) for (let side = 0; side < ROUND_SIDES; side++) {
    const angle = side / ROUND_SIDES * Math.PI * 2;
    positions.push(Math.cos(angle) * radius!, y!, Math.sin(angle) * radius!);
  }
  for (let ring = 0; ring + 1 < profile.length; ring++) for (let side = 0; side < ROUND_SIDES; side++) {
    const next = (side + 1) % ROUND_SIDES, low = ring * ROUND_SIDES, high = low + ROUND_SIDES;
    if (profile[ring + 1]![0] !== 0) indices.push(low + side, high + side, high + next);
    if (profile[ring]![0] !== 0) indices.push(low + side, high + next, low + next);
  }
  return { positions, indices };
}
