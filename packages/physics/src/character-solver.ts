import { UNITS_PER_METRE } from "@haptic/core";
import { DEFAULT_CHARACTER_GROUND_SNAP, type CharacterControllerDesc, type Vec3 } from "./types";

/** A surface a character query met: its unit normal, facing the character, the point it was met at, and how far away it is. */
export type CharacterSurface = {
  nx: number;
  ny: number;
  nz: number;
  px: number;
  py: number;
  pz: number;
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

/** A plane the character stands on: its normal, and `offset` = normal · any point of it. */
export type CharacterGround = Vec3 & { offset: number };

/** What a character remembers between moves. */
export type CharacterFooting = {
  /** Whether the last move ended on walkable ground. */
  grounded: boolean;
  /** That ground; read only while `grounded`. */
  ground: CharacterGround;
  /** How far the last move climbed along a slope, and how far its ground pushed it up. */
  climb: number;
  raised: number;
};

/** Normals are exact to within this (Havok rounds the points of a mesh), so a slope right at Max Slope Angle is ground. */
const NORMAL_NOISE_DEGREES = 0.5;
/** Distances are exact to a few hundredths of a centimetre, so a character keeps at least this gap (1 mm). */
const MIN_SKIN = 0.001 * UNITS_PER_METRE;

/** What a controller's moves keep to. A free one looks `ahead` skins past its end. */
export function characterLimits(desc: CharacterControllerDesc, ahead = 0): CharacterLimits {
  const skin = Math.max(MIN_SKIN, desc.offset), free = desc.free === true;
  return {
    skin,
    maxSlopeCosine: Math.cos((Math.min(89.9, (desc.maxSlopeAngle ?? 50) + NORMAL_NOISE_DEGREES) * Math.PI) / 180),
    snap: desc.groundSnapDistance ?? DEFAULT_CHARACTER_GROUND_SNAP,
    free,
    lookahead: free ? skin * ahead : 0,
  };
}

/** What a character that has not moved yet stands on: nothing. */
export const newFooting = (): CharacterFooting => ({ grounded: false, ground: { x: 0, y: 1, z: 0, offset: 0 }, climb: 0, raised: 0 });

/** Casts per move; each one that meets a surface turns what is left of the move along it. */
const MAX_CASTS = 6;
/** Times a move looks around itself again after a push. */
const MAX_PUSHES = 3;
/**
 * Pushes worked out from one look around. After the first four, which settle any corner, they shrink, to end between
 * surfaces that leave too little room.
 */
const PUSH_ROUNDS = 16;
const FULL_PUSH_ROUNDS = 4;
/** Surfaces a move is held by at once; past that the farthest one is dropped. */
const MAX_PLANES = 16;
/** Lengths below this are no motion (a micrometre). */
const MOVE_EPS = 1e-6 * UNITS_PER_METRE;
/** A move this close to parallel with a surface does not go into it (the share of its length that does). */
export const GRAZING = 1e-4;
/**
 * Shares of the skin: pushes and settling shorter than the push slop are skipped, so a character at rest is still;
 * points within the level slop of a plane lie on it; surfaces within the margin beyond the skin hold a move.
 */
const PUSH_SLOP = 0.01;
const LEVEL_SLOP = 0.03;
const CONTACT_MARGIN = 0.1;
/** Share of the skin a character keeps where it has to use the rest up: a gap hardly wider than itself. */
const SQUEEZED = 0.05;
/** Two surfaces face each other when their normals' cosine is below this. */
const FACING = -0.8;
/** The same for a ceiling and the ground, and the least a ceiling's normal points down: it lowers a move before it stops it. */
const OVERHEAD = -Math.SQRT1_2;
const CEILING_NORMAL_Y = -0.2;
/**
 * A seam between two pieces, for `reveal`: how far the character may sink in between their edges, in skins (Havok
 * rounds the edges of a box by 1.5 cm), and the least distance between the edges that tells the tilt of the plane
 * through both, squared.
 */
const SEAM_DEPTH = 1.1;
const SEAM_SHARE = 0.25;
/** The edges of a seam turn a small character's contacts apart by up to 30 degrees, each by 15 (the square of its sine). */
const SEAM_TURN = 0.866;
const SEAM_TILT = 0.067;
/** The most the edge of a coplanar piece can tilt a contact's normal, for a skin of a tenth of the radius (8 degrees). */
const PIECE_TILT = 0.99;
/** Two planes with normals closer than this (half a degree) count as one. */
const SAME_NORMAL = 0.99996;
/** Ground that turns less than this in a move (a degree) is a slope the character climbs, not an edge it rolls over. */
const SAME_SLOPE = 0.99985;
/** How far below its skin a character in the air looks for ground (5 mm). */
const SUPPORT_REACH = 0.005 * UNITS_PER_METRE;
/** Surface normals with less Y than this belong to upright walls and ceilings. */
const UPRIGHT_NORMAL_Y = 1e-3;
/** How much less every surface leans when a character looks for a hold between two: noise makes no hold of upright walls. */
const HOLD_LEAN = 0.02;
/** A character in the air that falls less than this share of what it asked for is held up. */
const HELD_FALL = 0.1;
/** How many skins past its end a move on the ground looks for walls, which covers one met at up to 60° from head-on. */
const LOOKAHEAD_SKINS = 2;
/** The least slope cosine the ground cast reaches for: a skin on steeper ground is longer than the cast. */
const MIN_GROUND_CAST_COSINE = 0.05;

/** Numbers per plane: its normal, the distance to it, and normal · any point of it. */
const PLANE = 5;

/** Planes around a character. */
class Planes {
  readonly at = new Float64Array(MAX_PLANES * PLANE);
  count = 0;

  /** Adds a surface `distance` away. Of two that hardly differ it keeps the nearer one, and of too many the nearest. */
  add({ nx, ny, nz, px, py, pz }: CharacterSurface, distance: number): void {
    const { at, count } = this;
    let slot = count, farthest = 0;
    for (let i = 0; i < count; i++) {
      const p = i * PLANE;
      if (nx * at[p]! + ny * at[p + 1]! + nz * at[p + 2]! > SAME_NORMAL) {
        slot = i;
        break;
      }
      if (at[p + 3]! > at[farthest * PLANE + 3]!) farthest = i;
    }
    if (slot === count && count < MAX_PLANES) this.count++;
    else {
      if (slot === count) slot = farthest;
      if (at[slot * PLANE + 3]! <= distance) return;
    }
    const p = slot * PLANE;
    at[p] = nx;
    at[p + 1] = ny;
    at[p + 2] = nz;
    at[p + 3] = distance;
    at[p + 4] = nx * px + ny * py + nz * pz;
  }

  /** Updates the distances to a capsule that moved. */
  shift(dx: number, dy: number, dz: number): void {
    const { at } = this;
    for (let p = 0; p < this.count * PLANE; p += PLANE) at[p + 3]! += at[p]! * dx + at[p + 1]! * dy + at[p + 2]! * dz;
  }
}

/**
 * Moves a character against its surroundings, for every native backend: depenetration, collide-and-slide, slope
 * limits and ground snapping (the rules are on `PhysicsBackend.moveCharacter`). In 2D every Z stays zero.
 *
 * On the ground a move is horizontal, and its height follows from the ground. The surfaces around it bound the
 * horizontal part only (`along`), so ground never takes speed. In the air and in free movement a move turns along the
 * surfaces it meets (`bend`). Both take the nearest move that every surface allows, never one surface after another.
 */
export class CharacterSolver {
  /** Where the last move ended. */
  x = 0;
  y = 0;
  z = 0;
  /** The character's own displacement: without depenetration pushes and moving ground. Free movement counts pushes. */
  readonly own: Vec3 = { x: 0, y: 0, z: 0 };
  /** How far its ground raised the character: the climb of its own way along a slope, and a rising ground's push. */
  climb = 0;
  grounded = false;

  private queries!: CharacterQueries;
  private limits!: CharacterLimits;
  private ground!: CharacterGround;
  /** Surfaces that bound the move. */
  private readonly planes = new Planes();
  /** The ground it touches at the start. */
  private readonly floors = new Planes();
  /** The last `near`'s surfaces that no other one hides. */
  private readonly contacts: number[] = [];
  /** What the planes leave a move, for `confine` (a direction (x, z)) and `bend` (a normal), each with the room against it. */
  private readonly bounds = new Float64Array(MAX_PLANES * 4);
  /** How far surfaces pushed the capsule out in all, how far up the ground did, and whether anything else pushed. */
  private readonly pushed: Vec3 = { x: 0, y: 0, z: 0 };
  private raised = 0;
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
    const { skin, free, snap } = limits;
    const { planes, floors } = this;
    const { ground } = footing;
    const { x: lastX, y: lastY, z: lastZ } = ground;
    this.queries = queries;
    this.limits = limits;
    this.ground = ground;
    this.x = start.x;
    this.y = start.y;
    this.z = start.z;
    planes.count = floors.count = 0;
    this.grounded = this.endedOnGround = this.shoved = false;
    this.pushed.x = this.pushed.y = this.pushed.z = this.raised = this.carried.x = this.carried.z = 0;
    this.dx = Number.isFinite(translation.x) ? translation.x : 0;
    const fall = this.dy = Number.isFinite(translation.y) ? translation.y : 0;
    this.dz = Number.isFinite(translation.z) ? translation.z : 0;

    const near = this.separate();
    const startX = free ? start.x : this.x, startY = free ? start.y : this.y, startZ = free ? start.z : this.z;

    // A walk is a move that does not rise. It starts on the ground when the last one ended there, or when it touches it.
    const walking = !free && fall <= 0;
    this.following = walking && footing.grounded;
    this.floor = this.rest = skin;
    // Of the ground it touches it follows the one that climbs most its way, since it has to stay above all of it.
    let climb = -Infinity;
    for (let i = 0; !free && i < near; i++) {
      const surface = queries.surfaces[this.contacts[i]!]!;
      const { nx, ny, nz, distance } = surface;
      if (ny >= limits.maxSlopeCosine) {
        const rise = this.rise(nx, ny, nz) - Math.max(0, distance - skin) / ny;
        if (rise > climb && (walking || rise > fall)) {
          this.stand(surface);
          climb = rise;
        }
        queries.carry?.(this.contacts[i]!, this.carried);
        this.floor = Math.min(this.floor, distance);
        floors.add(surface, distance);
      } else if (!surface.dynamic) planes.add(surface, distance);
    }
    // A rising move that touches ground climbing faster than it does has landed on it. Steep surfaces that hold the
    // character between them are where it stands too. Neither leaves anything to come down to.
    this.touchedGround = walking ? floors.count === 0 && this.wedged(HOLD_LEAN) : this.following;
    const standing = this.following && !this.touchedGround;
    this.held = this.following;
    if (this.following) this.along(standing ? fall : 0);
    else this.turn(walking);
    this.slide(walking);

    if (this.touchedGround) this.grounded = true;
    if (walking) this.settle(standing ? snap + Math.max(0, this.y - startY) : 0, startX, startZ);
    // Walking off an edge starts level: without ground there, what it came down along the slope before it is undone.
    if (standing && !this.grounded) this.lift(startY + fall - this.y);
    // Whatever holds a falling character up is where it stands, so nothing traps it in the air.
    if (walking && !this.grounded && fall < -MOVE_EPS && start.y - this.y <= fall * -HELD_FALL) this.grounded = this.wedged(0);
    this.measure(startX, startY, startZ);
    // Over the edge of a step it rises as fast as up a steep slope, but turns all the way: that is no slope to land on
    // while it rises, and no jump gains from it.
    const edge = ground.x * lastX + ground.y * lastY + ground.z * lastZ < SAME_SLOPE;
    if (edge && !walking && this.grounded) {
      this.grounded = false;
      this.own.y = Math.min(this.own.y, fall);
    }
    let rise = this.grounded ? Math.max(0, -(ground.x * this.own.x + ground.z * this.own.z) / ground.y) : 0;
    if (edge) rise = Math.min(rise, footing.climb);
    // A rising ground pushes in every move; a single push only corrects a cast.
    this.climb = this.grounded ? rise + Math.min(this.raised, footing.raised) : 0;
    footing.climb = rise;
    footing.raised = this.raised;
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
   * `contacts` are near, their distances as the pushes leave them.
   */
  private separate(): number {
    const { skin, maxSlopeCosine } = this.limits;
    const { queries, contacts } = this;
    const surfaces = queries.surfaces as CharacterSurface[];
    for (let pass = 0; ; pass++) {
      const found = queries.near(this.x, this.y, this.z, skin * (1 + CONTACT_MARGIN));
      if (pass === 0) for (let i = 0; i < found; i++) queries.touch?.(i, surfaces[i]!.distance);
      const near = this.reveal(found);
      let pushed = false;
      for (let round = 1; near > 0 && round <= PUSH_ROUNDS; round++) {
        let deepest = surfaces[contacts[0]!]!;
        for (let i = 1; i < near; i++) if (surfaces[contacts[i]!]!.distance < deepest.distance) deepest = surfaces[contacts[i]!]!;
        const overlap = skin - deepest.distance;
        if (overlap <= skin * PUSH_SLOP) break;
        const { nx, ny, nz } = deepest;
        const push = overlap / Math.max(1, round - FULL_PUSH_ROUNDS + 1);
        pushed = true;
        this.x += nx * push;
        this.y += ny * push;
        this.z += nz * push;
        for (let i = 0; i < near; i++) {
          const surface = surfaces[contacts[i]!]!;
          surface.distance += push * (nx * surface.nx + ny * surface.ny + nz * surface.nz);
        }
        this.pushed.x += nx * push;
        this.pushed.y += ny * push;
        this.pushed.z += nz * push;
        if (ny >= maxSlopeCosine) this.raised += ny * push;
        else this.shoved = !this.limits.free;
      }
      if (!pushed || pass + 1 >= MAX_PUSHES) return near;
    }
  }

  /**
   * Fills `contacts` with the surfaces of the last `near` that no other one hides, and returns how many. A surface met
   * at a point that is not in front of another one's plane is out of reach while the character stays in front of that
   * plane: on a wall or floor made of pieces, the edges of the pieces around the one it touches, whose normals tilt.
   * Two edges at a seam, where the character sinks in a little, give one plane through both.
   */
  private reveal(found: number): number {
    const surfaces = this.queries.surfaces as CharacterSurface[];
    const { contacts, limits: { skin } } = this;
    const slop = skin * LEVEL_SLOP;
    let count = 0;
    for (let j = 0; j < found; j++) {
      const b = surfaces[j]!;
      let hidden = false;
      for (let i = 0; i < count && !hidden; i++) {
        const a = surfaces[contacts[i]!]!;
        if (a.dynamic !== b.dynamic) continue;
        const x = b.px - a.px, y = b.py - a.py, z = b.pz - a.pz;
        const before = a.nx * x + a.ny * y + a.nz * z, behind = -(b.nx * x + b.ny * y + b.nz * z);
        const square = x * x + y * y + z * z, turn = a.nx * b.nx + a.ny * b.ny + a.nz * b.nz;
        // Two surfaces that close in on the character both hold it.
        if (turn <= 0) continue;
        if (turn > SEAM_TURN && before > slop === behind > slop && Math.min(before, behind) >= -slop &&
          Math.max(before, behind) <= skin * SEAM_DEPTH && square > skin * skin * SEAM_SHARE && before * before < square * SEAM_TILT) {
          const tilt = before / square, length = Math.hypot(a.nx - x * tilt, a.ny - y * tilt, a.nz - z * tilt);
          a.nx = (a.nx - x * tilt) / length;
          a.ny = (a.ny - y * tilt) / length;
          a.nz = (a.nz - z * tilt) / length;
          a.distance = Math.min(a.distance, b.distance);
          hidden = true;
        } else if (before <= slop && before <= behind) hidden = true;
        else if (behind <= slop) contacts[i--] = contacts[--count]!;
      }
      if (!hidden) contacts[count++] = j;
    }
    return count;
  }

  /** From here on the move follows this surface. */
  private stand({ nx, ny, nz, px, py, pz }: CharacterSurface): void {
    this.ground.x = nx;
    this.ground.y = ny;
    this.ground.z = nz;
    this.ground.offset = nx * px + ny * py + nz * pz;
    this.following = true;
  }

  /**
   * Whether a surface that seems too steep to walk on is the ground the move follows: the edge of its next piece,
   * met with a normal that tilts from the ground's.
   */
  private continues({ nx, ny, nz, px, py, pz }: CharacterSurface): boolean {
    const { x, y, z, offset } = this.ground;
    return this.following && this.floors.count > 0 && nx * x + ny * y + nz * z > PIECE_TILT &&
      Math.abs(x * px + y * py + z * pz - offset) <= this.limits.skin * LEVEL_SLOP;
  }

  /** The height that ground with this normal gains over the horizontal part of the move. */
  private rise(nx: number, ny: number, nz: number): number {
    return -(nx * this.dx + nz * this.dz) / ny;
  }

  /** Whether a surface is a ceiling over the ground the move follows. */
  private overhead(nx: number, ny: number, nz: number): boolean {
    const { x, y, z } = this.ground;
    return ny < CEILING_NORMAL_Y && nx * x + ny * y + nz * z < OVERHEAD;
  }

  /**
   * Whether surfaces too steep to walk on hold the character between them, as a notch, a pit or the edges of a narrow
   * gap do: together they leave it no steeper way down than walkable ground does. It then follows that way, with every
   * surface leaning `lean` less than it does.
   */
  private wedged(lean: number): boolean {
    if (this.planes.count === 0) return false;
    const { dx, dy, dz, ground } = this;
    this.dx = this.dz = 0;
    this.dy = -1;
    this.bend(Infinity, false, lean);
    // The nearest way to straight down that every surface allows; what holds the character up is the rest.
    const x = this.dx, y = this.dy + 1, z = this.dz, cosine = Math.sqrt(Math.max(0, y));
    this.dx = dx;
    this.dy = dy;
    this.dz = dz;
    if (cosine < this.limits.maxSlopeCosine) return false;
    ground.x = x / cosine;
    ground.y = cosine;
    ground.z = z / cosine;
    ground.offset = Infinity;
    return this.following = true;
  }

  private shift(dx: number, dy: number, dz: number): void {
    this.x += dx;
    this.y += dy;
    this.z += dz;
    this.planes.shift(dx, dy, dz);
    this.floors.shift(dx, dy, dz);
  }

  /** Casts what is left of the move, and turns the rest along each surface it meets. */
  private slide(walking: boolean): void {
    const { skin, free, lookahead, maxSlopeCosine } = this.limits;
    const { planes, queries: { surfaces } } = this;
    for (let cast = 0; cast < MAX_CASTS; cast++) {
      const length = Math.hypot(this.dx, this.dy, this.dz);
      if (length <= MOVE_EPS) return;
      // On the ground the move looks past its end for walls, so it stops at the skin of one instead of inside it.
      const scale = (length + (this.following ? skin * LOOKAHEAD_SKINS : lookahead)) / length;
      const count = this.queries.sweep(this.x, this.y, this.z, this.dx * scale, this.dy * scale, this.dz * scale);
      // Two kinds of surface just past the end stop nothing: ground, on which `settle` puts the capsule, and dynamic bodies.
      let first = -1, into = 0, ground = false;
      for (let i = 0; i < count; i++) {
        const surface = surfaces[i]!;
        const { nx, ny, nz, distance, dynamic } = surface;
        const approach = -(this.dx * nx + this.dy * ny + this.dz * nz) / length;
        if (approach <= GRAZING || (first >= 0 && distance >= surfaces[first]!.distance)) continue;
        const walkable = !free && (ny >= maxSlopeCosine || this.continues(surface));
        if (distance > length && (walkable || dynamic)) continue;
        first = i;
        into = approach;
        ground = walkable;
      }
      const surface = first < 0 ? null : surfaces[first]!;
      const ceiling = this.following && surface !== null && this.overhead(surface.nx, surface.ny, surface.nz);
      const backoff = (ceiling ? skin * SQUEEZED : this.rest) / into;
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
      if (advance > MOVE_EPS) this.held = false;
      if (ground) {
        if (surface.ny >= maxSlopeCosine) this.stand(surface);
        this.floor = gap;
        this.held = this.touchedGround = true;
        this.queries.carry?.(first, this.carried);
      } else planes.add(surface, gap);
      if (this.following) this.along(0);
      else this.turn(walking);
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
    const { ground, planes: { at, count } } = this;
    const { skin } = this.limits;
    if (!this.confine(skin)) this.confine(skin * SQUEEZED);
    let height = this.rise(ground.x, ground.y, ground.z);
    // At rest on ground it touches, it has nothing to come down onto.
    if (this.floors.count === 0 || Math.hypot(this.dx, this.dz) > MOVE_EPS) height += fall;
    for (let p = 0; p < count * PLANE; p += PLANE) {
      const nx = at[p]!, ny = at[p + 1]!, nz = at[p + 2]!;
      if (!this.overhead(nx, ny, nz)) continue;
      height = Math.min(height, -(nx * this.dx + nz * this.dz + Math.max(0, at[p + 3]! - skin * SQUEEZED)) / ny);
    }
    this.dy = height;
  }

  /**
   * The horizontal displacement nearest to what is left that no plane stops, `rest` away from each. Height follows
   * the ground, so a plane (n, distance) bounds the horizontal part by (n.xz - n.y * ground.xz / ground.y). False, with
   * the move unchanged, when two surfaces that face each other stop it: they may let it through with less of the skin.
   */
  private confine(rest: number): boolean {
    const { ground, planes: { at }, bounds: b, dx, dz } = this;
    const { skin } = this.limits;
    this.rest = rest;
    // Under a ceiling the skin is used up here and, by going down, at the floor.
    const spare = Math.max(0, (this.held ? this.floor : skin) - skin * SQUEEZED);
    let count = 0;
    for (let p = 0; p < this.planes.count * PLANE; p += PLANE) {
      const nx = at[p]!, ny = at[p + 1]!, nz = at[p + 2]!;
      const ceiling = this.overhead(nx, ny, nz);
      if (ceiling && !this.held) continue;
      b[count] = nx - (ny * ground.x) / ground.y;
      b[count + 1] = nz - (ny * ground.z) / ground.y;
      b[count + 2] = Math.max(0, ceiling ? at[p + 3]! - skin * SQUEEZED - ny * spare : at[p + 3]! - rest);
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

  /** Turns what is left of the move along the surfaces in its way. With `upright` a steep slope is an upright wall. */
  private turn(upright: boolean): void {
    const { skin } = this.limits;
    if (!this.bend(skin, upright)) this.bend(skin * SQUEEZED, upright);
  }

  /**
   * The displacement nearest to what is left that every plane allows, `rest` away from each and every one leaning
   * `lean` less than it does. With `upright` a slope too steep to walk on is an upright wall, which no move climbs.
   * False, with the move unchanged, when two surfaces that face each other stop it, as in `confine`.
   */
  private bend(rest: number, upright: boolean, lean = 0): boolean {
    const { planes: { at }, bounds: b, dx, dy, dz } = this;
    this.rest = rest;
    let count = 0;
    for (let p = 0; p < this.planes.count * PLANE; p += PLANE) {
      const nx = at[p]!, ny = at[p + 1]! - lean, nz = at[p + 2]!;
      b[count] = nx;
      b[count + 1] = upright && ny > 0 && Math.hypot(nx, nz) > 1e-5 ? 0 : ny;
      b[count + 2] = nz;
      b[count + 3] = Math.max(0, at[p + 3]! - rest);
      count += 4;
    }
    if (this.clears(count, dx, dy, dz)) return true;
    let best = Infinity, bestX = 0, bestY = 0, bestZ = 0;
    for (let i = 0; i < count; i += 4) {
      const nx = b[i]!, ny = b[i + 1]!, nz = b[i + 2]!, square = nx * nx + ny * ny + nz * nz;
      const past = dx * nx + dy * ny + dz * nz + b[i + 3]!, distance = (past * past) / square;
      if (past >= 0 || distance >= best) continue;
      const x = dx - (nx * past) / square, y = dy - (ny * past) / square, z = dz - (nz * past) / square;
      if (!this.clears(count, x, y, z)) continue;
      best = distance;
      bestX = x;
      bestY = y;
      bestZ = z;
    }
    // No single surface: the crease of two. Without one either, the move ends.
    if (best < Infinity) count = 0;
    for (let i = 0; i < count; i += 4) {
      const ax = b[i]!, ay = b[i + 1]!, az = b[i + 2]!, aa = ax * ax + ay * ay + az * az;
      const pastA = dx * ax + dy * ay + dz * az + b[i + 3]!;
      for (let j = 0; j < i; j += 4) {
        const cx = b[j]!, cy = b[j + 1]!, cz = b[j + 2]!, cc = cx * cx + cy * cy + cz * cz, ac = ax * cx + ay * cy + az * cz;
        if (rest === this.limits.skin && ac < FACING * Math.sqrt(aa * cc)) return false;
        const square = aa * cc - ac * ac;
        if (square < 1e-12) continue;
        const pastC = dx * cx + dy * cy + dz * cz + b[j + 3]!;
        const a = (ac * pastC - cc * pastA) / square, c = (ac * pastA - aa * pastC) / square;
        const x = dx + ax * a + cx * c, y = dy + ay * a + cy * c, z = dz + az * a + cz * c;
        const distance = (x - dx) ** 2 + (y - dy) ** 2 + (z - dz) ** 2;
        if (distance >= best || !this.clears(count, x, y, z)) continue;
        best = distance;
        bestX = x;
        bestY = y;
        bestZ = z;
      }
    }
    this.dx = bestX;
    this.dy = bestY;
    this.dz = bestZ;
    return true;
  }

  /** Whether a displacement stays within the first `count` numbers of `bounds`. */
  private clears(count: number, x: number, y: number, z: number): boolean {
    const b = this.bounds;
    for (let i = 0; i < count; i += 4) if (b[i]! * x + b[i + 1]! * y + b[i + 2]! * z + b[i + 3]! < -MOVE_EPS) return false;
    return true;
  }

  /**
   * Puts the capsule on walkable ground up to `reach` below it, one skin away. A character in the air (`reach` 0) only
   * finds ground it already meets. When the slide stopped on ground with nothing horizontal left, it rests there already.
   */
  private settle(reach: number, startX: number, startZ: number): void {
    const { skin, maxSlopeCosine } = this.limits;
    if (this.touchedGround && (reach <= 0 || this.endedOnGround)) return;
    const { ground, planes, floors } = this;
    let drop = Infinity;
    // Within its skin the capsule still touches the ground it started on, which needs no cast.
    if (Math.hypot(this.x - startX, this.z - startZ) <= skin) {
      const { at } = floors;
      for (let p = 0; p < floors.count * PLANE; p += PLANE) {
        const above = (at[p + 3]! - skin) / at[p + 1]!;
        if (above >= drop) continue;
        drop = above;
        ground.x = at[p]!;
        ground.y = at[p + 1]!;
        ground.z = at[p + 2]!;
        ground.offset = at[p + 4]!;
      }
    }
    if (drop === Infinity) {
      const maxDrop = Math.max(reach, SUPPORT_REACH);
      const cast = maxDrop + skin / Math.max(maxSlopeCosine, MIN_GROUND_CAST_COSINE);
      const count = this.queries.sweep(this.x, this.y, this.z, 0, -cast, 0, maxSlopeCosine);
      let blocked = Infinity, support = -1;
      for (let i = 0; i < count; i++) {
        const surface = this.queries.surfaces[i]!;
        const { ny, distance } = surface;
        if (ny >= maxSlopeCosine || this.continues(surface)) {
          // The skin is measured along the normal, so on a slope it is longer straight down.
          const above = distance - skin / Math.max(ny, maxSlopeCosine, MIN_GROUND_CAST_COSINE);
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
      const surface = this.queries.surfaces[support]!;
      if (surface.ny >= maxSlopeCosine) this.stand(surface);
    }
    // Under a ceiling the capsule only rises into the skin that is left.
    const { at } = planes;
    for (let p = 0; p < planes.count * PLANE; p += PLANE) {
      if (at[p + 1]! < 0) drop = Math.max(drop, Math.min(0, Math.max(0, at[p + 3]! - skin) / at[p + 1]!));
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
