import type { CharacterMovementResult, ColliderShape, PhysicsBackend, Vec3 } from "../index";

/**
 * Seeded rooms for character movement: walls of one box, of tiles, of a rough mesh or chain, walls that lean over,
 * tilted slabs, notches and low ceilings, through which a character runs and jumps at random. `playRoom` reports what
 * must never happen, judged by geometry of its own rather than by the engine's.
 */
type Quat = { x: number; y: number; z: number; w: number };
type Solid = {
  /** Signed distance to a point: how far out of the solid it is. */
  distance(point: Vec3): number;
};

const RADIUS = 40, HALF_CORE = 50, TICK = 1 / 60, ROOM = 450;
/** cos 49.5 degrees: what is surely ground for the default Max Slope Angle of 50. */
const WALKABLE = 0.6494;
const UPRIGHT: Quat = { x: 0, y: 0, z: 0, w: 1 };

const about = (axis: "x" | "y" | "z", degrees: number): Quat =>
  ({ ...UPRIGHT, [axis]: Math.sin((degrees * Math.PI) / 360), w: Math.cos((degrees * Math.PI) / 360) });
const times = (a: Quat, b: Quat): Quat => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});
function turn(q: Quat, v: Vec3): Vec3 {
  const x = 2 * (q.y * v.z - q.z * v.y), y = 2 * (q.z * v.x - q.x * v.z), z = 2 * (q.x * v.y - q.y * v.x);
  return { x: v.x + q.w * x + q.y * z - q.z * y, y: v.y + q.w * y + q.z * x - q.x * z, z: v.z + q.w * z + q.x * y - q.y * x };
}
const minus = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

function boxSolid(position: Vec3, half: Vec3, rotation: Quat, flat: boolean): Solid {
  const back = { x: -rotation.x, y: -rotation.y, z: -rotation.z, w: rotation.w };
  return {
    distance(point) {
      const local = turn(back, minus(point, position));
      const x = Math.abs(local.x) - half.x, y = Math.abs(local.y) - half.y, z = flat ? -Infinity : Math.abs(local.z) - half.z;
      const inside = Math.max(x, y, z);
      return inside <= 0 ? inside : Math.hypot(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0));
    },
  };
}

/** Distance to a triangle, or to an edge when `c` is `b`. */
function triangleDistance(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const edge = (from: Vec3, to: Vec3): number => {
    const along = minus(to, from), way = minus(p, from), square = dot(along, along);
    const t = square > 0 ? Math.max(0, Math.min(1, dot(way, along) / square)) : 0;
    return Math.hypot(way.x - along.x * t, way.y - along.y * t, way.z - along.z * t);
  };
  if (b === c) return edge(a, b);
  const ab = minus(b, a), ac = minus(c, a), ap = minus(p, a);
  const normal = { x: ab.y * ac.z - ab.z * ac.y, y: ab.z * ac.x - ab.x * ac.z, z: ab.x * ac.y - ab.y * ac.x }, area = dot(normal, normal);
  const inside = (u: Vec3, v: Vec3): number => dot({ x: u.y * v.z - u.z * v.y, y: u.z * v.x - u.x * v.z, z: u.x * v.y - u.y * v.x }, normal) / area;
  const v = inside(ap, ac), w = inside(ab, ap);
  if (v >= 0 && w >= 0 && v + w <= 1) return Math.abs(dot(ap, normal)) / Math.sqrt(area);
  return Math.min(edge(a, b), edge(b, c), edge(c, a));
}

function meshSolid(corners: readonly Vec3[], triangles: ReadonlyArray<readonly [number, number, number]>): Solid {
  const boxes = triangles.map((triangle) => {
    const [a, b, c] = triangle.map((index) => corners[index]!) as [Vec3, Vec3, Vec3];
    const centre = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3, z: (a.z + b.z + c.z) / 3 };
    return { a, b, c, centre, reach: Math.max(...[a, b, c].map((corner) => Math.hypot(...Object.values(minus(corner, centre))))) };
  });
  return {
    distance(point) {
      let best = Infinity;
      for (const { a, b, c, centre, reach } of boxes) {
        if (Math.hypot(point.x - centre.x, point.y - centre.y, point.z - centre.z) - reach < best) best = Math.min(best, triangleDistance(point, a, b, c));
      }
      return best;
    },
  };
}

/** How far the character at `position` is from a solid, or some length over 5. */
function clearance(solid: Solid, position: Vec3): number {
  const { x, y, z } = position, reach = solid.distance(position) - HALF_CORE - RADIUS;
  if (reach > 5) return reach;
  // The nearest of some points along its core, then the minimum around that one: a rough wall can have several.
  const step = HALF_CORE / 5;
  let nearest = -HALF_CORE, best = Infinity;
  for (let i = -5; i <= 5; i++) {
    const distance = solid.distance({ x, y: y + i * step, z });
    if (distance >= best) continue;
    best = distance;
    nearest = i * step;
  }
  let low = Math.max(-HALF_CORE, nearest - step), high = Math.min(HALF_CORE, nearest + step);
  for (let i = 0; i < 18; i++) {
    const a = low + (high - low) / 3, b = high - (high - low) / 3;
    if (solid.distance({ x, y: y + a, z }) < solid.distance({ x, y: y + b, z })) high = b;
    else low = a;
  }
  return solid.distance({ x, y: y + (low + high) / 2, z }) - RADIUS;
}

function normalOf(solid: Solid, at: Vec3): Vec3 {
  const slope = (axis: "x" | "y" | "z"): number =>
    clearance(solid, { ...at, [axis]: at[axis] + 0.02 }) - clearance(solid, { ...at, [axis]: at[axis] - 0.02 });
  const x = slope("x"), y = slope("y"), z = slope("z"), length = Math.hypot(x, y, z) || 1;
  return { x: x / length, y: y / length, z: z / length };
}

function buildRoom(backend: PhysicsBackend, random: (from?: number, to?: number) => number): Solid[] {
  const flat = backend.kind === "2d", solids: Solid[] = [];
  let bodies = 0;
  const collider = (position: Vec3, rotation: Quat, shape: ColliderShape): void => {
    const id = `piece${bodies++}`;
    backend.createBody({ id, actorId: id, motionType: "static", mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 0, transform: { position, rotation } });
    backend.createCollider({ id: `${id}:shape`, bodyId: id, shape, friction: 0.5, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
  };
  const boxShape = (half: Vec3): ColliderShape => flat ? { kind: "box2d", halfExtents: { x: half.x, y: half.y } } : { kind: "box", halfExtents: half };
  const box = (position: Vec3, half: Vec3, rotation = UPRIGHT): void => {
    collider(position, rotation, boxShape(half));
    solids.push(boxSolid(position, half, rotation, flat));
  };
  /** A mesh, or in 2D a chain, over a grid of `rows` by `columns` cells; in 3D a landscape is a height field instead. */
  const surface = (at: (row: number, column: number) => Vec3, rows: number, columns: number, landscape = false): void => {
    const corners: Vec3[] = [], triangles: Array<[number, number, number]> = [];
    for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) corners.push(at(row, column));
    for (let row = 0; row < rows; row++) {
      if (flat) triangles.push([row, row + 1, row + 1]);
      for (let column = 0; column < columns; column++) {
        const a = row * (columns + 1) + column, b = a + columns + 1;
        triangles.push([a, b, a + 1], [a + 1, b, b + 1]);
      }
    }
    collider({ x: 0, y: 0, z: 0 }, UPRIGHT, flat ? { kind: "chain", points: corners.map(({ x, y }) => ({ x, y })) } : landscape ? {
      // `at` goes along X by row, a height field along X first.
      kind: "heightfield", numXSamples: rows + 1, numZSamples: columns + 1, width: 2 * ROOM, depth: 2 * ROOM,
      heights: Float32Array.from(corners, (_, sample) => corners[(sample % (rows + 1)) * (columns + 1) + Math.floor(sample / (rows + 1))]!.y),
    } : {
      kind: "mesh", positions: new Float32Array(corners.flatMap(({ x, y, z }) => [x, y, z])), indices: new Uint32Array(triangles.flat()),
    });
    solids.push(meshSolid(corners, triangles));
  };

  box({ x: 0, y: -50, z: 0 }, { x: ROOM + 200, y: 50, z: ROOM + 200 });
  const floor = random();
  if (floor < 0.35) {
    // Boards up to 2 cm high.
    for (let x = -ROOM; x < ROOM; x += 90) box({ x: x + 45, y: random(-50, -48), z: 0 }, { x: 45, y: 50, z: ROOM + 200 });
  } else if (floor < 0.7) {
    // A landscape, each cell split along (1, 0)-(0, 1), or a chain.
    const cell = [50, 90, 180][Math.floor(random(0, 2.999))]!, cells = (2 * ROOM) / cell;
    surface((column, row) => ({ x: column * cell - ROOM, y: random(1, cell / 5), z: flat ? 0 : row * cell - ROOM }), cells, flat ? 0 : cells, true);
  }
  // A wall per side, facing the room at ROOM from its middle.
  for (const yaw of flat ? [0, 180] : [0, 90, 180, 270]) {
    const facing = about("y", yaw), style = random();
    const place = (x: number, y: number, z: number): Vec3 => turn(facing, { x, y, z });
    if (style < 0.3) {
      // Leaning over the room by 15 to 45 degrees, its face `ROOM` away at the height of the character's shoulders.
      const lean = random(15, 45), angle = (lean * Math.PI) / 180;
      box(place(ROOM + 40 * Math.cos(angle), 140 + 40 * Math.sin(angle), 0), { x: 40, y: 700, z: ROOM + 300 }, times(facing, about("z", lean)));
    } else if (style < 0.5) {
      for (let y = 50; y < 800; y += 100)
        for (let z = flat ? 0 : -ROOM + 50; z <= (flat ? 0 : ROOM); z += 100) collider(place(ROOM + 50, y, z), facing, boxShape({ x: 50, y: 50, z: 50 }));
      solids.push(boxSolid(place(ROOM + 50, 400, 0), { x: 50, y: 400, z: ROOM }, facing, flat));
    } else if (style < 0.9) {
      // A rough surface in one piece: a mesh of 50 or 100 cm cells, or a chain.
      const cell = random() < 0.5 ? 50 : 100, columns = flat ? 0 : (2 * ROOM) / 50 / (cell / 50), rough = [0, 0.5, 5][Math.floor(random(0, 2.999))]!;
      surface((row, column) => place(ROOM + random(-rough, rough), row * cell, flat ? 0 : column * cell - ROOM), 800 / cell, columns);
    } else box(place(ROOM + 50, 400, 0), { x: 50, y: 500, z: ROOM + 100 }, facing);
  }
  if (random() < 0.5) {
    // Two ceilings with one underside, low enough for every jump to reach.
    const under = random(200, 280), side = random(-100, 100);
    box({ x: side, y: under + 20, z: 0 }, { x: 330, y: 20, z: 330 });
    box({ x: side + 37, y: under + 35, z: 0 }, { x: 290, y: 35, z: 300 });
  }
  for (let slabs = 2 + Math.floor(random(0, 4)); slabs > 0; slabs--) {
    const tilt = random(-75, 75);
    box({ x: random(-ROOM, ROOM), y: random(0, 120), z: flat ? 0 : random(-ROOM, ROOM) }, { x: random(40, 250), y: random(5, 30), z: random(50, 250) },
      flat ? about("z", tilt) : times(about("y", random(0, 360)), about("z", tilt)));
  }
  return solids;
}

/** Whether the solids around a character that stands still leave it a way that gains on `input` (a unit direction). */
function hasOpenWay(solids: readonly Solid[], at: Vec3, input: Vec3, flat: boolean): boolean {
  const near = solids.filter((solid) => clearance(solid, at) < 1.7).map((solid) => normalOf(solid, at));
  const floors = near.filter((normal) => normal.y >= WALKABLE), others = near.filter((normal) => normal.y < WALKABLE);
  for (let degrees = 0; degrees < 360; degrees += flat ? 180 : 3) {
    const x = Math.cos((degrees * Math.PI) / 180), z = flat ? 0 : Math.sin((degrees * Math.PI) / 180);
    if (x * input.x + z * input.z <= 0.2) continue;
    // It stays above all of the ground it touches, and climbs no slope that is too steep.
    const y = floors.length > 0 ? Math.max(...floors.map((normal) => -(normal.x * x + normal.z * z) / normal.y)) : 0;
    if (others.every((normal) => dot(normal, { x, y, z }) >= -0.002 && (normal.y <= 0 || normal.x * x + normal.z * z >= -0.002))) return true;
  }
  return false;
}

/** Plays one room for `ticks`, and returns what went wrong, each time with the seed to replay it. */
export function playRoom(backend: PhysicsBackend, seed: number, ticks: number): string[] {
  const flat = backend.kind === "2d", faults: string[] = [];
  let state = (seed * 7919 + 17) & 0x7fffffff;
  const random = (from = 0, to = 1): number => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return from + ((to - from) * state) / 0x7fffffff;
  };
  const solids = buildRoom(backend, random);
  const free = (at: Vec3, gap: number): boolean => solids.every((solid) => clearance(solid, at) > gap);
  let at: Vec3 = { x: 0, y: 95, z: 0 };
  for (let i = 0; i < 100 && !free(at, 2); i++) at = { x: random(-ROOM, ROOM) * 0.8, y: random(95, 150), z: flat ? 0 : random(-ROOM, ROOM) * 0.8 };
  if (!free(at, 2)) return faults;
  backend.createBody({ id: "player", actorId: "player", motionType: "kinematic", mass: 1, linearDamping: 0, angularDamping: 0, gravityScale: 0, transform: { position: at, rotation: UPRIGHT } });
  backend.createCollider({ id: "player:shape", bodyId: "player", shape: { kind: flat ? "capsule2d" : "capsule", radius: RADIUS, halfHeight: HALF_CORE },
    friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff });
  backend.createCharacterController({ id: "motor", bodyId: "player", offset: 1, radius: RADIUS, height: 2 * (RADIUS + HALF_CORE), maxSlopeAngle: 50, groundSnapDistance: 10 });

  // Movement's motor at its defaults: 3000 cm/s2 toward 500 cm/s, 0.35 of it in the air, jumps at 600 cm/s.
  let velocity: Vec3 = { x: 0, y: 0, z: 0 }, grounded = false, climb = 0, lift = 0, jump = false, still = 0, hanging = 0;
  let input: Vec3 = { x: 1, y: 0, z: 0 };
  /** A jump from standing still against something, with nothing overhead: where it started and how far it got. */
  let watched: { from: Vec3; peak: number; left: number } | null = null;
  for (let tick = 0; tick < ticks; tick++) {
    const fault = (what: string): void => {
      faults.push(`${backend.kind} seed ${seed} tick ${tick}: ${what} at ${[at.x, at.y, at.z].map((value) => value.toFixed(1)).join(", ")}`);
    };
    if (tick % 45 === 0 && !watched) {
      const angle = random(0, 2 * Math.PI);
      input = flat ? { x: Math.sign(Math.cos(angle)), y: 0, z: 0 } : { x: Math.cos(angle), y: 0, z: Math.sin(angle) };
      still = 0;
    }
    if (grounded && !watched && random() < 0.04) {
      jump = true;
      const overhead = Array.from({ length: 19 }, (_, step) => free({ ...at, y: at.y + (step + 1) * 10 }, 0.5));
      if (still > 5 && overhead.every(Boolean)) watched = { from: at, peak: 0, left: 40 };
    }
    const gapX = input.x * 500 - velocity.x, gapZ = input.z * 500 - velocity.z, gap = Math.hypot(gapX, gapZ);
    const share: number = gap > 0 ? Math.min(1, (3000 * (grounded ? 1 : 0.35) * TICK) / gap) : 0;
    const rise = (jump && grounded ? Math.hypot(600, climb) + Math.min(lift, 600) : grounded ? 0 : velocity.y) - 981 * TICK;
    const moved: CharacterMovementResult = backend.moveCharacter("motor", { x: (velocity.x + gapX * share) * TICK, y: rise * TICK, z: (velocity.z + gapZ * share) * TICK }, TICK)!;
    backend.step(TICK);
    const { position } = moved;
    if (![position.x, position.y, position.z, moved.velocity.x, moved.velocity.y, moved.velocity.z].every(Number.isFinite)) {
      fault("a position that is not a number, after standing");
      return faults;
    }
    still = Math.hypot(position.x - at.x, position.y - at.y, position.z - at.z) < 0.02 ? still + 1 : 0;
    at = position;
    velocity = moved.velocity;
    grounded = moved.grounded && !jump;
    climb = moved.climb;
    lift = moved.lift;
    jump = false;

    const overlap = -Math.min(...solids.map((solid) => clearance(solid, at)));
    if (overlap > 2) {
      fault(`${overlap.toFixed(1)} cm inside something`);
      return faults;
    }
    hanging = still > 0 && !grounded ? hanging + 1 : 0;
    if (hanging === 10) fault("hangs in the air");
    if (still === 20 && grounded && hasOpenWay(solids, at, input, flat)) fault("stands still though its way is open");
    if (watched) {
      watched.peak = Math.max(watched.peak, at.y - watched.from.y);
      // One that got past what it stood against may have met something else.
      if (Math.hypot(at.x - watched.from.x, at.z - watched.from.z) > 1.5) watched = null;
      else if (--watched.left === 0) {
        if (watched.peak < 170) fault(`jumped ${watched.peak.toFixed(0)} cm instead of 178 with nothing overhead`);
        watched = null;
      }
    }
  }
  return faults;
}
