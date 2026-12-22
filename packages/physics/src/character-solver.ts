import { UNITS_PER_METRE } from "@haptic/core";
import type { Vec3 } from "./types";

/** A surface a character query met: its unit normal, facing the character, and how far away it is. */
export type CharacterSurface = {
  nx: number;
  ny: number;
  nz: number;
  /** `near`: separation along the normal, negative inside. `sweep`: how far the capsule travels until it touches. */
  distance: number;
  /** On a dynamic body, which gives way: it stops a sweep, but never bounds a move from the start. */
  dynamic: boolean;
};

/** The native queries behind a character's moves. Each answer lives in `surfaces` until the next query. */
export interface CharacterQueries {
  readonly surfaces: readonly CharacterSurface[];
  /** The surfaces within `reach` of the capsule at (x, y, z); returns how many. */
  near(x: number, y: number, z: number, reach: number): number;
  /**
   * What the capsule meets on its way along a displacement, in any order; returns how many. Always the first surface,
   * and with `floor` also those behind it, up to the first with at least that upward normal.
   */
  sweep(x: number, y: number, z: number, dx: number, dy: number, dz: number, floor?: number): number;
  /** The character presses on surface `index` of the last query, `distance` away along its normal. */
  touch?(index: number, distance: number): void;
  /** Fills `out` with how far surface `index` of the last query carries what stands on it this step. */
  carry?(index: number, out: Vec3): void;
}

export type CharacterLimits = {
  /** Gap the character keeps to every surface. */
  skin: number;
  /** The least upward normal of ground no steeper than Max Slope Angle. */
  maxSlopeCosine: number;
  /** How far a character on the ground comes down to stay on it. */
  snap: number;
  free: boolean;
  /** How far past its end a move off the ground looks for surfaces, to stop at the skin of one instead of inside it. */
  lookahead: number;
};

/** What a character remembers between moves. */
export type CharacterFooting = {
  /** Whether the last move ended on walkable ground. */
  grounded: boolean;
  /** Normal of that ground; read only while `grounded`. */
  ground: Vec3;
};

/** Casts per move; each one that meets a surface turns what is left of the move along it. */
const MAX_CASTS = 6;
/** Times a move looks around itself again after a push. */
const MAX_PUSHES = 3;
/** Pushes worked out from one look around; from the fourth on they shrink. */
const PUSH_ROUNDS = 16;
/** Surfaces a move is held by at once: those near it at the start and one per cast. */
const MAX_PLANES = 16;
/** Lengths below this are no motion (a micrometre). */
const MOVE_EPS = 1e-6 * UNITS_PER_METRE;
/** A move this close to parallel with a surface does not go into it (the share of its length that does). */
export const GRAZING = 1e-4;
/**
 * Shares of the skin: pushes and settling shorter than the slop are skipped, so a character at rest is still; surfaces
 * within the margin beyond it hold a move.
 */
const PUSH_SLOP = 0.01;
const CONTACT_MARGIN = 0.1;
/** Share of the skin a character keeps where it has to use the rest up: a gap hardly wider than itself. */
const SQUEEZED = 0.05;
/** Two surfaces face each other when their normals' cosine is below this. */
const FACING = -0.8;
/** How far below its skin a character in the air looks for ground (5 mm). */
const SUPPORT_REACH = 0.005 * UNITS_PER_METRE;
/** Surface normals with less Y than this belong to upright walls and ceilings. */
const UPRIGHT_NORMAL_Y = 1e-3;
/** A surface whose normal points down more than this is a ceiling, which lowers a move instead of stopping it. */
const CEILING_NORMAL_Y = -Math.SQRT1_2;
/** Steep surfaces that would have to press harder than this for each unit of weight do not hold a character: upright walls. */
const MAX_WEDGE_PRESS = 12;
/** Slack for a contact's normal, which is less exact than a cast's: such a surface is left to the casts. */
const CONTACT_COSINE_SLACK = 0.02;
/** How many skins past its end a move on the ground looks for walls, which covers one met at up to 60° from head-on. */
const LOOKAHEAD_SKINS = 2;
/** The least slope cosine the ground cast reaches for: a skin on steeper ground is longer than the cast. */
const MIN_GROUND_CAST_COSINE = 0.05;

/** Adds a surface to a list of planes, a normal and a distance each; returns how many it holds. */
function keep(planes: Float64Array, count: number, surface: CharacterSurface, distance: number): number {
  if (count === MAX_PLANES) return count;
  planes[count * 4] = surface.nx;
  planes[count * 4 + 1] = surface.ny;
  planes[count * 4 + 2] = surface.nz;
  planes[count * 4 + 3] = distance;
  return count + 1;
}

/** Updates the distances of a list of planes to a capsule that moved. */
function shiftPlanes(p: Float64Array, count: number, dx: number, dy: number, dz: number): void {
  for (let i = 0; i < count * 4; i += 4) p[i + 3]! += p[i]! * dx + p[i + 1]! * dy + p[i + 2]! * dz;
}

/**
 * Moves a character against its surroundings, for every native backend: depenetration, collide-and-slide, slope
 * limits and ground snapping (the rules are on `PhysicsBackend.moveCharacter`). In 2D every Z stays zero.
 *
 * On the ground a move is horizontal, and its height follows from the ground. The surfaces around it bound the
 * horizontal part only (`along`), so ground never takes speed. In the air and in free movement a move is clipped by
 * each surface it meets, and by the crease of two (`clip`).
 */
export class CharacterSolver {
  /** Where the last move ended. */
  x = 0;
  y = 0;
  z = 0;
  /** The character's own displacement: without depenetration pushes and moving ground. Free movement counts pushes. */
  readonly own: Vec3 = { x: 0, y: 0, z: 0 };
  grounded = false;

  private queries!: CharacterQueries;
  private limits!: CharacterLimits;
  private ground!: Vec3;
  /** Surfaces that bound the move: a normal and the distance to it, each. */
  private readonly planes = new Float64Array(MAX_PLANES * 4);
  private planeCount = 0;
  /** What the planes leave a horizontal move: a direction (x, z) and the room against it, each. */
  private readonly bounds = new Float64Array(MAX_PLANES * 3);
  /** The ground it touches at the start, likewise. */
  private readonly floors = new Float64Array(MAX_PLANES * 4);
  private floorCount = 0;
  /** How far surfaces pushed the capsule out in all, and whether any but the ground did. */
  private readonly pushed: Vec3 = { x: 0, y: 0, z: 0 };
  private shoved = false;
  /** What is left of the move. */
  private dx = 0;
  private dy = 0;
  private dz = 0;
  /** The move is horizontal along `ground`. */
  private following = false;
  /** `ground` was met where the capsule now is, `floor` away from it. */
  private held = false;
  private floor = 0;
  /** The gap the move keeps to walls: the skin, or less of it between two that face each other. */
  private rest = 0;
  private touchedGround = false;
  private endedOnGround = false;
  private readonly carried: Vec3 = { x: 0, y: 0, z: 0 };

  move(queries: CharacterQueries, limits: CharacterLimits, footing: CharacterFooting, start: Vec3, translation: Vec3): void {
    const { skin, free, maxSlopeCosine, snap } = limits;
    const ground = footing.ground;
    this.queries = queries;
    this.limits = limits;
    this.ground = ground;
    this.x = start.x;
    this.y = start.y;
    this.z = start.z;
    this.planeCount = this.floorCount = 0;
    this.grounded = this.endedOnGround = this.shoved = false;
    this.pushed.x = this.pushed.y = this.pushed.z = this.carried.x = this.carried.z = 0;
    this.dx = Number.isFinite(translation.x) ? translation.x : 0;
    const fall = this.dy = Number.isFinite(translation.y) ? translation.y : 0;
    this.dz = Number.isFinite(translation.z) ? translation.z : 0;

    const near = this.separate();
    const startX = free ? start.x : this.x, startY = free ? start.y : this.y, startZ = free ? start.z : this.z;

    // A walk is a move that does not rise. It starts on the ground when the last one ended there, or when it touches it.
    const walking = !free && this.dy <= 0;
    // Of the ground it touches it follows the one that climbs most its way, since it has to stay above all of it.
    this.following = walking && footing.grounded;
    this.floor = this.rest = skin;
    let climb = this.following ? this.rise(ground.x, ground.y, ground.z) : -Infinity;
    for (let i = 0; !free && i < near; i++) {
      const surface = queries.surfaces[i]!;
      const { nx, ny, nz, distance } = surface;
      if (ny >= maxSlopeCosine) {
        const rise = this.rise(nx, ny, nz) - Math.max(0, distance - skin) / ny;
        if (rise > climb && (walking || rise > this.dy)) {
          this.stand(surface);
          climb = rise;
        }
        queries.carry?.(i, this.carried);
        this.floor = Math.min(this.floor, distance);
        this.floorCount = keep(this.floors, this.floorCount, surface, distance);
      } else if (!surface.dynamic && ny < maxSlopeCosine - CONTACT_COSINE_SLACK) this.bound(surface, distance);
    }
    // A rising move that touches ground climbing faster than it does has landed on it. Steep surfaces that hold the
    // character between them are where it stands too. Neither leaves anything to come down to.
    this.touchedGround = walking ? this.floorCount === 0 && this.wedge() : this.following;
    const standing = this.following && !this.touchedGround;
    this.held = this.following;
    if (this.following) this.along(standing ? fall : 0);
    else for (let i = 0; i < this.planeCount; i++) this.clip(i, walking);
    this.slide(walking);

    if (this.touchedGround) this.grounded = true;
    if (walking) this.settle(standing ? snap + Math.max(0, this.y - startY) : 0, startX, startZ);
    // Walking off an edge starts level: without ground there, what it came down along the slope before it is undone.
    if (standing && !this.grounded) this.lift(startY + fall - this.y);
    this.measure(startX, startY, startZ);
    // Leaving the ground turns neither the climb nor the fall of the slope it followed into a launch or a drop.
    if (walking && !this.grounded) this.own.y = Math.min(0, Math.max(fall, this.own.y));
    footing.grounded = this.grounded;

    if (this.grounded && (this.carried.x !== 0 || this.carried.z !== 0)) {
      this.dx = this.carried.x;
      this.dz = this.carried.z;
      this.following = this.held = true;
      this.along(0);
      this.slide(true);
    }
  }

  /**
   * Pushes the capsule out of what it is inside or closer to than its skin, the deepest overlap first. Where surfaces
   * leave too little room, the pushes shrink until it is as far from one as from the other. Returns how many
   * surfaces are near, their distances as the pushes leave them.
   */
  private separate(): number {
    const { skin, free, maxSlopeCosine } = this.limits;
    const { queries } = this;
    const surfaces = queries.surfaces as CharacterSurface[];
    for (let pass = 0; ; pass++) {
      const near = queries.near(this.x, this.y, this.z, skin * (1 + CONTACT_MARGIN));
      if (pass === 0) for (let i = 0; i < near; i++) queries.touch?.(i, surfaces[i]!.distance);
      let pushed = false;
      for (let round = 0; round < PUSH_ROUNDS; round++) {
        let deepest = 0;
        for (let i = 1; i < near; i++) if (surfaces[i]!.distance < surfaces[deepest]!.distance) deepest = i;
        const overlap = near > 0 ? skin - surfaces[deepest]!.distance : 0;
        if (overlap <= skin * PUSH_SLOP) break;
        const { nx, ny, nz } = surfaces[deepest]!;
        const push = overlap / Math.max(1, round - 2);
        pushed = true;
        this.x += nx * push;
        this.y += ny * push;
        this.z += nz * push;
        for (let i = 0; i < near; i++) {
          const surface = surfaces[i]!;
          surface.distance += push * (nx * surface.nx + ny * surface.ny + nz * surface.nz);
        }
        this.pushed.x += nx * push;
        this.pushed.y += ny * push;
        this.pushed.z += nz * push;
        this.shoved ||= !free && ny < maxSlopeCosine;
      }
      if (!pushed || pass + 1 >= MAX_PUSHES) return near;
    }
  }

  /** From here on the move follows this surface. */
  private stand(surface: CharacterSurface): void {
    this.ground.x = surface.nx;
    this.ground.y = surface.ny;
    this.ground.z = surface.nz;
    this.following = true;
  }

  /**
   * Whether two surfaces too steep to walk on hold the character between them, as a notch or the edges of a narrow gap
   * do. They act as ground with the slope of the crease they form.
   */
  private wedge(): boolean {
    const p = this.planes;
    for (let i = 0; i < this.planeCount * 4; i += 4) {
      for (let j = 0; j < i; j += 4) {
        const cx = p[i + 1]! * p[j + 2]! - p[i + 2]! * p[j + 1]!, cy = p[i + 2]! * p[j]! - p[i]! * p[j + 2]!;
        const cz = p[i]! * p[j + 1]! - p[i + 1]! * p[j]!, square = cx * cx + cy * cy + cz * cz;
        const cosine = p[i]! * p[j]! + p[i + 1]! * p[j + 1]! + p[i + 2]! * p[j + 2]!;
        // How much of its normal each one adds to push straight up, less what slides along the crease.
        const a = (p[i + 1]! - cosine * p[j + 1]!) / square, b = (p[j + 1]! - cosine * p[i + 1]!) / square;
        if (!(a >= 0 && b >= 0 && a + b <= MAX_WEDGE_PRESS)) continue;
        const y = Math.sqrt(a * p[i + 1]! + b * p[j + 1]!);
        if (y < this.limits.maxSlopeCosine) continue;
        this.ground.x = (a * p[i]! + b * p[j]!) / y;
        this.ground.y = y;
        this.ground.z = (a * p[i + 2]! + b * p[j + 2]!) / y;
        return this.following = true;
      }
    }
    return false;
  }

  /** The height that ground with this normal gains over the horizontal part of the move. */
  private rise(nx: number, ny: number, nz: number): number {
    return -(nx * this.dx + nz * this.dz) / ny;
  }

  /** From here on the move is held by this surface, `distance` away. */
  private bound(surface: CharacterSurface, distance: number): void {
    this.planeCount = keep(this.planes, this.planeCount, surface, distance);
  }

  private shift(dx: number, dy: number, dz: number): void {
    this.x += dx;
    this.y += dy;
    this.z += dz;
    shiftPlanes(this.planes, this.planeCount, dx, dy, dz);
    shiftPlanes(this.floors, this.floorCount, dx, dy, dz);
  }

  /** Casts what is left of the move, and turns the rest along each surface it meets. */
  private slide(walking: boolean): void {
    const { skin, free, lookahead, maxSlopeCosine } = this.limits;
    const { surfaces } = this.queries;
    for (let cast = 0; cast < MAX_CASTS; cast++) {
      const length = Math.hypot(this.dx, this.dy, this.dz);
      if (length <= MOVE_EPS) return;
      // On the ground the move looks past its end for walls, so it stops at the skin of one instead of inside it.
      const scale = (length + (this.following ? skin * LOOKAHEAD_SKINS : lookahead)) / length;
      const count = this.queries.sweep(this.x, this.y, this.z, this.dx * scale, this.dy * scale, this.dz * scale);
      // Two kinds of surface just past the end stop nothing: ground, on which `settle` puts the capsule, and dynamic bodies.
      let first = -1, into = 0;
      for (let i = 0; i < count; i++) {
        const { nx, ny, nz, distance, dynamic } = surfaces[i]!;
        const approach = -(this.dx * nx + this.dy * ny + this.dz * nz) / length;
        if (approach <= GRAZING || (first >= 0 && distance >= surfaces[first]!.distance)) continue;
        if (distance > length && ((!free && ny >= maxSlopeCosine) || dynamic)) continue;
        first = i;
        into = approach;
      }
      const surface = first < 0 ? null : surfaces[first]!;
      const backoff = (this.following && surface && surface.ny < CEILING_NORMAL_Y ? skin * SQUEEZED : this.rest) / into;
      if (!surface || (surface.distance > length && surface.distance - backoff >= length)) {
        if (Math.hypot(this.dx, this.dz) > MOVE_EPS) this.endedOnGround = false;
        this.shift(this.dx, this.dy, this.dz);
        return;
      }
      this.queries.touch?.(first, surface.distance * into);

      const advance = Math.max(0, surface.distance - backoff);
      const left = Math.max(0, length - advance) / length;
      this.shift(this.dx * (advance / length), this.dy * (advance / length), this.dz * (advance / length));
      const dx = this.dx *= left, dy = this.dy *= left, dz = this.dz *= left;
      const gap = (surface.distance - advance) * into;
      const ground = !free && surface.ny >= maxSlopeCosine;
      if (advance > MOVE_EPS) this.held = false;
      if (ground) {
        this.stand(surface);
        this.floor = gap;
        this.held = this.touchedGround = true;
        this.queries.carry?.(first, this.carried);
      } else this.bound(surface, gap);
      if (this.following) this.along(0);
      else if (!this.clip(this.planeCount - 1, walking)) return;
      this.endedOnGround = ground && Math.hypot(this.dx, this.dz) <= MOVE_EPS;
      // Falling onto a slope too steep to walk on: the surface stops the move without turning it.
      if (advance <= MOVE_EPS && Math.hypot(this.dx - dx, this.dy - dy, this.dz - dz) <= MOVE_EPS) return;
    }
  }

  /**
   * Turns what is left of the move along the ground: the horizontal part stays whole except where surfaces stop it,
   * and the height follows, `fall` below the surface so the move also comes down onto it. A ceiling lowers the move into
   * the skin above the floor before it stops it.
   */
  private along(fall: number): void {
    const { ground, planes: p } = this;
    const { skin } = this.limits;
    if (!this.confine(skin)) this.confine(skin * SQUEEZED);
    let height = this.rise(ground.x, ground.y, ground.z);
    // At rest on ground it touches, it has nothing to come down onto.
    if (this.floorCount === 0 || Math.hypot(this.dx, this.dz) > MOVE_EPS) height += fall;
    for (let i = 0; i < this.planeCount * 4; i += 4) {
      const ny = p[i + 1]!;
      if (ny < 0) height = Math.min(height, -(p[i]! * this.dx + p[i + 2]! * this.dz + Math.max(0, p[i + 3]! - skin * SQUEEZED)) / ny);
    }
    this.dy = height;
  }

  /**
   * The horizontal displacement nearest to what is left that no plane stops, `rest` away from each. Height follows
   * the ground, so a plane (n, distance) bounds the horizontal part by (n.xz - n.y * ground.xz / ground.y). False, with
   * the move unchanged, when two surfaces that face each other stop it: they may let it through with less of the skin.
   */
  private confine(rest: number): boolean {
    const { ground, planes: p, bounds: b, dx, dz } = this;
    const { skin } = this.limits;
    this.rest = rest;
    // Under a ceiling the skin is used up here and, by going down, at the floor.
    const spare = Math.max(0, (this.held ? this.floor : skin) - skin * SQUEEZED);
    let count = 0;
    for (let i = 0; i < this.planeCount * 4; i += 4) {
      const ny = p[i + 1]!, ceiling = ny < CEILING_NORMAL_Y;
      if (ceiling && !this.held) continue;
      b[count] = p[i]! - (ny * ground.x) / ground.y;
      b[count + 1] = p[i + 2]! - (ny * ground.z) / ground.y;
      b[count + 2] = Math.max(0, p[i + 3]! - (ceiling ? skin * SQUEEZED : rest) + (ny < 0 ? -ny * spare : 0));
      count += 3;
    }
    if (this.fits(count, dx, dz)) return true;
    let bestX = 0, bestZ = 0, best = Infinity;
    for (let i = 0; i < count; i += 3) {
      const ax = b[i]!, az = b[i + 1]!, square = ax * ax + az * az;
      const past = ax * dx + az * dz + b[i + 2]!;
      if (square < 1e-8 || past >= -MOVE_EPS) continue;
      const x = dx - (ax * past) / square, z = dz - (az * past) / square, distance = (past * past) / square;
      if (distance >= best || !this.fits(count, x, z)) continue;
      best = distance;
      bestX = x;
      bestZ = z;
    }
    // No single surface: the corner of two.
    if (best < Infinity) count = 0;
    for (let i = 0; i < count; i += 3) {
      const ax = b[i]!, az = b[i + 1]!, a = b[i + 2]!;
      for (let j = 0; j < i; j += 3) {
        const cx = b[j]!, cz = b[j + 1]!, c = b[j + 2]!;
        if (rest === skin && ax * cx + az * cz < FACING * Math.hypot(ax, az) * Math.hypot(cx, cz)) return false;
        const cross = ax * cz - az * cx;
        if (Math.abs(cross) < 1e-6) continue;
        const x = (az * c - cz * a) / cross, z = (cx * a - ax * c) / cross, distance = (x - dx) ** 2 + (z - dz) ** 2;
        if (distance >= best || !this.fits(count, x, z)) continue;
        best = distance;
        bestX = x;
        bestZ = z;
      }
    }
    this.dx = bestX;
    this.dz = bestZ;
    return true;
  }

  /** Whether a horizontal displacement stays within the first `count` numbers of `bounds`. */
  private fits(count: number, x: number, z: number): boolean {
    const b = this.bounds;
    for (let i = 0; i < count; i += 3) if (b[i]! * x + b[i + 1]! * z + b[i + 2]! < -MOVE_EPS) return false;
    return true;
  }

  /**
   * Takes out of the move what goes into plane `index`, along the crease with an earlier plane where it would go into
   * that one instead. False when a third surface stops it for good. Unless it rises, a move never climbs a slope too
   * steep to walk on, which stops it like an upright wall.
   */
  private clip(index: number, walking: boolean): boolean {
    const p = this.planes;
    const at = index * 4;
    if (walking && p[at + 1]! > 0) {
      const horizontal = Math.hypot(p[at]!, p[at + 2]!);
      if (horizontal > 1e-5) {
        p[at]! /= horizontal;
        p[at + 1] = 0;
        p[at + 2]! /= horizontal;
      }
    }
    const nx = p[at]!, ny = p[at + 1]!, nz = p[at + 2]!;
    const into = this.dx * nx + this.dy * ny + this.dz * nz;
    if (into >= 0) return true;
    this.dx -= nx * into;
    this.dy -= ny * into;
    this.dz -= nz * into;
    for (let i = 0; i < at; i += 4) {
      if (this.dx * p[i]! + this.dy * p[i + 1]! + this.dz * p[i + 2]! >= -MOVE_EPS) continue;
      const cx = p[i + 1]! * nz - p[i + 2]! * ny, cy = p[i + 2]! * nx - p[i]! * nz, cz = p[i]! * ny - p[i + 1]! * nx;
      const square = cx * cx + cy * cy + cz * cz;
      const along = square > 1e-10 ? (this.dx * cx + this.dy * cy + this.dz * cz) / square : 0;
      this.dx = cx * along;
      this.dy = cy * along;
      this.dz = cz * along;
      for (let k = 0; k < at; k += 4) {
        if (k === i || this.dx * p[k]! + this.dy * p[k + 1]! + this.dz * p[k + 2]! >= -MOVE_EPS) continue;
        this.dx = this.dy = this.dz = 0;
      }
      return along !== 0 && Math.hypot(this.dx, this.dy, this.dz) > 0;
    }
    return true;
  }

  /**
   * Puts the capsule on walkable ground up to `reach` below it, one skin away. A character in the air (`reach` 0) only
   * finds ground it already meets. When the slide stopped on ground with nothing horizontal left, it rests there already.
   */
  private settle(reach: number, startX: number, startZ: number): void {
    const { skin, maxSlopeCosine } = this.limits;
    if (this.touchedGround && (reach <= 0 || this.endedOnGround)) return;
    let drop = Infinity;
    // Within its skin the capsule still touches the ground it started on, which needs no cast.
    if (Math.hypot(this.x - startX, this.z - startZ) <= skin) {
      const p = this.floors;
      for (let i = 0; i < this.floorCount * 4; i += 4) {
        const above = (p[i + 3]! - skin) / p[i + 1]!;
        if (above >= drop) continue;
        drop = above;
        this.ground.x = p[i]!;
        this.ground.y = p[i + 1]!;
        this.ground.z = p[i + 2]!;
      }
    }
    if (drop === Infinity) {
      const maxDrop = Math.max(reach, SUPPORT_REACH);
      const cast = maxDrop + skin / Math.max(maxSlopeCosine, MIN_GROUND_CAST_COSINE);
      const count = this.queries.sweep(this.x, this.y, this.z, 0, -cast, 0, maxSlopeCosine);
      let blocked = Infinity, support = -1;
      for (let i = 0; i < count; i++) {
        const { ny, distance } = this.queries.surfaces[i]!;
        if (ny >= maxSlopeCosine) {
          // The skin is measured along the normal, so on a slope it is longer straight down.
          const above = distance - skin / Math.max(ny, MIN_GROUND_CAST_COSINE);
          if (above < drop) {
            drop = above;
            support = i;
          }
          // Steeper ground stands in the way; walls and ceilings only graze a drop, so hugging one hides no floor.
        } else if (ny > UPRIGHT_NORMAL_Y) blocked = Math.min(blocked, distance);
      }
      if (support < 0 || drop > maxDrop || drop > blocked) return;
      this.queries.touch?.(support, skin);
      this.queries.carry?.(support, this.carried);
      this.stand(this.queries.surfaces[support]!);
    }
    // Under a ceiling the capsule only rises into the skin that is left.
    const p = this.planes;
    for (let i = 0; i < this.planeCount * 4; i += 4) {
      if (p[i + 1]! < 0) drop = Math.max(drop, Math.min(0, Math.max(0, p[i + 3]! - skin) / p[i + 1]!));
    }
    if (Math.abs(drop) > skin * PUSH_SLOP) this.shift(0, -drop, 0);
    this.grounded = true;
  }

  /** Raises the capsule by `height`, or as far as there is room. */
  private lift(height: number): void {
    if (height <= MOVE_EPS) return;
    const { skin } = this.limits;
    const count = this.queries.sweep(this.x, this.y, this.z, 0, height + skin, 0);
    for (let i = 0; i < count; i++) height = Math.min(height, this.queries.surfaces[i]!.distance - skin);
    if (height > 0) this.shift(0, height, 0);
  }

  /**
   * The move from where depenetration left the capsule. A push moves the character without being speed: it only takes
   * back the motion against it, so a character held at a wall reads as still. On the ground that is the horizontal
   * motion, with the height it gained; a push of the ground alone takes back nothing, since `settle` ends the move on it.
   */
  private measure(startX: number, startY: number, startZ: number): void {
    const { own, pushed, ground, following } = this;
    own.x = this.x - startX;
    own.y = this.y - startY;
    own.z = this.z - startZ;
    if (!this.shoved) return;
    const up = following ? 0 : pushed.y;
    const square = pushed.x * pushed.x + up * up + pushed.z * pushed.z;
    const back = Math.min(1, -(own.x * pushed.x + own.y * up + own.z * pushed.z) / square);
    if (!(back > 0)) return;
    const x = pushed.x * back, z = pushed.z * back;
    own.x += x;
    own.y += following ? -(ground.x * x + ground.z * z) / ground.y : up * back;
    own.z += z;
  }
}
