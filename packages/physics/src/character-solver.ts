import { UNITS_PER_METRE } from "@haptic/core";
import { DEFAULT_CHARACTER_GROUND_SNAP, type CharacterControllerDesc, type Vec3 } from "./types";

/** Where a character query met something: the unit normal there, facing the character, and the point. */
export type CharacterFace = {
  nx: number;
  ny: number;
  nz: number;
  px: number;
  py: number;
  pz: number;
};

/** A surface a character query met, and how far away it is. */
export type CharacterSurface = CharacterFace & {
  /** `near`: separation along the normal, negative inside. `sweep`: how far the capsule travels until it touches. */
  distance: number;
  /** On a dynamic body, which gives way: it stops a sweep, but never bounds a move from the start. */
  dynamic: boolean;
  /** The backend's own word for the body, and for the shape of it that was met. */
  body: unknown;
  shape: unknown;
};

/**
 * Whether a move keeps clear of what a cast met, `where` it met it, going by the surfaces around the character. With
 * `nearest` that is instead where a convex shape was nearest to it, which the whole shape is behind. A query that can
 * not look behind what it met returns it all the same.
 */
export type CharacterKnows = (where: CharacterFace, nearest?: boolean) => boolean;

/** A character's capsule as its body stands: its centre from the body's origin, half its axis, and its radius. */
export type CharacterCapsule = { x: number; y: number; z: number; ax: number; ay: number; az: number; radius: number };

export const newCapsule = (): CharacterCapsule => ({ x: 0, y: 0, z: 0, ax: 0, ay: 0, az: 0, radius: 0 });

/** How far a capsule reaches from its body's origin against a unit normal. */
const reach = (capsule: CharacterCapsule, nx: number, ny: number, nz: number): number =>
  capsule.radius + Math.abs(capsule.ax * nx + capsule.ay * ny + capsule.az * nz) - capsule.x * nx - capsule.y * ny - capsule.z * nz;

/** How much further than `last` a capsule reaches against a unit normal: it grew, moved in its body or turned with it. */
const reachesFurther = (now: CharacterCapsule, last: CharacterCapsule, nx: number, ny: number, nz: number): number =>
  reach(now, nx, ny, nz) - reach(last, nx, ny, nz);

/** The native queries behind a character's moves. Each answer lives in `surfaces` until the next query. */
export interface CharacterQueries {
  readonly surfaces: readonly CharacterSurface[];
  /** The character of this move. */
  readonly capsule: CharacterCapsule;
  /** The surfaces within `reach` of the capsule at (x, y, z); returns how many. */
  near(x: number, y: number, z: number, reach: number): number;
  /**
   * What the capsule meets on its way along a displacement, in any order; returns how many. Always the first surface,
   * not counting those that `known` tells it to look behind, and with `floor` also the ones after it, up to the first
   * with at least that upward normal.
   */
  sweep(
    x: number, y: number, z: number, dx: number, dy: number, dz: number, floor?: number,
    known?: CharacterKnows,
  ): number;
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
  /** How far from that ground it ended, along the normal. */
  gap: number;
  /** Its capsule then; read only while `grounded`. */
  capsule: CharacterCapsule;
  /** How far the last move climbed along a slope, and how far ground that rises raised it. */
  climb: number;
  raised: number;
};

/** Normals are exact to within this (Havok rounds the points of a mesh), so a slope right at Max Slope Angle is ground. */
const NORMAL_NOISE_DEGREES = 0.5;
/** Distances are exact to a few hundredths of a centimetre, so a character keeps at least this gap (1 mm). */
const MIN_SKIN = 0.001 * UNITS_PER_METRE;
/** A teleport shorter than this leaves a character on the ground it stands on (a script that turns it writes its pose). */
export const TELEPORT_EPS = 0.001 * UNITS_PER_METRE;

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
const newFooting = (): CharacterFooting => ({ grounded: false, ground: { x: 0, y: 1, z: 0, offset: 0 }, gap: 0, capsule: newCapsule(), climb: 0, raised: 0 });

/**
 * What a controller made again for the same body stands on: what the one it replaces did. A capsule that only changes
 * size or place (a Collider under a turning component) must not lose the lift or the climb a jump adds.
 */
export function keptFooting(previous: { desc: CharacterControllerDesc; footing: CharacterFooting } | undefined, desc: CharacterControllerDesc): CharacterFooting {
  return previous && previous.desc.bodyId === desc.bodyId && previous.desc.free === desc.free ? previous.footing : newFooting();
}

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
/**
 * The gap a character keeps to two surfaces that face each other squarely and leave it no more: less than none by the
 * noise in the distances (a fifth of a millimetre), so that it passes where it fits exactly.
 */
const TIGHT = -0.0002 * UNITS_PER_METRE;
/** The most a ceiling's normal can turn from facing the ground, and the least it points down: a ceiling lowers a move before it stops it. */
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
/** Two surfaces with normals closer than this (a degree) and a point in common are one face. */
const SAME_FACE = 0.99985;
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
/** Numbers per bound of a move: a normal, the room against it, and the distance to its surface. */
const BOUND = 5;
/** A bound whose normal, squared, is below this stops nothing: a ceiling along the ground. */
const FLAT_BOUND = 1e-8;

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
  /** How far the character's own way along the ground took it up, and how far ground that rises raised it. */
  climb = 0;
  lift = 0;
  grounded = false;
  /** The body the last move ended on and its shape, in the backend's own words; null in the air and between steep walls. */
  supportBody: unknown = null;
  supportShape: unknown = null;
  /** The last `ride` met something in its way. */
  rideHeld = false;

  private queries!: CharacterQueries;
  private limits!: CharacterLimits;
  private ground!: CharacterGround;
  /** Surfaces that bound the move. */
  private readonly planes = new Planes();
  /** The ground it touches at the start. */
  private readonly floors = new Planes();
  /** The last `near`'s surfaces that no other one hides. */
  private readonly contacts: number[] = [];
  /** What the planes leave a move. */
  private readonly bounds = new Float64Array(MAX_PLANES * BOUND);
  /** How far surfaces pushed the capsule out in all, and whether anything but ground did. */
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
  /** The gap the move keeps to walls: the skin, or less of it between two that close in on each other. */
  private rest = 0;
  private touchedGround = false;
  private endedOnGround = false;
  /** How far the move ended from its ground. */
  private gap = 0;
  private readonly carried: Vec3 = { x: 0, y: 0, z: 0 };

  /**
   * Takes a character along with the body it stands on, before its own move: `start` goes by `way`, or as far as
   * nothing but that body stands in the way. Nothing turns it aside, as what carries it does not wait.
   */
  ride(queries: CharacterQueries, { skin }: CharacterLimits, start: Vec3, way: Vec3, base: unknown): void {
    const length = Math.hypot(way.x, way.y, way.z);
    this.rideHeld = false;
    if (length <= MOVE_EPS) return;
    const scale = (length + skin * LOOKAHEAD_SKINS) / length;
    const count = queries.sweep(start.x, start.y, start.z, way.x * scale, way.y * scale, way.z * scale, -1,
      (where) => (where as CharacterSurface).body === base);
    let share = 1;
    for (let i = 0; i < count; i++) {
      const { nx, ny, nz, distance, body } = queries.surfaces[i]!;
      const into = -(way.x * nx + way.y * ny + way.z * nz) / length;
      if (body !== base && into > GRAZING) share = Math.min(share, Math.max(0, distance - skin / into) / length);
    }
    this.rideHeld = share < 1;
    start.x += way.x * share;
    start.y += way.y * share;
    start.z += way.z * share;
  }

  /** After a move that ended on `base`: goes on with it by what the step will take it, which no query sees yet. */
  goAhead(queries: CharacterQueries, limits: CharacterLimits, way: Vec3, base: unknown): void {
    if (!this.grounded || this.supportBody !== base) return;
    const held = this.rideHeld;
    this.ride(queries, limits, this, way, base);
    this.rideHeld ||= held;
  }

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
    this.supportBody = this.supportShape = null;
    this.grounded = this.endedOnGround = this.shoved = false;
    this.pushed.x = this.pushed.y = this.pushed.z = this.carried.x = this.carried.z = 0;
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
    // And ground that is closer than the last move left it has risen (`raised`), but for how much further the capsule
    // reaches against that very ground: a corner of two grounds takes less of it on the one than on the other.
    let climb = -Infinity, raised = 0;
    for (let i = 0; i < near; i++) {
      const surface = queries.surfaces[this.contacts[i]!]!;
      const { nx, ny, nz, distance } = surface;
      if (!free && ny >= limits.maxSlopeCosine) {
        const rise = this.rise(nx, ny, nz) - Math.max(0, distance - skin) / ny;
        if (rise > climb && (walking || rise > fall)) {
          this.stand(surface);
          climb = rise;
        }
        queries.carry?.(this.contacts[i]!, this.carried);
        const before = distance - (nx * this.pushed.x + ny * this.pushed.y + nz * this.pushed.z);
        if (footing.grounded) raised = Math.max(raised, (footing.gap - reachesFurther(queries.capsule, footing.capsule, nx, ny, nz) - before) / ny);
        this.floor = Math.min(this.floor, distance);
        floors.add(surface, distance);
      } else if (!surface.dynamic) planes.add(surface, distance);
    }
    // A rising move that touches ground climbing faster than it does has landed on it. Steep surfaces that hold the
    // character between them are where it stands too. Neither leaves anything to come down to.
    const slack = footing.grounded ? skin * LEVEL_SLOP : -TIGHT / 2;
    this.touchedGround = walking ? floors.count === 0 && this.wedged(HOLD_LEAN, slack) : this.following;
    const standing = this.following && !this.touchedGround;
    this.held = this.following;
    if (this.following) this.along(standing ? fall : 0);
    else this.turn(walking);
    this.slide(walking);

    if (this.touchedGround) this.grounded = true;
    this.gap = this.held ? this.floor : skin;
    if (walking) this.settle(standing ? snap - fall + Math.max(0, this.y - startY) : 0, startX, startZ);
    // Walking off an edge starts level: it only falls, and what the slope before the edge took it up or down is undone.
    if (standing && !this.grounded) this.drop(startY + fall - this.y);
    // Whatever holds a falling character up is where it stands, so nothing traps it in the air.
    if (walking && !this.grounded && fall < -MOVE_EPS && start.y - this.y <= fall * -HELD_FALL) this.grounded = this.wedged(0, Infinity);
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
    // What holds it down takes that back. Ground that rises does so in every move; a single push only corrects a cast.
    if (raised > 0) raised = Math.max(0, Math.min(raised, this.pushed.y - reachesFurther(queries.capsule, footing.capsule, lastX, lastY, lastZ) * lastY));
    this.climb = rise;
    this.lift = this.grounded ? Math.min(raised, footing.raised) : 0;
    footing.climb = rise;
    footing.raised = raised;
    // Leaving the ground turns neither the climb nor the fall of the slope it followed into a launch or a drop.
    if (walking && !this.grounded) this.own.y = Math.min(0, Math.max(fall, this.own.y));
    footing.grounded = this.grounded;
    footing.gap = this.gap;
    Object.assign(footing.capsule, queries.capsule);

    if (this.grounded && (this.carried.x !== 0 || this.carried.z !== 0)) {
      this.dx = this.carried.x;
      this.dz = this.carried.z;
      this.following = this.held = true;
      this.along(0);
      this.slide(true);
    }
  }

  /**
   * Pushes the capsule out of what it is inside or closer to than its skin, the longest push first. Surfaces that
   * close in on each other share the room they leave (`shared`), so a tight place never pushes the character back out
   * of where a move brought it. Returns how many `contacts` are near, their distances as the pushes leave them.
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
      for (let round = 1; round <= PUSH_ROUNDS; round++) {
        let longest = skin * PUSH_SLOP, surface: CharacterSurface | null = null;
        for (let i = 0; i < near; i++) {
          const a = surfaces[contacts[i]!]!;
          let push = skin - a.distance;
          for (let j = 0; j < near && push > longest; j++) {
            const b = surfaces[contacts[j]!]!, facing = a.nx * b.nx + a.ny * b.ny + a.nz * b.nz;
            if (facing < 0) push = Math.min(push, Math.max((b.distance - a.distance) / (1 - facing), this.shared(facing) - a.distance));
          }
          if (push <= longest) continue;
          longest = push;
          surface = a;
        }
        if (!surface) break;
        const { nx, ny, nz } = surface;
        const push = longest / Math.max(1, round - FULL_PUSH_ROUNDS + 1);
        pushed = true;
        this.x += nx * push;
        this.y += ny * push;
        this.z += nz * push;
        for (let i = 0; i < near; i++) {
          const other = surfaces[contacts[i]!]!;
          other.distance += push * (nx * other.nx + ny * other.ny + nz * other.nz);
        }
        this.pushed.x += nx * push;
        this.pushed.y += ny * push;
        this.pushed.z += nz * push;
        if (ny < maxSlopeCosine) this.shoved = !this.limits.free;
      }
      if (!pushed || pass + 1 >= MAX_PUSHES) return near;
    }
  }

  /** The gap a character keeps to two surfaces that leave it no room for the skin: less the more they face each other. */
  private shared(facing: number): number {
    return TIGHT + (this.limits.skin - TIGHT) * (1 + facing);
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
  private stand({ nx, ny, nz, px, py, pz, body, shape }: CharacterSurface): void {
    this.ground.x = nx;
    this.ground.y = ny;
    this.ground.z = nz;
    this.ground.offset = nx * px + ny * py + nz * pz;
    this.supportBody = body;
    this.supportShape = shape;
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

  /**
   * The move keeps in front of the planes that bound it and of the ground it follows, so it never gets to a point that
   * is not in front of one of them. Casts are less exact, and report such points close by as in the way.
   */
  private readonly known: CharacterKnows = (where, nearest = false) => {
    const { planes: { at, count }, ground, floor } = this;
    if (this.held && (this.floors.count > 0 || this.touchedGround) &&
      this.behind(where, nearest, ground.x, ground.y, ground.z, floor, ground.offset)) return true;
    for (let p = 0; p < count * PLANE; p += PLANE) {
      if (this.behind(where, nearest, at[p]!, at[p + 1]!, at[p + 2]!, at[p + 3]!, at[p + 4]!)) return true;
    }
    return false;
  };

  private behind(where: CharacterFace, nearest: boolean, x: number, y: number, z: number, distance: number, offset: number): boolean {
    const facing = where.nx * x + where.ny * y + where.nz * z, before = where.px * x + where.py * y + where.pz * z - offset;
    const slop = this.limits.skin * LEVEL_SLOP;
    if (nearest ? facing < SAME_FACE || Math.abs(before) > slop : facing <= 0 || before > slop) return false;
    return x * this.dx + y * this.dy + z * this.dz >= -Math.max(0, distance - TIGHT) - MOVE_EPS;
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
   * surface leaning `lean` less than it does. Only surfaces that it can come no closer to than `slack` hold it.
   */
  private wedged(lean: number, slack: number): boolean {
    const { planes: { at, count: planes }, bounds: b, limits: { maxSlopeCosine }, ground, dx, dy, dz } = this;
    let all = 0, count = 0;
    for (let p = 0; p < planes * PLANE; p += PLANE) all = this.bound(all, at[p]!, at[p + 1]!, at[p + 2]!, 0, at[p + 3]!);
    for (let i = 0; i < all; i += BOUND) b[i + 3] = b[i + 4]! - this.shared(this.facing(all, i));
    for (let i = 0; i < all; i += BOUND) {
      if (b[i + 3]! <= slack) count = this.bound(count, b[i]!, b[i + 1]! - lean, b[i + 2]!, 0, b[i + 4]!);
    }
    if (count === 0) return false;
    this.nearest(count, 0, -1, 0);
    // The nearest way to straight down that every surface allows; what holds the character up is the rest.
    const x = this.dx, y = this.dy + 1, z = this.dz, cosine = Math.sqrt(Math.max(0, y));
    this.dx = dx;
    this.dy = dy;
    this.dz = dz;
    if (cosine < maxSlopeCosine) return false;
    ground.x = x / cosine;
    ground.y = cosine;
    ground.z = z / cosine;
    ground.offset = -Infinity;
    this.supportBody = this.supportShape = null;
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
      const count = this.queries.sweep(this.x, this.y, this.z, this.dx * scale, this.dy * scale, this.dz * scale, -1, this.known);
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
      const backoff = (ceiling ? TIGHT : this.rest) / into;
      if (!surface || (surface.distance > 0 && surface.distance - backoff >= length)) {
        if (Math.hypot(this.dx, this.dz) > MOVE_EPS) this.endedOnGround = false;
        this.shift(this.dx, this.dy, this.dz);
        return;
      }
      this.queries.touch?.(first, surface.distance * into);

      // A cast that starts in contact cannot tell how deep, so only the planes say what room is left there.
      const advance = surface.distance > 0 ? Math.max(0, surface.distance - backoff) : 0;
      const left = (length - advance) / length;
      this.shift(this.dx * (advance / length), this.dy * (advance / length), this.dz * (advance / length));
      this.dx *= left;
      this.dy *= left;
      this.dz *= left;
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
    }
  }

  /**
   * Turns what is left of the move along the ground: the horizontal part stays whole except where surfaces stop it,
   * and the height follows, `fall` below the surface so the move also comes down onto it. A ceiling lowers the move into
   * the skin above the floor before it stops it.
   */
  private along(fall: number): void {
    const { ground, planes: { at, count } } = this;
    this.confine();
    let height = this.rise(ground.x, ground.y, ground.z);
    // On ground it touches, it has nothing to come down onto.
    if (this.floors.count === 0) height += fall;
    for (let p = 0; p < count * PLANE; p += PLANE) {
      const nx = at[p]!, ny = at[p + 1]!, nz = at[p + 2]!;
      if (!this.overhead(nx, ny, nz)) continue;
      height = Math.min(height, -(nx * this.dx + nz * this.dz + Math.max(0, at[p + 3]! - TIGHT)) / ny);
    }
    this.dy = height;
  }

  /**
   * The horizontal displacement nearest to what is left that every plane allows. Height follows the ground, so a plane
   * (n, distance) bounds the horizontal part by (n.xz - n.y * ground.xz / ground.y).
   */
  private confine(): void {
    const { ground, planes: { at, count: planes }, limits: { skin } } = this;
    // Under a ceiling the skin is used up here and, by going down, at the floor.
    const spare = Math.max(0, (this.held ? this.floor : skin) - TIGHT);
    let count = 0;
    for (let p = 0; p < planes * PLANE; p += PLANE) {
      const nx = at[p]!, ny = at[p + 1]!, nz = at[p + 2]!, distance = at[p + 3]!;
      const ceiling = this.overhead(nx, ny, nz);
      if (ceiling && !this.held) continue;
      const room = ceiling ? distance - TIGHT - ny * spare : distance - skin;
      count = this.bound(count, nx - (ny * ground.x) / ground.y, 0, nz - (ny * ground.z) / ground.y, room, ceiling ? Infinity : distance);
    }
    this.dy = 0;
    this.project(count);
  }

  /**
   * Turns what is left of the move along the surfaces in its way. With `falling` a slope too steep to walk on is an
   * upright wall to the horizontal part, so no move climbs it, and the fall then turns down along it.
   */
  private turn(falling: boolean): void {
    if (this.bend(falling) && falling) this.bend(false);
  }

  /** The displacement nearest to what is left that every plane allows. Returns whether `upright` made any plane one. */
  private bend(upright: boolean): boolean {
    const { planes: { at, count: planes }, limits: { skin } } = this;
    let count = 0, steep = false;
    for (let p = 0; p < planes * PLANE; p += PLANE) {
      const nx = at[p]!, ny = at[p + 1]!, nz = at[p + 2]!;
      const slope = upright && ny > 0 && Math.hypot(nx, nz) > 1e-5;
      steep ||= slope;
      count = this.bound(count, nx, slope ? 0 : ny, nz, at[p + 3]! - skin, at[p + 3]!);
    }
    this.project(count);
    return steep;
  }

  /** Adds a bound at `count`: displacements d with normal · d >= -room. Returns where the next one goes. */
  private bound(count: number, nx: number, ny: number, nz: number, room: number, distance: number): number {
    const b = this.bounds;
    b[count] = nx;
    b[count + 1] = ny;
    b[count + 2] = nz;
    b[count + 3] = Math.max(0, room);
    b[count + 4] = distance;
    return count + BOUND;
  }

  /**
   * Replaces what is left of the move by the nearest displacement that the first `count` numbers of `bounds` allow. It
   * keeps the skin to every surface, except where two that close in on each other stop it: they share what they leave.
   */
  private project(count: number): void {
    const { dx, dy, dz } = this;
    this.rest = this.limits.skin;
    if (this.nearest(count, dx, dy, dz)) return;
    this.share(count);
    this.nearest(count, dx, dy, dz);
  }

  /** Lets the character closer than its skin to the surfaces that stop the move and close in on each other. */
  private share(count: number): void {
    const { bounds: b, dx, dy, dz } = this;
    for (let i = 0; i < count; i += BOUND) {
      if (b[i]! * dx + b[i + 1]! * dy + b[i + 2]! * dz + b[i + 3]! > MOVE_EPS) b[i + 4] = Infinity;
    }
    for (let i = 0; i < count; i += BOUND) {
      const distance = b[i + 4]!;
      if (distance === Infinity) continue;
      const rest = this.shared(this.facing(count, i));
      b[i + 3] = Math.max(0, distance - rest);
      this.rest = Math.min(this.rest, rest);
    }
  }

  /** The least cosine between bound `i` and those of the others with a distance, or zero when none faces it. */
  private facing(count: number, i: number): number {
    const b = this.bounds;
    const x = b[i]!, y = b[i + 1]!, z = b[i + 2]!, length = Math.hypot(x, y, z);
    let least = 0;
    for (let j = 0; j < count; j += BOUND) {
      if (b[j + 4] === Infinity) continue;
      const cosine = (x * b[j]! + y * b[j + 1]! + z * b[j + 2]!) / length / Math.hypot(b[j]!, b[j + 1]!, b[j + 2]!);
      if (cosine < least) least = Math.max(-1, cosine);
    }
    return least;
  }

  /**
   * Sets what is left of the move to the displacement nearest to (dx, dy, dz) within the first `count` numbers of
   * `bounds`: itself, or its nearest point on one of them or on the crease of two. False when two that close in on each
   * other stop it, which may let it through with less of the skin.
   */
  private nearest(count: number, dx: number, dy: number, dz: number): boolean {
    const b = this.bounds;
    let best = Infinity, bestX = 0, bestY = 0, bestZ = 0, open = true;
    if (this.clears(count, dx, dy, dz)) {
      best = 0;
      bestX = dx;
      bestY = dy;
      bestZ = dz;
    }
    for (let i = 0; i < count; i += BOUND) {
      const nx = b[i]!, ny = b[i + 1]!, nz = b[i + 2]!, square = nx * nx + ny * ny + nz * nz;
      const past = dx * nx + dy * ny + dz * nz + b[i + 3]!, distance = (past * past) / square;
      if (square < FLAT_BOUND || past >= 0 || distance >= best) continue;
      const x = dx - (nx * past) / square, y = dy - (ny * past) / square, z = dz - (nz * past) / square;
      if (!this.clears(count, x, y, z)) continue;
      best = distance;
      bestX = x;
      bestY = y;
      bestZ = z;
    }
    // No single surface: the crease of two. Without one either, the move ends.
    if (best < Infinity) count = 0;
    else open = count === 0;
    for (let i = 0; i < count; i += BOUND) {
      const ax = b[i]!, ay = b[i + 1]!, az = b[i + 2]!, aa = ax * ax + ay * ay + az * az;
      const pastA = dx * ax + dy * ay + dz * az + b[i + 3]!;
      for (let j = 0; j < i; j += BOUND) {
        const cx = b[j]!, cy = b[j + 1]!, cz = b[j + 2]!, cc = cx * cx + cy * cy + cz * cz, ac = ax * cx + ay * cy + az * cz;
        const square = aa * cc - ac * ac;
        if (square < 1e-12) continue;
        const pastC = dx * cx + dy * cy + dz * cz + b[j + 3]!;
        // How hard each of the two pushes back; one that would have to pull does not hold the move there.
        const a = (ac * pastC - cc * pastA) / square, c = (ac * pastA - aa * pastC) / square;
        if (a < -MOVE_EPS || c < -MOVE_EPS) continue;
        const x = dx + ax * a + cx * c, y = dy + ay * a + cy * c, z = dz + az * a + cz * c;
        const distance = (x - dx) ** 2 + (y - dy) ** 2 + (z - dz) ** 2;
        if (distance >= best || !this.clears(count, x, y, z)) continue;
        best = distance;
        bestX = x;
        bestY = y;
        bestZ = z;
        open = ac >= 0;
      }
    }
    this.dx = bestX;
    this.dy = bestY;
    this.dz = bestZ;
    return open;
  }

  /** Whether a displacement stays within the first `count` numbers of `bounds`. */
  private clears(count: number, x: number, y: number, z: number): boolean {
    const b = this.bounds;
    for (let i = 0; i < count; i += BOUND) if (b[i]! * x + b[i + 1]! * y + b[i + 2]! * z + b[i + 3]! < -MOVE_EPS) return false;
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
      const { surfaces } = this.queries;
      let support = -1;
      for (let i = 0; i < count; i++) {
        const { ny, distance } = surfaces[i]!;
        if (ny < maxSlopeCosine && !this.continues(surfaces[i]!)) continue;
        // The skin is measured along the normal, so on a slope it is longer straight down.
        const above = distance - skin / Math.max(ny, maxSlopeCosine, MIN_GROUND_CAST_COSINE);
        if (above >= drop) continue;
        drop = above;
        support = i;
      }
      if (support < 0 || drop > maxDrop) return;
      // Steeper ground can stand in the way; walls and ceilings only graze a drop, so hugging one hides no floor.
      for (let i = 0; i < count; i++) {
        const { ny, distance } = surfaces[i]!;
        if (i !== support && ny > UPRIGHT_NORMAL_Y && (drop - distance) * ny > skin * PUSH_SLOP) return;
      }
      this.queries.touch?.(support, skin);
      this.queries.carry?.(support, this.carried);
      const surface = this.queries.surfaces[support]!;
      if (surface.ny >= maxSlopeCosine) this.stand(surface);
    }
    // Under a ceiling the capsule only rises into the skin that is left.
    const { at } = planes, wanted = drop;
    for (let p = 0; p < planes.count * PLANE; p += PLANE) {
      if (at[p + 1]! < 0) drop = Math.max(drop, Math.min(0, Math.max(0, at[p + 3]! - skin) / at[p + 1]!));
    }
    if (Math.abs(drop) > skin * PUSH_SLOP) this.shift(0, -drop, 0);
    else drop = 0;
    this.gap = skin + (wanted - drop) * ground.y;
    this.grounded = true;
  }

  /** Moves the capsule up or down by `height`, or as far as there is room. */
  private drop(height: number): void {
    const { skin } = this.limits;
    const way = Math.sign(height);
    let distance = Math.abs(height);
    if (distance <= MOVE_EPS) return;
    const count = this.queries.sweep(this.x, this.y, this.z, 0, height + way * skin, 0);
    for (let i = 0; i < count; i++) distance = Math.min(distance, this.queries.surfaces[i]!.distance - skin);
    if (distance > 0) this.shift(0, way * distance, 0);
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
