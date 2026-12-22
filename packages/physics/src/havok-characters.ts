import type {
  ContactPoint,
  HavokPhysicsWithBindings,
  HP_BodyId,
  HP_CollectorId,
  HP_ShapeId,
  HP_WorldId,
} from "@babylonjs/havok";
import { UNITS_PER_METRE } from "@haptic/core";
import {
  DEFAULT_CHARACTER_GROUND_SNAP, DEFAULT_CHARACTER_HEIGHT, DEFAULT_CHARACTER_RADIUS,
  type CharacterControllerDesc, type CharacterMovementResult, type PhysicsTransform, type Vec3,
} from "./types";
import { normalizedPhysicsPose } from "./collider-validation";
import { rotateQuatVec } from "./collider-bake";
import {
  releaseHavokShape,
  setShapeFilterMasks,
  setShapeMembershipMask,
  type BodyRecord,
} from "./havok-records";
import {
  checked,
  checkedValue,
  conjugateQuat,
  fromHavokLength,
  fromHavokPoint,
  IDENTITY_HAVOK_QUAT,
  toHavokLength,
  toHavokPoint,
  vec3Cross,
  vec3Dot,
} from "./havok-wasm-memory";

type CharacterRecord = {
  desc: CharacterControllerDesc;
  shape: HP_ShapeId;
  maxSlopeCosine: number;
  position: Vec3;
  grounded: boolean;
  /** Normal of the walkable ground the last move ended on; read only while `grounded`. */
  ground: Vec3;
  filterLayer: number;
  filterMask: number;
};

/** Max slide iterations per `moveCharacter` call. */
const MAX_SLIDE_ITERATIONS = 6;
/** Lengths below this are no motion (a micrometre). */
const MOVE_EPS = 1e-6 * UNITS_PER_METRE;
/** How far below its skin the support cast looks for ground (5 mm). */
const SUPPORT_PROBE_EXTRA = 0.005 * UNITS_PER_METRE;
/** Depenetration pushes shorter than this stop the push loop (10 µm). */
const MIN_PUSH = 1e-5 * UNITS_PER_METRE;
/** Depenetration passes per `moveCharacter` call, each along the deepest overlap's normal. */
const MAX_PUSHES = 3;
/** Surface normals with less Y than this belong to upright walls. */
const UPRIGHT_NORMAL_Y = 1e-3;
/** How many skins past its end a move on the ground looks for walls, which covers one met at up to 60° from head-on. */
const WALL_LOOKAHEAD_SKINS = 2;
/** The least slope cosine the ground cast reaches for: a skin on steeper ground is longer than the cast. */
const MIN_GROUND_CAST_COSINE = 0.05;
/** Character solves shorter than this push bodies as if they took the fixed physics step (a discrete move with dt 0). */
const MIN_CHARACTER_SOLVE_DT = 1e-3;
/** Share of the relative approach speed a push removes, and the penetration recovery rate (Babylon's controller). */
const PUSH_DAMP_FACTOR = 0.9;
const PUSH_RECOVERY_TAU = 0.4;

/** A dynamic body the character touched during one solve, pushed once the solve ends. */
type CharacterContact = {
  bodyId: HP_BodyId;
  position: Vec3;
  /** Unit surface normal of the touched body, pointing at the character. */
  normal: Vec3;
  /** Separation along the normal; negative while penetrating. */
  distance: number;
};

/** The height a surface with this upward normal gains over a horizontal displacement. */
function surfaceRise(normal: Vec3, x: number, z: number): number {
  return -(normal.x * x + normal.z * z) / normal.y;
}

/** What character movement reads from and calls on the backend that owns the world. */
export interface HavokCharacterHost {
  readonly havok: HavokPhysicsWithBindings;
  readonly worldId: HP_WorldId;
  readonly bodies: ReadonlyMap<string, BodyRecord>;
  readonly bodyIdByHpId: ReadonlyMap<number, string>;
  assertUsable(): void;
  failMutation(record: BodyRecord, failure: Error): Error;
  setBodyPoseBeforeStep(record: BodyRecord): void;
  getBodyTransform(bodyId: string): PhysicsTransform | null;
  setBodyTargetTransform(bodyId: string, transform: PhysicsTransform): void;
  teleportBody(bodyId: string, transform: PhysicsTransform): void;
  /** The project's fixed physics step, which a discrete move pushes bodies as. */
  readonly fixedStepSeconds: number;
}

/**
 * Direct Havok WASM character controllers: owns one native capsule `HP_ShapeId` per controller (zero extra bodies or
 * Babylon `TransformNode`s) and solves depenetration, collide-and-slide, slope limits, and ground snapping directly
 * through `HP_World_ShapeProximityWithCollector` and `HP_World_ShapeCastWithCollector`. Dynamic bodies block the move
 * like any surface and are pushed once the solve ends (`pushDynamicBodies`), so the character advances as they give way.
 */
export class HavokCharacters {
  private readonly host: HavokCharacterHost;
  private readonly characters = new Map<string, CharacterRecord>();
  private readonly proximityCollector: HP_CollectorId;
  private readonly castCollector: HP_CollectorId;
  private readonly memberships = new Map<HP_ShapeId, { membership: number; collide: number | null }>();
  private readonly touched: CharacterContact[] = [];
  private readonly planes: Vec3[] = [];
  /** This move's depenetration pushes: a unit normal and a length each. */
  private readonly pushes = new Float64Array(MAX_PUSHES * 4);
  private readonly scratchPos: [number, number, number] = [0, 0, 0];
  private readonly scratchEnd: [number, number, number] = [0, 0, 0];

  constructor(host: HavokCharacterHost) {
    this.host = host;
    this.proximityCollector = checkedValue(
      host.havok,
      host.havok.HP_QueryCollector_Create(16),
      "character proximity collector creation",
    );
    this.castCollector = checkedValue(
      host.havok,
      host.havok.HP_QueryCollector_Create(16),
      "character cast collector creation",
    );
  }

  /** Disposes the controllers driving a body that is being destroyed. */
  destroyForBody(bodyId: string): void {
    for (const [id, character] of this.characters) {
      if (character.desc.bodyId === bodyId) {
        releaseHavokShape(this.host.havok, character.shape);
        this.characters.delete(id);
      }
    }
  }

  /** Moves the controllers driving a teleported body to its new position; the teleport resets their support state. */
  bodyTeleported(bodyId: string, position: Vec3): void {
    for (const character of this.characters.values()) {
      if (character.desc.bodyId === bodyId) {
        character.position.x = position.x;
        character.position.y = position.y;
        character.position.z = position.z;
        character.grounded = false;
      }
    }
  }

  /** Disposes every controller, its capsule shape, and shared query collectors. */
  dispose(): void {
    for (const character of this.characters.values()) {
      releaseHavokShape(this.host.havok, character.shape);
    }
    this.characters.clear();
    if (this.proximityCollector[0] !== 0n) {
      this.host.havok.HP_QueryCollector_Release(this.proximityCollector);
    }
    if (this.castCollector[0] !== 0n) {
      this.host.havok.HP_QueryCollector_Release(this.castCollector);
    }
  }

  createCharacterController(desc: CharacterControllerDesc): void {
    const record = this.host.bodies.get(desc.bodyId);
    if (!record) return;
    if (this.characters.has(desc.id)) this.destroyCharacterController(desc.id);
    const radius = desc.radius ?? DEFAULT_CHARACTER_RADIUS;
    const height = Math.max(desc.height ?? DEFAULT_CHARACTER_HEIGHT, radius * 2);
    const halfSegment = height / 2 - radius;
    const shape = checkedValue(
      this.host.havok,
      this.host.havok.HP_Shape_CreateCapsule([0, toHavokLength(halfSegment), 0], [0, -toHavokLength(halfSegment), 0], toHavokLength(radius)),
      "character capsule creation",
    );
    this.characters.set(desc.id, {
      desc: { ...desc },
      shape,
      // Free movement has no floor: every surface counts as one it may slide along, so none becomes a wall.
      maxSlopeCosine: desc.free ? -Infinity : Math.cos(((desc.maxSlopeAngle ?? 50) * Math.PI) / 180),
      position: { ...record.pose.position },
      grounded: false,
      ground: { x: 0, y: 1, z: 0 },
      filterLayer: -1,
      filterMask: -1,
    });
  }

  destroyCharacterController(id: string): void {
    const character = this.characters.get(id);
    if (!character) return;
    releaseHavokShape(this.host.havok, character.shape);
    this.characters.delete(id);
  }

  moveCharacter(
    id: string,
    translation: Vec3,
    dt: number,
    startPose?: PhysicsTransform,
  ): CharacterMovementResult | null {
    this.host.assertUsable();
    const character = this.characters.get(id);
    if (!character) return null;
    const body = this.host.bodies.get(character.desc.bodyId);
    if (!body || !Number.isFinite(dt) || dt < 0) return null;

    const start = startPose ? normalizedPhysicsPose(startPose) : undefined;
    if (start) {
      const p = start.position;
      if (
        body.pose.position.x !== p.x ||
        body.pose.position.y !== p.y ||
        body.pose.position.z !== p.z
      ) {
        const previousPosition = { ...body.pose.position };
        body.pose.position.x = p.x;
        body.pose.position.y = p.y;
        body.pose.position.z = p.z;
        try {
          this.host.setBodyPoseBeforeStep(body);
        } catch (error) {
          body.pose.position.x = previousPosition.x;
          body.pose.position.y = previousPosition.y;
          body.pose.position.z = previousPosition.z;
          try {
            this.host.setBodyPoseBeforeStep(body);
          } catch (rollbackError) {
            throw this.host.failMutation(
              body,
              new AggregateError(
                [error, rollbackError],
                `Havok Movement pose rollback failed for ${character.desc.bodyId}`,
              ),
            );
          }
          throw error;
        }
      }
      character.position.x = p.x;
      character.position.y = p.y;
      character.position.z = p.z;
    }

    const havok = this.host.havok;
    const worldId = this.host.worldId;
    const keepDistance = Math.max(0, character.desc.offset);
    const startX = character.position.x;
    const startY = character.position.y;
    const startZ = character.position.z;

    // Filter the controller's capsule using the actor's own solid collider layer & mask (cached to skip redundant WASM calls).
    let layer = 0xffffffff;
    let mask = 0xffffffff;
    for (const c of body.colliders.values()) {
      if (!c.desc.isTrigger && (c.desc.actorId ?? body.desc.actorId) === body.desc.actorId) {
        layer = c.desc.layer >>> 0;
        mask = c.desc.mask >>> 0;
        break;
      }
    }
    if (character.filterLayer !== layer || character.filterMask !== mask) {
      checked(havok, havok.HP_Shape_SetFilterInfo(character.shape, [layer, mask]), "character capsule filter");
      character.filterLayer = layer;
      character.filterMask = mask;
    }

    // Mask the actor's own compound shapes so self-collision is excluded even when hosted shapes exist.
    const memberships = this.memberships;
    memberships.clear();
    // A move that is not free and does not rise walks: it keeps its horizontal displacement over walkable ground.
    const { free } = character.desc;
    const walking = !free && translation.y <= 0;
    let grounded = false;
    let posX = startX;
    let posY = startY;
    let posZ = startZ;
    // Where the character's own motion starts: past the depenetration pushes, which free movement counts as motion.
    let solveX = startX;
    let solveY = startY;
    let solveZ = startZ;
    const touched = this.touched;
    touched.length = 0;
    const planes = this.planes;
    planes.length = 0;
    const pushes = this.pushes;
    let pushCount = 0;
    const scratchPos = this.scratchPos;
    const scratchEnd = this.scratchEnd;

    try {
      for (const collider of body.colliders.values()) {
        if (!memberships.has(collider.shape)) {
          setShapeFilterMasks(havok, collider.shape, 0, collider.collideMask);
          memberships.set(collider.shape, { membership: collider.membershipMask, collide: collider.collideMask });
        }
        if (collider.proxy && !memberships.has(collider.proxy)) {
          setShapeFilterMasks(havok, collider.proxy, 0, collider.proxyCollideMask);
          memberships.set(collider.proxy, { membership: collider.membershipMask, collide: collider.proxyCollideMask });
        }
      }
      if (body.attachedShape && !memberships.has(body.attachedShape)) {
        memberships.set(body.attachedShape, { membership: setShapeMembershipMask(havok, body.attachedShape, 0), collide: null });
      }

      // 1. Depenetration: resolve any existing overlap within `keepDistance`.
      for (let depen = 0; depen < MAX_PUSHES; depen++) {
        scratchPos[0] = toHavokLength(posX); scratchPos[1] = toHavokLength(posY); scratchPos[2] = toHavokLength(posZ);
        checked(
          havok,
          havok.HP_World_ShapeProximityWithCollector(worldId, this.proximityCollector, [
            character.shape,
            scratchPos,
            IDENTITY_HAVOK_QUAT,
            toHavokLength(keepDistance),
            false,
            body.hpBodyId,
          ]),
          "character depenetration proximity",
        );
        const hits = checkedValue(
          havok,
          havok.HP_QueryCollector_GetNumHits(this.proximityCollector),
          "character depenetration count",
        );
        if (hits <= 0) break;
        let deepestDist = keepDistance;
        let pushNx = 0, pushNy = 0, pushNz = 0;
        for (let i = 0; i < hits; i++) {
          const [havokDist, , hitWorld] = checkedValue(
            havok,
            havok.HP_QueryCollector_GetShapeProximityResult(this.proximityCollector, i),
            "character depenetration result",
          );
          const dist = fromHavokLength(havokDist);
          if (depen === 0) this.recordDynamicContact(touched, hitWorld, dist);
          if (dist < deepestDist) {
            deepestDist = dist;
            pushNx = hitWorld[4][0];
            pushNy = hitWorld[4][1];
            pushNz = hitWorld[4][2];
          }
        }
        const push = keepDistance - deepestDist;
        if (push <= MIN_PUSH) break;
        posX += pushNx * push;
        posY += pushNy * push;
        posZ += pushNz * push;
        if (free) continue;
        pushes[pushCount * 4] = pushNx;
        pushes[pushCount * 4 + 1] = pushNy;
        pushes[pushCount * 4 + 2] = pushNz;
        pushes[pushCount * 4 + 3] = push;
        pushCount++;
        solveX = posX;
        solveY = posY;
        solveZ = posZ;
      }

      // 2. Iterative collide-and-slide across up to MAX_SLIDE_ITERATIONS planes.
      let remX = Number.isFinite(translation.x) ? translation.x : 0;
      let remY = Number.isFinite(translation.y) ? translation.y : 0;
      let remZ = Number.isFinite(translation.z) ? translation.z : 0;
      // Between two surfaces that both pushed and both face the move, only its vertical part is left.
      for (let i = 0; i < pushCount * 4; i += 4) {
        if (pushes[i]! * remX + pushes[i + 1]! * remY + pushes[i + 2]! * remZ < 0 &&
          this.pinched(pushCount, pushes[i]!, pushes[i + 1]!, pushes[i + 2]!, remX, remY, remZ)) remX = remZ = 0;
      }
      let touchedWalkable = false;
      let endedOnWalkable = false;
      // A walk follows `ground` from the start when the last move ended on it, else from where it first meets ground.
      const ground = character.ground;
      let following = walking && character.grounded;
      if (following) remY += surfaceRise(ground, remX, remZ);

      for (let iter = 0; iter < MAX_SLIDE_ITERATIONS; iter++) {
        const len = Math.hypot(remX, remY, remZ);
        if (len <= MOVE_EPS) break;

        // On the ground the move looks past its end for walls, so it stops at the skin of one instead of inside it.
        const castLen = len + (following ? keepDistance * WALL_LOOKAHEAD_SKINS : 0);
        const castScale = castLen / len;
        scratchPos[0] = toHavokLength(posX); scratchPos[1] = toHavokLength(posY); scratchPos[2] = toHavokLength(posZ);
        scratchEnd[0] = toHavokLength(posX + remX * castScale);
        scratchEnd[1] = toHavokLength(posY + remY * castScale);
        scratchEnd[2] = toHavokLength(posZ + remZ * castScale);
        checked(
          havok,
          havok.HP_World_ShapeCastWithCollector(worldId, this.castCollector, [
            character.shape,
            IDENTITY_HAVOK_QUAT,
            scratchPos,
            scratchEnd,
            false,
            body.hpBodyId,
          ]),
          "character slide cast",
        );
        const numHits = checkedValue(
          havok,
          havok.HP_QueryCollector_GetNumHits(this.castCollector),
          "character slide hit count",
        );

        // Collectors with capacity > 1 are not guaranteed sorted; pick the earliest blocking hit. Two kinds just past
        // the end block nothing: ground, on which the ground cast settles the capsule, and dynamic bodies, which give way.
        let travel = Infinity;
        let hitNx = 0, hitNy = 0, hitNz = 0;
        let hitPoint: ContactPoint | null = null;
        for (let i = 0; i < numHits; i++) {
          const [fraction, , hitWorld] = checkedValue(
            havok,
            havok.HP_QueryCollector_GetShapeCastResult(this.castCollector, i),
            "character slide cast result",
          );
          const distance = fraction * castLen;
          if (distance < travel && (distance <= len ||
            (hitWorld[4][1] < character.maxSlopeCosine && !this.isDynamic(hitWorld[0])))) {
            travel = distance;
            hitNx = hitWorld[4][0];
            hitNy = hitWorld[4][1];
            hitNz = hitWorld[4][2];
            hitPoint = hitWorld;
          }
        }
        const dirX = remX / len;
        const dirY = remY / len;
        const dirZ = remZ / len;
        const intoDot = -(dirX * hitNx + dirY * hitNy + dirZ * hitNz);
        const skinBackoff = intoDot > 1e-4 ? keepDistance / intoDot : keepDistance;
        if (travel > castLen || (travel > len && travel - skinBackoff >= len)) {
          if (Math.hypot(remX, remZ) > MOVE_EPS) endedOnWalkable = false;
          posX += remX;
          posY += remY;
          posZ += remZ;
          break;
        }
        // Separation along the normal before this cast, measured as Babylon's controller measures a cast contact.
        if (hitPoint) this.recordDynamicContact(touched, hitPoint, travel * intoDot);

        const advance = Math.max(0, travel - skinBackoff);
        posX += dirX * advance;
        posY += dirY * advance;
        posZ += dirZ * advance;

        // Remaining displacement after advancing by `advance` (keeps full tangential slide when already at `keepDistance`).
        const leftover = Math.max(0, len - advance);
        remX = dirX * leftover;
        remY = dirY * leftover;
        remZ = dirZ * leftover;

        const isWalkableHit = hitNy >= character.maxSlopeCosine;
        if (isWalkableHit) {
          touchedWalkable = true;
        } else if (hitNy > 0 && translation.y <= 0) {
          // Steep slope: block upward climbing by treating it as a vertical wall.
          const horiz = Math.hypot(hitNx, hitNz);
          if (horiz > 1e-5) {
            hitNx /= horiz;
            hitNy = 0;
            hitNz /= horiz;
          }
        }

        const planeNormal: Vec3 = { x: hitNx, y: hitNy, z: hitNz };
        planes.push(planeNormal);

        if (walking && isWalkableHit) {
          // Walkable ground turns the leftover up or down along itself and takes none of its horizontal part.
          following = true;
          ground.x = hitNx;
          ground.y = hitNy;
          ground.z = hitNz;
          remY = surfaceRise(ground, remX, remZ);
        } else {
          // Clip remaining displacement against the active constraint planes.
          const dot = remX * hitNx + remY * hitNy + remZ * hitNz;
          if (dot < 0) {
            remX -= hitNx * dot;
            remY -= hitNy * dot;
            remZ -= hitNz * dot;
          }
          // What is left along an upright wall still follows the ground.
          if (following && Math.abs(hitNy) < UPRIGHT_NORMAL_Y) remY = surfaceRise(ground, remX, remZ);
        }

        if (this.pinched(pushCount, hitNx, hitNy, hitNz, remX, remY, remZ)) {
          endedOnWalkable = false;
          break;
        }

        // If two non-parallel planes are active, project along their crease line when penetrating an earlier plane.
        if (planes.length >= 2) {
          let blocked = false;
          for (let p = 0; p < planes.length - 1; p++) {
            const prev = planes[p]!;
            if (remX * prev.x + remY * prev.y + remZ * prev.z < -MOVE_EPS) {
              const crease = vec3Cross(prev, planeNormal);
              const creaseLen = Math.hypot(crease.x, crease.y, crease.z);
              if (creaseLen > 1e-5) {
                const cx = crease.x / creaseLen;
                const cy = crease.y / creaseLen;
                const cz = crease.z / creaseLen;
                const proj = remX * cx + remY * cy + remZ * cz;
                remX = cx * proj;
                remY = cy * proj;
                remZ = cz * proj;
                // Check against a third plane: corner lock stops motion cleanly.
                for (let k = 0; k < planes.length; k++) {
                  if (k === p || k === planes.length - 1) continue;
                  const third = planes[k]!;
                  if (vec3Dot({ x: remX, y: remY, z: remZ }, third) < -MOVE_EPS) {
                    blocked = true;
                    break;
                  }
                }
              } else {
                blocked = true;
              }
              break;
            }
          }
          if (blocked) {
            endedOnWalkable = isWalkableHit;
            break;
          }
        }
        endedOnWalkable = isWalkableHit && Math.hypot(remX, remZ) <= MOVE_EPS;
      }

      // 3 & 4. Combined support check and settling on the ground when moving down or level. A character that was
      // grounded comes down what this move climbed plus its ground snap; any other only finds ground it already meets.
      // When the final slide iteration stopped directly on walkable ground with no horizontal leftover, the capsule
      // already rests at `keepDistance` from it, so the cast can be skipped.
      if (walking) {
        if (touchedWalkable) grounded = true;
        const snap = character.desc.groundSnapDistance ?? DEFAULT_CHARACTER_GROUND_SNAP;
        const reach = character.grounded ? snap + Math.max(0, posY - solveY) : 0;
        if (!touchedWalkable || (reach > 0 && !endedOnWalkable)) {
          const maxDrop = Math.max(reach, SUPPORT_PROBE_EXTRA);
          const castDist = maxDrop + keepDistance / Math.max(character.maxSlopeCosine, MIN_GROUND_CAST_COSINE);
          scratchPos[0] = toHavokLength(posX); scratchPos[1] = toHavokLength(posY); scratchPos[2] = toHavokLength(posZ);
          scratchEnd[0] = toHavokLength(posX); scratchEnd[1] = toHavokLength(posY - castDist); scratchEnd[2] = toHavokLength(posZ);
          checked(
            havok,
            havok.HP_World_ShapeCastWithCollector(worldId, this.castCollector, [
              character.shape,
              IDENTITY_HAVOK_QUAT,
              scratchPos,
              scratchEnd,
              false,
              body.hpBodyId,
            ]),
            "character ground cast",
          );
          const groundHits = checkedValue(
            havok,
            havok.HP_QueryCollector_GetNumHits(this.castCollector),
            "character ground count",
          );
          let drop = Infinity;
          let blocked = Infinity;
          let support: ContactPoint | null = null;
          for (let i = 0; i < groundHits; i++) {
            const [fraction, , hitWorld] = checkedValue(
              havok,
              havok.HP_QueryCollector_GetShapeCastResult(this.castCollector, i),
              "character ground result",
            );
            if (fraction > 1) continue;
            const normalY = hitWorld[4][1];
            if (normalY >= character.maxSlopeCosine) {
              // The skin is measured along the normal, so on a slope it is longer straight down.
              const distance = fraction * castDist - keepDistance / Math.max(normalY, MIN_GROUND_CAST_COSINE);
              if (distance < drop) {
                drop = distance;
                support = hitWorld;
              }
            } else if (normalY > UPRIGHT_NORMAL_Y) {
              // Steeper ground in the way; side walls and ceilings only graze a drop, so hugging one hides no floor.
              blocked = Math.min(blocked, fraction * castDist);
            }
          }
          if (support && drop <= maxDrop && drop <= blocked) {
            posY -= drop;
            grounded = true;
            ground.x = support[4][0];
            ground.y = support[4][1];
            ground.z = support[4][2];
            this.recordDynamicContact(touched, support, keepDistance);
          }
        }
      }

      if (touched.length) {
        // The requested velocity; a discrete move (dt 0) pushes as if it took one fixed physics step.
        const solveDt = dt >= MIN_CHARACTER_SOLVE_DT ? dt : this.host.fixedStepSeconds;
        this.pushDynamicBodies(touched, translation.x / solveDt, translation.y / solveDt, translation.z / solveDt, solveDt);
      }
    } finally {
      try {
        for (const [shape, saved] of memberships) {
          if (saved.collide !== null) setShapeFilterMasks(havok, shape, saved.membership, saved.collide);
          else setShapeMembershipMask(havok, shape, saved.membership);
        }
      } finally {
        memberships.clear();
        touched.length = 0;
        planes.length = 0;
      }
    }

    character.position.x = posX;
    character.position.y = posY;
    character.position.z = posZ;

    const velocity: Vec3 = { x: posX - solveX, y: posY - solveY, z: posZ - solveZ };
    // A depenetration push moves the character without being speed. It only takes back the motion into the surface that
    // pushed, so a character held at a wall or the floor reads as still.
    for (let i = 0; i < pushCount * 4; i += 4) {
      const nx = pushes[i]!, ny = pushes[i + 1]!, nz = pushes[i + 2]!;
      const back = Math.min(pushes[i + 3]!, -(velocity.x * nx + velocity.y * ny + velocity.z * nz));
      if (back <= 0) continue;
      velocity.x += nx * back;
      velocity.y += ny * back;
      velocity.z += nz * back;
    }
    // Leaving the ground turns neither the climb nor the fall of the slope it followed into a launch or a drop.
    if (walking && !grounded) velocity.y = Math.min(0, Math.max(translation.y, velocity.y));
    if (dt > 0) {
      velocity.x /= dt;
      velocity.y /= dt;
      velocity.z /= dt;
    } else velocity.x = velocity.y = velocity.z = 0;

    const pose: PhysicsTransform = {
      position: { x: posX, y: posY, z: posZ },
      rotation: start?.rotation ?? this.host.getBodyTransform(character.desc.bodyId)!.rotation,
    };

    if (body.desc.motionType === "kinematic") this.host.setBodyTargetTransform(character.desc.bodyId, pose);
    else this.host.teleportBody(character.desc.bodyId, pose);
    // After teleport, which resets the controller's support state.
    character.grounded = grounded;

    return {
      ...pose,
      velocity,
      grounded,
    };
  }

  /**
   * Whether a displacement that a surface with normal (nx, ny, nz) stops also moves against a surface across from it
   * that has just pushed the capsule out: it would only go deeper into a gap that is already too narrow.
   */
  private pinched(pushCount: number, nx: number, ny: number, nz: number, x: number, y: number, z: number): boolean {
    const p = this.pushes;
    for (let i = 0; i < pushCount * 4; i += 4) {
      if (p[i]! * nx + p[i + 1]! * ny + p[i + 2]! * nz < 0 && p[i]! * x + p[i + 1]! * y + p[i + 2]! * z < -MOVE_EPS) return true;
    }
    return false;
  }

  /** Whether a query hit a dynamic body; other bodies are never moved by the character. */
  private isDynamic(hpBodyId: HP_BodyId): boolean {
    const bodyId = this.host.bodyIdByHpId.get(Number(hpBodyId[0]));
    return bodyId !== undefined && this.host.bodies.get(bodyId)?.desc.motionType === "dynamic";
  }

  /** Keeps the first contact with each dynamic body. */
  private recordDynamicContact(touched: CharacterContact[], point: ContactPoint, distance: number): void {
    const hpBodyId = point[0];
    if (!this.isDynamic(hpBodyId)) return;
    for (const contact of touched) if (contact.bodyId[0] === hpBodyId[0]) return;
    touched.push({
      bodyId: hpBodyId,
      position: fromHavokPoint(point[3]),
      normal: { x: point[4][0], y: point[4][1], z: point[4][2] },
      distance: Number.isFinite(distance) ? distance : 0,
    });
  }

  /**
   * Pushes each touched dynamic body as Babylon's `PhysicsCharacterController._resolveContacts` does with its defaults
   * (unlimited `characterStrength`, `characterMass` 0): an impulse along the contact normal at the contact point removes
   * 90% of the speed at which the character approaches that point, plus a share of any penetration. The character is
   * infinitely strong, so it pushes a body of any mass to the same speed; mass only scales the impulse. As in Babylon,
   * the angular term weights the contact arm by Havok's unit-mass inertia in the inertia frame, measured in metres.
   */
  private pushDynamicBodies(touched: readonly CharacterContact[], unitVx: number, unitVy: number, unitVz: number, dt: number): void {
    const havok = this.host.havok;
    const vx = toHavokLength(unitVx), vy = toHavokLength(unitVy), vz = toHavokLength(unitVz);
    for (const contact of touched) {
      const bodyId = this.host.bodyIdByHpId.get(Number(contact.bodyId[0]));
      const record = bodyId === undefined ? undefined : this.host.bodies.get(bodyId);
      if (!record?.inWorld) continue;
      const [centerOfMass, mass, inertia, inertiaOrientation] = checkedValue(
        havok,
        havok.HP_Body_GetMassProperties(record.hpBodyId),
        "character push mass properties",
      );
      if (!(mass > 0)) continue;
      // In Havok metres throughout, as Babylon's controller works.
      const com = rotateQuatVec(record.pose.rotation, { x: centerOfMass[0], y: centerOfMass[1], z: centerOfMass[2] });
      const rx = toHavokLength(contact.position.x - record.pose.position.x) - com.x;
      const ry = toHavokLength(contact.position.y - record.pose.position.y) - com.y;
      const rz = toHavokLength(contact.position.z - record.pose.position.z) - com.z;
      const [lx, ly, lz] = checkedValue(havok, havok.HP_Body_GetLinearVelocity(record.hpBodyId), "character push velocity");
      const [ax, ay, az] = checkedValue(havok, havok.HP_Body_GetAngularVelocity(record.hpBodyId), "character push spin");
      const n = contact.normal;
      // The touched point's velocity relative to the character, along the normal (negative while they approach).
      const approach =
        (lx + ay * rz - az * ry - vx) * n.x + (ly + az * rx - ax * rz - vy) * n.y + (lz + ax * ry - ay * rx - vz) * n.z;
      let deltaVelocity = -approach * PUSH_DAMP_FACTOR;
      if (contact.distance < 0) deltaVelocity += (toHavokLength(contact.distance) * PUSH_RECOVERY_TAU) / dt;
      if (deltaVelocity >= 0) continue;
      const arm = rotateQuatVec(
        conjugateQuat({ x: inertiaOrientation[0], y: inertiaOrientation[1], z: inertiaOrientation[2], w: inertiaOrientation[3] }),
        vec3Cross({ x: rx, y: ry, z: rz }, n),
      );
      const inverseMass = 1 / mass +
        (inertia[0] * arm.x * arm.x + inertia[1] * arm.y * arm.y + inertia[2] * arm.z * arm.z);
      const impulse = deltaVelocity / inverseMass;
      checked(
        havok,
        havok.HP_Body_ApplyImpulse(
          record.hpBodyId,
          toHavokPoint(contact.position),
          [n.x * impulse, n.y * impulse, n.z * impulse],
        ),
        "character push impulse",
      );
    }
  }
}
