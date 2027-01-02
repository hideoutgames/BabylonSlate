import type { QueryFilterFlags, InteractionGroups, Shape, ShapeContact } from "@dimforge/rapier2d-deterministic-compat";
import { GRAZING, newCapsule, type CharacterFace, type CharacterKnows, type CharacterQueries, type CharacterSurface } from "./character-solver";
import type { ColliderDesc, BodyColliderShape, Vec3 } from "./types";
import { UNITS_PER_METRE } from "@haptic/core";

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
function halfExtents(shape: BodyColliderShape, angle: number): Point {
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

/** How far a shape reaches from its middle, however it is turned. */
export function shapeReach(shape: BodyColliderShape): number {
  if (shape.kind === "capsule2d") return shape.halfHeight + shape.radius;
  const { x, y } = halfExtents(shape, 0);
  return shape.kind === "box2d" ? Math.hypot(x, y) : x;
}

/** How far before a contact its normal is measured (half a centimetre). */
const BEFORE_CONTACT = 0.005 * UNITS_PER_METRE;

type Chain = BodyColliderShape & { kind: "chain" };

/** The bounding boxes (left, bottom, right, top) of runs of `size` edges of a chain: a query skips the runs far from it. */
type ChainRuns = { size: number; boxes: Float64Array };
const chainRuns = new WeakMap<Chain["points"], ChainRuns>();

function runsOf(points: Chain["points"], edges: number): ChainRuns {
  let runs = chainRuns.get(points);
  if (runs) return runs;
  const size = Math.max(1, Math.ceil(Math.sqrt(edges))), boxes = new Float64Array(Math.ceil(edges / size) * 4);
  for (let run = 0; run < boxes.length; run += 4) {
    let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
    const first = (run / 4) * size, last = Math.min(first + size, edges);
    for (let i = first; i <= last; i++) {
      const { x, y } = points[i % points.length]!;
      left = Math.min(left, x);
      bottom = Math.min(bottom, y);
      right = Math.max(right, x);
      top = Math.max(top, y);
    }
    boxes.set([left, bottom, right, top], run);
  }
  chainRuns.set(points, (runs = { size, boxes }));
  return runs;
}

/**
 * Answers `CharacterSolver`'s queries on a Rapier world, without Rapier's own character controller: that one casts at
 * the skin distance (`targetDistance`), where Rapier reports arbitrary normals and stops short. Casts here stop at
 * contact, and the solver keeps the skin. No query moves the character's body.
 */
export class RapierCharacterQueries implements CharacterQueries {
  readonly surfaces: CharacterSurface[] = [];
  readonly capsule = newCapsule();
  private readonly world: RapierCharacterWorld;
  private readonly round: RapierRoundShapes;
  private readonly contact: ShapeContact;
  private readonly candidates: RapierCharacterCollider[] = [];
  private readonly collect = (collider: RapierCharacterCollider): boolean => {
    this.candidates.push(collider);
    return true;
  };
  /** The convex colliders the last `near` met, and where each was nearest. */
  private readonly met: number[] = [];
  private readonly faces: CharacterFace[] = [];
  /** The body behind each of `surfaces`. */
  private readonly bodies: Array<RapierCharacterBody | null> = [];
  /** Colliders the current sweep looks behind, and the chains it answers itself. */
  private readonly passed: number[] = [];
  private readonly chains: RapierCharacterCollider[] = [];
  private readonly inTheWay = (collider: RapierCharacterCollider): boolean => {
    if (this.passed.includes(collider.handle)) return false;
    const desc = this.obstacle(collider);
    if (desc?.shape.kind !== "chain" || this.halfCore < 0) return desc !== null;
    if (!this.chains.includes(collider)) this.chains.push(collider);
    return false;
  };
  /** The edges of a chain near the character, by the index of their first point. */
  private readonly edges: number[] = [];
  /** The nearest point of the edge last measured, and the way from there to the character's core. */
  private readonly nearest = { square: 0, dx: 0, dy: 0, x: 0, y: 0 };
  /** The corners of the parallelogram an edge and the character's core span. */
  private readonly corners = new Float64Array(8);
  /** The character in the frame of the chain it is near: its centre, half its core, and how the chain is turned. */
  private readonly local = { x: 0, y: 0, ax: 0, ay: 0, c: 1, s: 0 };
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
  /** Whether a kinematic ground carries the character by its speed. */
  private carries = true;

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
    collider: RapierCharacterCollider, shape: BodyColliderShape, body: RapierCharacterBody, rotation: number, dt: number, carries: boolean,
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
    // Movement only ever moves a round shape; of any other this holds the place alone.
    const { capsule } = this, length = Math.max(0, this.halfCore);
    capsule.x = this.offset.x;
    capsule.y = this.offset.y;
    capsule.ax = -Math.sin(this.angle) * length;
    capsule.ay = Math.cos(this.angle) * length;
    capsule.radius = 2 * this.inset;
    this.obstacle = obstacle;
    this.dt = dt;
    this.carries = carries;
  }

  /** Dynamic bodies are left out: they only stop a character's casts, and never push it. */
  near(x: number, y: number, _z: number, reach: number): number {
    const { candidates, contact, inset } = this;
    const at = { x: x + this.offset.x, y: y + this.offset.y };
    candidates.length = this.met.length = 0;
    this.world.collidersWithAabbIntersectingAabb(at, { x: this.half.x + reach, y: this.half.y + reach }, this.collect);
    let count = 0;
    for (const collider of candidates) {
      const desc = this.obstacle(collider);
      const body = desc && collider.parent();
      if (!desc || body?.isDynamic()) continue;
      if (desc.shape.kind === "chain" && this.halfCore >= 0) count = this.nearChain(count, collider, desc.shape, at, reach);
      else if (collider.contactShape(this.core, at, this.angle, reach + inset, contact)) {
        const { normal1: normal, point1: point } = contact;
        this.keep(count++, normal, contact.distance - inset, collider, point);
        if (desc.shape.kind === "chain") continue;
        const face = (this.faces[this.met.length] ??= { nx: 0, ny: 0, nz: 0, px: 0, py: 0, pz: 0 });
        face.nx = normal.x;
        face.ny = normal.y;
        face.px = point.x;
        face.py = point.y;
        this.met.push(collider.handle);
      }
    }
    return count;
  }

  /**
   * Enters the frame of a chain, and fills `edges` with the edges within `reach` of the character on its way by
   * (dx, dy) in that frame. Chains are measured here, edge by edge: Rapier only reports the nearest, and a character
   * stands in the corners between them.
   */
  private approach(collider: RapierCharacterCollider, { points, loop }: Chain, at: Point, reach: number, move?: Point): void {
    const { local, edges } = this;
    const origin = collider.translation(), turn = collider.rotation();
    const c = local.c = Math.cos(turn), s = local.s = Math.sin(turn);
    const x = local.x = c * (at.x - origin.x) + s * (at.y - origin.y), y = local.y = c * (at.y - origin.y) - s * (at.x - origin.x);
    const ax = local.ax = -Math.sin(this.angle - turn) * this.halfCore, ay = local.ay = Math.cos(this.angle - turn) * this.halfCore;
    const dx = move ? c * move.x + s * move.y : 0, dy = move ? c * move.y - s * move.x : 0;
    const wide = Math.abs(ax) + reach, tall = Math.abs(ay) + reach;
    const left = x + Math.min(0, dx) - wide, right = x + Math.max(0, dx) + wide;
    const bottom = y + Math.min(0, dy) - tall, top = y + Math.max(0, dy) + tall;
    edges.length = 0;
    const count = loop ? points.length : points.length - 1;
    const { size, boxes } = runsOf(points, count);
    for (let run = 0; run < boxes.length; run += 4) {
      if (boxes[run]! > right || boxes[run + 1]! > top || boxes[run + 2]! < left || boxes[run + 3]! < bottom) continue;
      const first = (run / 4) * size, last = Math.min(first + size, count);
      for (let i = first; i < last; i++) {
        const p = points[i]!, q = points[(i + 1) % points.length]!;
        if ((p.x < left && q.x < left) || (p.x > right && q.x > right) || (p.y < bottom && q.y < bottom) || (p.y > top && q.y > top)) continue;
        edges.push(i);
      }
    }
  }

  /** The nearest point of an edge to the character at (x, y): fills `nearest` with it and the way from there. */
  private measure(p: Point, q: Point, x: number, y: number): number {
    const { nearest, local: { ax, ay } } = this;
    nearest.square = Infinity;
    // Two segments that do not cross are nearest at an end of one of them.
    for (let end = 0; end < 4; end++) {
      let coreX: number, coreY: number, edgeX: number, edgeY: number;
      if (end < 2) {
        coreX = end ? x + ax : x - ax;
        coreY = end ? y + ay : y - ay;
        const t = along(p.x, p.y, q.x, q.y, coreX, coreY);
        edgeX = p.x + (q.x - p.x) * t;
        edgeY = p.y + (q.y - p.y) * t;
      } else {
        edgeX = end === 2 ? p.x : q.x;
        edgeY = end === 2 ? p.y : q.y;
        const t = along(x - ax, y - ay, x + ax, y + ay, edgeX, edgeY) * 2 - 1;
        coreX = x + ax * t;
        coreY = y + ay * t;
      }
      const dx = coreX - edgeX, dy = coreY - edgeY, square = dx * dx + dy * dy;
      if (square >= nearest.square || square === 0) continue;
      nearest.square = square;
      nearest.dx = dx;
      nearest.dy = dy;
      nearest.x = edgeX;
      nearest.y = edgeY;
    }
    return Math.sqrt(nearest.square);
  }

  private nearChain(count: number, collider: RapierCharacterCollider, shape: Chain, at: Point, reach: number): number {
    const radius = this.inset * 2;
    this.approach(collider, shape, at, reach + radius);
    for (const i of this.edges) {
      const distance = this.measure(shape.points[i]!, shape.points[(i + 1) % shape.points.length]!, this.local.x, this.local.y);
      if (distance < reach + radius) this.keepLocal(count++, collider, distance - radius, distance);
    }
    return count;
  }

  /**
   * What the character meets on each edge of a chain, but not what `known` says the move keeps clear of. Moving a capsule against an edge is moving a point against the
   * parallelogram that the edge and the capsule's core span, `radius` wide all around.
   */
  private sweepChain(
    count: number, collider: RapierCharacterCollider, shape: Chain, at: Point, move: Point, length: number, known?: CharacterKnows,
  ): number {
    const radius = this.inset * 2, { local, nearest, corners } = this;
    this.approach(collider, shape, at, radius, move);
    const { x, y, ax, ay, c, s } = local;
    const ux = (c * move.x + s * move.y) / length, uy = (c * move.y - s * move.x) / length;
    for (const i of this.edges) {
      const p = shape.points[i]!, q = shape.points[(i + 1) % shape.points.length]!;
      let travel = length;
      if (this.measure(p, q, x, y) <= radius) travel = 0;
      else {
        corners[0] = p.x - ax - x;
        corners[1] = p.y - ay - y;
        corners[2] = q.x - ax - x;
        corners[3] = q.y - ay - y;
        corners[4] = q.x + ax - x;
        corners[5] = q.y + ay - y;
        corners[6] = p.x + ax - x;
        corners[7] = p.y + ay - y;
        for (let k = 0; k < 8; k += 2) {
          const fromX = corners[k]!, fromY = corners[k + 1]!;
          const sideX = corners[(k + 2) % 8]! - fromX, sideY = corners[(k + 3) % 8]! - fromY, span = Math.hypot(sideX, sideY);
          // The round corner, then the side to the next one.
          const ahead = fromX * ux + fromY * uy, aside = fromX * uy - fromY * ux;
          if (ahead > 0 && Math.abs(aside) < radius) {
            const t = ahead - Math.sqrt(radius * radius - aside * aside);
            if (t >= 0) travel = Math.min(travel, t);
          }
          if (span === 0) continue;
          const turn = fromX * sideY - fromY * sideX > 0 ? 1 / span : -1 / span;
          const nx = -sideY * turn, ny = sideX * turn, into = -(ux * nx + uy * ny);
          const t = (-(fromX * nx + fromY * ny) - radius) / into;
          const reached = ((ux * t - fromX) * sideX + (uy * t - fromY) * sideY) / span;
          if (into > 0 && t >= 0 && reached >= 0 && reached <= span) travel = Math.min(travel, t);
        }
        if (travel === length) continue;
        this.measure(p, q, x + ux * travel, y + uy * travel);
      }
      if (-(ux * nearest.dx + uy * nearest.dy) <= 0) continue;
      this.keepLocal(count, collider, travel, Math.sqrt(nearest.square));
      if (!known?.(this.surfaces[count]!)) count++;
    }
    return count;
  }

  /** Keeps the edge last measured, `length` the way to it, in world space. */
  private keepLocal(index: number, collider: RapierCharacterCollider, distance: number, length: number): void {
    const { nearest: { x, y, dx, dy }, local: { c, s } } = this;
    const origin = collider.translation();
    this.keep(index, { x: (c * dx - s * dy) / length, y: (s * dx + c * dy) / length }, distance, collider,
      { x: origin.x + c * x - s * y, y: origin.y + s * x + c * y });
  }

  /**
   * Rapier returns one hit per cast, so each surface behind it takes another. A cast leaves out what the move does not
   * go into: Rapier can report a very long collider that the shape moves along as touched at the start. It also leaves
   * out what `known` says the move keeps clear of, also by where `near` found the collider: a cast from next to contact
   * returns any normal and point. Both pass over a whole collider, which no convex one hides anything of; chains are
   * answered edge by edge.
   */
  sweep(
    x: number, y: number, _z: number, dx: number, dy: number, _dz: number, floor = -1,
    known?: CharacterKnows,
  ): number {
    const { passed, chains } = this;
    const length = Math.hypot(dx, dy), at = { x: x + this.offset.x, y: y + this.offset.y }, move = { x: dx, y: dy };
    passed.length = chains.length = 0;
    let count = 0;
    for (;;) {
      const hit = this.world.castShape(
        at, this.angle, move, this.shape, 0, 1, false, undefined, undefined, undefined, undefined, this.inTheWay,
      );
      if (!hit) break;
      const { collider } = hit, travel = hit.time_of_impact * length;
      const convex = this.halfCore >= 0 || this.obstacle(collider)?.shape.kind !== "chain";
      let { normal1: normal, witness1: point } = hit;
      if (!convex) {
        // A flat side that comes down on a corner of a chain gets any normal. Just before that it is nearest to the edge
        // it comes down on, if nothing else is nearer.
        const before = Math.min(BEFORE_CONTACT, travel);
        const at1 = { x: at.x + (dx * (travel - before)) / length, y: at.y + (dy * (travel - before)) / length };
        const near = collider.contactShape(this.shape, at1, this.angle, BEFORE_CONTACT, this.contact);
        const reach = near ? -(near.normal1.x * dx + near.normal1.y * dy) * (before / length) : 0;
        if (near && reach > 0 && Math.abs(near.distance - reach) < BEFORE_CONTACT / 10) ({ normal1: normal, point1: point } = near);
      }
      if (-(normal.x * dx + normal.y * dy) > GRAZING * length) {
        this.keep(count, normal, travel, collider, point);
        const face = this.faces[this.met.indexOf(collider.handle)];
        if (!convex || !(known?.(this.surfaces[count]!) || (face && known?.(face, true)))) {
          count++;
          if (normal.y >= floor) break;
        }
      }
      passed.push(hit.collider.handle);
    }
    for (const chain of chains) count = this.sweepChain(count, chain, this.obstacle(chain)!.shape as Chain, at, move, length, known);
    return count;
  }

  carry(index: number, out: Vec3): void {
    const body = this.bodies[index];
    out.x = this.carries && body?.isKinematic() ? (body.linvel().x - body.angvel() * (this.surfaces[index]!.py - body.worldCom().y)) * this.dt : 0;
  }

  private keep(index: number, normal: Point, distance: number, collider: RapierCharacterCollider, point: Point): void {
    const body = collider.parent();
    const surface = (this.surfaces[index] ??= { nx: 0, ny: 0, nz: 0, px: 0, py: 0, pz: 0, distance: 0, dynamic: false, body: null, shape: null });
    surface.nx = normal.x;
    surface.ny = normal.y;
    surface.px = point.x;
    surface.py = point.y;
    surface.distance = distance;
    surface.dynamic = body?.isDynamic() === true;
    surface.body = this.obstacle(collider)?.bodyId ?? null;
    surface.shape = collider.handle;
    this.bodies[index] = body;
  }
}

/** Where on the segment from (px, py) to (qx, qy) the point (x, y) is nearest, from 0 to 1. */
function along(px: number, py: number, qx: number, qy: number, x: number, y: number): number {
  const dx = qx - px, dy = qy - py, square = dx * dx + dy * dy;
  return square > 0 ? Math.max(0, Math.min(1, ((x - px) * dx + (y - py) * dy) / square)) : 0;
}
