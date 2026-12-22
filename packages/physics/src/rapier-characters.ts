import type { QueryFilterFlags, InteractionGroups, Shape, ShapeContact } from "@dimforge/rapier2d-deterministic-compat";
import { GRAZING, type CharacterQueries, type CharacterSurface } from "./character-solver";
import type { ColliderDesc, ColliderShape, Vec3 } from "./types";

type Point = { x: number; y: number };

export type RapierCharacterBody = {
  isKinematic(): boolean;
  isDynamic(): boolean;
  translation(): Point;
  rotation(): number;
  linvel(): Point;
  angvel(): number;
  worldCom(): Point;
};

export type RapierCharacterCollider = {
  handle: number;
  readonly shape: Shape;
  parent(): RapierCharacterBody | null;
  translation(): Point;
  rotation(): number;
  contactShape(shape: Shape, position: Point, rotation: number, prediction: number, target?: ShapeContact): ShapeContact | null;
};

/** The queries character movement runs on a Rapier world. */
export type RapierCharacterWorld = {
  collidersWithAabbIntersectingAabb(
    center: Point,
    halfExtents: Point,
    callback: (collider: RapierCharacterCollider) => boolean,
  ): void;
  castShape(
    position: Point,
    rotation: number,
    velocity: Point,
    shape: Shape,
    targetDistance: number,
    maxToi: number,
    stopAtPenetration: boolean,
    filterFlags?: QueryFilterFlags,
    filterGroups?: InteractionGroups,
    filterExcludeCollider?: undefined,
    filterExcludeRigidBody?: undefined,
    filterPredicate?: (collider: RapierCharacterCollider) => boolean,
  ): { collider: RapierCharacterCollider; time_of_impact: number; witness1: Point; normal1: Point } | null;
};

/** Builds the round shapes that stand in for a character's own in distance queries. */
export type RapierRoundShapes = {
  Capsule: new (halfHeight: number, radius: number) => Shape;
  Ball: new (radius: number) => Shape;
};

/** Half the size of a shape's bounding box at an angle; a loose one for hulls and chains. */
function halfExtents(shape: ColliderShape, angle: number): Point {
  const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  switch (shape.kind) {
    case "capsule2d":
      return { x: s * shape.halfHeight + shape.radius, y: c * shape.halfHeight + shape.radius };
    case "box2d":
      return { x: c * shape.halfExtents.x + s * shape.halfExtents.y, y: s * shape.halfExtents.x + c * shape.halfExtents.y };
    case "circle":
      return { x: shape.radius, y: shape.radius };
    case "polygon":
    case "chain": {
      const reach = shape.points.reduce((most, point) => Math.max(most, Math.hypot(point.x, point.y)), 0);
      return { x: reach, y: reach };
    }
    default:
      return { x: 0, y: 0 };
  }
}

/**
 * Answers `CharacterSolver`'s queries on a Rapier world, without Rapier's own character controller: that one casts at
 * the skin distance (`targetDistance`), where Rapier reports arbitrary normals and stops short. Casts here stop at
 * contact, and the solver keeps the skin. No query moves the character's body.
 */
export class RapierCharacterQueries implements CharacterQueries {
  readonly surfaces: CharacterSurface[] = [];
  private readonly world: RapierCharacterWorld;
  private readonly round: RapierRoundShapes;
  private readonly contact: ShapeContact;
  private readonly candidates: RapierCharacterCollider[] = [];
  private readonly collect = (collider: RapierCharacterCollider): boolean => {
    this.candidates.push(collider);
    return true;
  };
  /** The body behind each of `surfaces`, and where it was met. */
  private readonly bodies: Array<RapierCharacterBody | null> = [];
  private readonly points: Point[] = [];
  /** Colliders the current sweep looks behind. */
  private readonly passed: number[] = [];
  private readonly inTheWay = (collider: RapierCharacterCollider): boolean =>
    !this.passed.includes(collider.handle) && this.obstacle(collider) !== null;
  /** The character being moved: its shape, turned and offset from the position the solver works on. */
  private shape!: Shape;
  /**
   * The same shape thinned by `inset`, for distances: Rapier loses the normal of shapes that all but touch, and a
   * round shape keeps it when only its core is measured.
   */
  private core!: Shape;
  private inset = 0;
  /** Half the length of a round shape's core; negative for any other shape. */
  private halfCore = -1;
  private angle = 0;
  private readonly offset: Point = { x: 0, y: 0 };
  private half: Point = { x: 0, y: 0 };
  private obstacle: (collider: RapierCharacterCollider) => ColliderDesc | null = () => null;
  private dt = 0;

  constructor(world: RapierCharacterWorld, round: RapierRoundShapes, contact: ShapeContact) {
    this.world = world;
    this.round = round;
    this.contact = contact;
  }

  /**
   * Chooses the collider the next queries move, as its body stands turned by `rotation`. `obstacle` returns the
   * description of a collider that the character collides with, and null for any other.
   */
  begin(
    collider: RapierCharacterCollider, shape: ColliderShape, body: RapierCharacterBody, rotation: number, dt: number,
    obstacle: (collider: RapierCharacterCollider) => ColliderDesc | null,
  ): void {
    const at = collider.translation(), origin = body.translation();
    const turned = rotation - body.rotation();
    const c = Math.cos(turned), s = Math.sin(turned), x = at.x - origin.x, y = at.y - origin.y;
    this.shape = this.core = collider.shape;
    this.inset = shape.kind === "capsule2d" || shape.kind === "circle" ? shape.radius / 2 : 0;
    this.halfCore = shape.kind === "capsule2d" ? shape.halfHeight : shape.kind === "circle" ? 0 : -1;
    if (shape.kind === "capsule2d") this.core = new this.round.Capsule(shape.halfHeight, this.inset);
    else if (shape.kind === "circle") this.core = new this.round.Ball(this.inset);
    this.angle = collider.rotation() + turned;
    this.offset.x = c * x - s * y;
    this.offset.y = s * x + c * y;
    this.half = halfExtents(shape, this.angle);
    this.obstacle = obstacle;
    this.dt = dt;
  }

  /** Dynamic bodies are left out: they only stop a character's casts, and never push it. */
  near(x: number, y: number, _z: number, reach: number): number {
    const { candidates, contact, inset } = this;
    const at = { x: x + this.offset.x, y: y + this.offset.y };
    candidates.length = 0;
    this.world.collidersWithAabbIntersectingAabb(at, { x: this.half.x + reach, y: this.half.y + reach }, this.collect);
    let count = 0;
    for (const collider of candidates) {
      const desc = this.obstacle(collider);
      const body = desc && collider.parent();
      if (!desc || body?.isDynamic()) continue;
      if (desc.shape.kind === "chain" && this.halfCore >= 0) count = this.nearChain(count, collider, desc.shape, at, reach);
      else if (collider.contactShape(this.core, at, this.angle, reach + inset, contact))
        this.keep(count++, contact.normal1, contact.distance - inset, body, contact.point1);
    }
    return count;
  }

  /** Each segment of a chain within `reach`: Rapier only reports the nearest, and a character stands in its corners. */
  private nearChain(count: number, collider: RapierCharacterCollider, shape: ColliderShape & { kind: "chain" }, at: Point, reach: number): number {
    // In the chain's frame the character's core is a segment around (x, y) that reaches (ax, ay) to either side.
    const origin = collider.translation(), turn = collider.rotation(), c = Math.cos(turn), s = Math.sin(turn);
    const x = c * (at.x - origin.x) + s * (at.y - origin.y), y = c * (at.y - origin.y) - s * (at.x - origin.x);
    const ax = -Math.sin(this.angle - turn) * this.halfCore, ay = Math.cos(this.angle - turn) * this.halfCore;
    const radius = this.inset * 2, far = reach + radius;
    const left = x - Math.abs(ax) - far, right = x + Math.abs(ax) + far, bottom = y - Math.abs(ay) - far, top = y + Math.abs(ay) + far;
    const { points } = shape;
    const edges = shape.loop ? points.length : points.length - 1;
    for (let i = 0; i < edges; i++) {
      const p = points[i]!, q = points[(i + 1) % points.length]!;
      if ((p.x < left && q.x < left) || (p.x > right && q.x > right) || (p.y < bottom && q.y < bottom) || (p.y > top && q.y > top)) continue;
      let best = far * far, nx = 0, ny = 0, px = 0, py = 0;
      // Two segments that do not cross are nearest at an end of one of them.
      for (let end = 0; end < 4; end++) {
        let onCoreX: number, onCoreY: number, onEdgeX: number, onEdgeY: number;
        if (end < 2) {
          onCoreX = end ? x + ax : x - ax;
          onCoreY = end ? y + ay : y - ay;
          const t = along(p.x, p.y, q.x, q.y, onCoreX, onCoreY);
          onEdgeX = p.x + (q.x - p.x) * t;
          onEdgeY = p.y + (q.y - p.y) * t;
        } else {
          onEdgeX = end === 2 ? p.x : q.x;
          onEdgeY = end === 2 ? p.y : q.y;
          const t = along(x - ax, y - ay, x + ax, y + ay, onEdgeX, onEdgeY) * 2 - 1;
          onCoreX = x + ax * t;
          onCoreY = y + ay * t;
        }
        const dx = onCoreX - onEdgeX, dy = onCoreY - onEdgeY, square = dx * dx + dy * dy;
        if (square >= best || square === 0) continue;
        best = square;
        nx = dx;
        ny = dy;
        px = onEdgeX;
        py = onEdgeY;
      }
      if (best >= far * far) continue;
      const distance = Math.sqrt(best);
      nx /= distance;
      ny /= distance;
      this.keep(count++, { x: c * nx - s * ny, y: s * nx + c * ny }, distance - radius, collider.parent(),
        { x: origin.x + c * px - s * py, y: origin.y + s * px + c * py });
    }
    return count;
  }

  /**
   * Rapier returns one hit per cast, so each surface behind it takes another. A cast leaves out what the move does not
   * go into: Rapier can report a very long collider that the shape moves along as touched at the start.
   */
  sweep(x: number, y: number, _z: number, dx: number, dy: number, _dz: number, floor = -1): number {
    const { passed } = this;
    const length = Math.hypot(dx, dy);
    passed.length = 0;
    for (let count = 0; ;) {
      const hit = this.world.castShape(
        { x: x + this.offset.x, y: y + this.offset.y }, this.angle, { x: dx, y: dy }, this.shape, 0, 1, false,
        undefined, undefined, undefined, undefined, this.inTheWay,
      );
      if (!hit) return count;
      if (-(hit.normal1.x * dx + hit.normal1.y * dy) > GRAZING * length) {
        this.keep(count++, hit.normal1, hit.time_of_impact * length, hit.collider.parent(), hit.witness1);
        if (hit.normal1.y >= floor) return count;
      }
      passed.push(hit.collider.handle);
    }
  }

  carry(index: number, out: Vec3): void {
    const body = this.bodies[index], point = this.points[index]!;
    out.x = body?.isKinematic() ? (body.linvel().x - body.angvel() * (point.y - body.worldCom().y)) * this.dt : 0;
  }

  private keep(index: number, normal: Point, distance: number, body: RapierCharacterBody | null, point: Point): void {
    const surface = (this.surfaces[index] ??= { nx: 0, ny: 0, nz: 0, distance: 0, dynamic: false });
    surface.nx = normal.x;
    surface.ny = normal.y;
    surface.distance = distance;
    surface.dynamic = body?.isDynamic() === true;
    this.bodies[index] = body;
    const at = (this.points[index] ??= { x: 0, y: 0 });
    at.x = point.x;
    at.y = point.y;
  }
}

/** Where on the segment from (px, py) to (qx, qy) the point (x, y) is nearest, from 0 to 1. */
function along(px: number, py: number, qx: number, qy: number, x: number, y: number): number {
  const dx = qx - px, dy = qy - py, square = dx * dx + dy * dy;
  return square > 0 ? Math.max(0, Math.min(1, ((x - px) * dx + (y - py) * dy) / square)) : 0;
}
