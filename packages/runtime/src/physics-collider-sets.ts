import { multiplyQuatsRaw, MIN_BLOCKING_VOLUME_HALF_EXTENT, rotateVectorRawInto, VOLUME_UNIT_SIZE } from "@haptic/core";
import {
  normalizeWaterBuoyancy,
  resolveCollisionFilter,
  type CollisionFilter,
  type CollisionPreset,
  type MovementProperties,
  type Transform,
} from "@haptic/core";
import {
  ColliderShearError,
  colliderCapsule,
  colliderHasVolume,
  movementCapsule,
  otherWorldShape,
  parseColliderProperties,
  rotateQuatVec,
  type AuthoredColliderShape,
  type ColliderDesc,
  type MovementCapsule,
  type PhysicsBackend,
  type PhysicsTransform,
  type Vec3,
} from "@haptic/physics";
import type { Actor, ActorComponent } from "@haptic/object-model";
import { actorParentGuid, composeParentChildTransform, inverseQuaternionInto, rotateVector } from "./actor-world-transform";
import { componentActorTransform } from "./component-actor-transform";
import { dynamicMeshCollisionDescriptor } from "./dynamic-mesh-collision";
import { parsedMovementProperties } from "./movement-settings";
import type { MovementDrive } from "./physics-body-classification";
import { componentColliderPhysicsId, hostedColliderPhysicsId } from "./physics-collider-id";
import { unitQuaternion, type HostedShape } from "./physics-hosting";
import { MeshColliders, type MeshCollidersHost } from "./physics-mesh-colliders";
import { DescriptorScratch, PreparedColliderGeometry, componentAssetGuid } from "./physics-preparation";
import { SpriteTileColliders, type SpriteTileCollidersHost } from "./physics-sprite-tile-colliders";

/** How far, in units and in scale, a Movement capsule's Collider may sit from where its capsule was worked out before it is again. */
const CAPSULE_PLACE_SLOP = 1e-4;
const CAPSULE_SCALE_SLOP = 1e-6;
const sameWithin = (a: number, b: number, slop: number): boolean => Math.abs(a - b) <= slop;

/**
 * Each body's collider set: the shapes its actor's own components supply,
 * Movement's capsule and its hosted children's solid shapes. A set is described
 * in place and published to the backend as one batch only when that descriptor
 * changed. Mesh-family and sprite or tilemap shapes come from `meshes` and
 * `tiles`, which hold the installed content they are built from.
 */
export class PhysicsColliderSets implements MeshCollidersHost, SpriteTileCollidersHost {
  readonly meshes: MeshColliders;
  readonly tiles: SpriteTileColliders;
  private readonly backend: Pick<PhysicsBackend, "kind" | "applyColliderChanges">;
  private readonly collisionPresets: readonly Pick<CollisionPreset, "id" | "layer" | "mask" | "overlapMask">[] | undefined;
  private readonly preparedByActor = new Map<
    string,
    {
      actor: Actor;
      /** Null after `invalidate`: the next publish rebuilds the set. */
      descriptor: readonly unknown[] | null;
      colliders: Map<string, ColliderDesc>;
    }
  >();
  /** Actors whose collision a script switched off (Set Actor Enable Collision); their shapes block and overlap nothing. */
  private readonly collisionOff: ReadonlySet<string>;
  private readonly geometryByComponent = new WeakMap<
    ActorComponent,
    Map<string, PreparedColliderGeometry>
  >();
  private readonly ordinaryByComponent = new WeakMap<
    ActorComponent,
    { shapeSource: unknown; shape: AuthoredColliderShape }
  >();
  /** Each collision component's descriptor variables as last read, and the variables revision they were read at. */
  private readonly variablesByComponent = new WeakMap<
    ActorComponent,
    { revision: number; values: unknown[] }
  >();
  /** Each Movement's capsule as last resolved, with what it was resolved from. */
  private readonly capsuleByMovement = new WeakMap<ActorComponent, {
    props: unknown; collider: ActorComponent | null; shapeSource: unknown; pose: number[];
    /** The Collider's, when it had one to give; else Movement's own is the `capsule`. */
    taken: MovementCapsule | null; capsule: MovementCapsule;
  }>();
  private readonly hostedScratch = new Map<string, ColliderDesc>();
  private readonly collisionScratch = new DescriptorScratch();
  private readonly capsuleRotation: PhysicsTransform["rotation"] = { x: 0, y: 0, z: 0, w: 1 };
  private readonly onPublished: ((actor: Actor) => void) | undefined;
  private readonly onFault: ((actor: Actor, component: ActorComponent, otherWorld?: string) => void) | undefined;
  /** Components `onFault` has heard of. */
  private readonly faulty = new WeakSet<ActorComponent>();

  constructor(
    backend: Pick<PhysicsBackend, "kind" | "applyColliderChanges">,
    collisionPresets?: readonly Pick<CollisionPreset, "id" | "layer" | "mask" | "overlapMask">[],
    /** Told when an actor's published set changes or its body retires (2D lights' shadow casters follow it). */
    onPublished?: (actor: Actor) => void,
    collisionOff: ReadonlySet<string> = new Set(),
    /**
     * Told once per component whose parent components skew it, so that it is baked at the nearest pose (`bakePlaced`), and
     * of a Collider that is left out with the reason why (`otherWorldShape`).
     */
    onFault?: (actor: Actor, component: ActorComponent, otherWorld?: string) => void,
  ) {
    this.onFault = onFault;
    this.backend = backend;
    this.collisionOff = collisionOff;
    this.collisionPresets = collisionPresets;
    this.onPublished = onPublished;
    this.meshes = new MeshColliders(backend.kind, this);
    this.tiles = new SpriteTileColliders(this);
  }

  /** A collider's layer and responses in this world: its Collision Preset's, or its own when Custom. */
  collisionFilter(own: CollisionFilter, presetRef: unknown): CollisionFilter {
    return resolveCollisionFilter(own, presetRef, this.collisionPresets);
  }

  /**
   * Prepare one complete logical collider set, then publish one native batch.
   * A kinematic Movement body is its capsule alone; a Rigid Body that Movement
   * steers keeps its own shapes and takes the capsule only when it has no solid
   * one. `hosted` are the children whose solid shapes this body takes over;
   * `triggersOnly` keeps only the triggers of a hosted actor's own body.
   */
  publish(
    actor: Actor,
    bodyId: string,
    world: Transform,
    drive: MovementDrive | null,
    hosted: readonly HostedShape[] | undefined,
    triggersOnly: boolean,
  ): void {
    const current = this.describe(actor, drive, world, triggersOnly, hosted);
    const prepared = this.preparedByActor.get(actor.guid);
    if (current.matches(prepared?.actor === actor ? prepared.descriptor ?? undefined : undefined))
      return;
    const descriptor = current.copy();
    const colliders = new Map<string, ColliderDesc>();
    if (drive && !drive.dynamic) this.collectMovementCapsule(actor, bodyId, drive.component, world, colliders);
    else {
      this.collectOwnColliders(actor, bodyId, { ...world.scale }, colliders);
      if (triggersOnly)
        for (const [id, collider] of colliders)
          if (!collider.isTrigger) colliders.delete(id);
      if (drive) {
        let solid = false;
        for (const collider of colliders.values()) solid ||= !collider.isTrigger;
        if (!solid) this.collectMovementCapsule(actor, bodyId, drive.component, world, colliders);
      }
    }
    if (hosted)
      for (const shape of hosted) this.collectHostedColliders(actor, bodyId, shape, colliders);
    // Each shape answers for its owner: a hosted child's switch reaches only its own shapes on the host.
    if (this.collisionOff.size)
      for (const [id, collider] of colliders)
        if (this.collisionOff.has(collider.actorId ?? actor.guid)) colliders.set(id, { ...collider, mask: 0, overlapMask: 0 });

    const previous =
      prepared?.actor === actor
        ? prepared.colliders
        : new Map<string, ColliderDesc>();
    const upsert: ColliderDesc[] = [];
    for (const collider of colliders.values()) {
      if (!sameColliderDescriptor(previous.get(collider.id), collider))
        upsert.push(collider);
    }
    const remove = [...previous.keys()].filter((id) => !colliders.has(id));
    if (upsert.length || remove.length)
      this.backend.applyColliderChanges(bodyId, { upsert, remove });
    this.preparedByActor.set(actor.guid, { actor, descriptor, colliders });
    if (upsert.length || remove.length) this.onPublished?.(actor);
  }

  /** The next `publish` for this body rebuilds its set and sends what changed, even when its inputs did not. */
  invalidate(actorId: string): void {
    const prepared = this.preparedByActor.get(actorId);
    if (prepared) prepared.descriptor = null;
  }

  /** The collider set last prepared for `actor`'s body; undefined when none was, or it was another actor's. */
  publishedColliders(actor: Actor): ReadonlyMap<string, ColliderDesc> | undefined {
    const prepared = this.preparedByActor.get(actor.guid);
    return prepared?.actor === actor ? prepared.colliders : undefined;
  }

  /** A retired body's set, and the sprite clip of the actor it belonged to. */
  forgetActor(actorId: string, owner: Actor | undefined): void {
    if (owner) this.tiles.forgetSpriteClip(owner);
    const had = this.preparedByActor.get(actorId);
    this.preparedByActor.delete(actorId);
    if (had && had.actor === owner) this.onPublished?.(had.actor);
  }

  /** A body whose creation failed: its set only, never its actor's sprite clip. */
  forgetFailedBody(actorId: string): void {
    this.preparedByActor.delete(actorId);
  }

  /** What `PhysicsWorldSync.dispose` releases. Prepared shapes stay with their components. */
  clear(): void {
    this.preparedByActor.clear();
    this.tiles.clear();
    this.meshes.clear();
  }

  ordinaryCollider(
    component: ActorComponent,
  ): ReturnType<typeof parseColliderProperties> {
    const shape = this.ordinaryShape(component);
    const tuning = Object.fromEntries(
      ["friction", "restitution", "isTrigger", "layer", "mask", "overlapMask", "collisionPreset", "blocks"].map((name) => [
        name,
        component.getVariable(name),
      ]),
    );
    return {
      // Sprite Collision ignores the Collider's own Blocks, so the parser is told of it.
      ...parseColliderProperties(shape.kind === "sprite" ? { ...tuning, shape } : tuning, this.backend.kind),
      shape,
    };
  }

  /** A Collider's authored shape, parsed again only when its `shape` variable is replaced. */
  private ordinaryShape(component: ActorComponent): AuthoredColliderShape {
    const shapeSource = component.getVariable("shape");
    let prepared = this.ordinaryByComponent.get(component);
    if (!prepared || prepared.shapeSource !== shapeSource) {
      prepared = {
        shapeSource,
        shape: parseColliderProperties(
          { shape: shapeSource },
          this.backend.kind,
        ).shape,
      };
      this.ordinaryByComponent.set(component, prepared);
    }
    return prepared.shape;
  }

  /** The solid Collider components of `actor` that are capsules, in its component order. */
  capsuleColliders(actor: Actor): ActorComponent[] {
    return actor.components.filter((component) => component.classId === "ColliderComponent" && !component.destroyed && component.owner === actor &&
      component.getVariable("isTrigger") !== true && this.capsuleShape(component) !== null);
  }

  /** Where and how large `actor`, of world scale `scale`, holds its capsule Collider `collider`; null for one that is no capsule, or scaled flat. */
  colliderCapsule(collider: ActorComponent, scale: Vec3): MovementCapsule | null {
    const shape = this.capsuleShape(collider);
    const { position, scale: own } = componentActorTransform(collider);
    return shape && colliderCapsule({ shape, position, scale: own }, scale);
  }

  private capsuleShape(collider: ActorComponent): AuthoredColliderShape | null {
    // A shape the world cannot hold is no capsule.
    try {
      const shape = this.ordinaryShape(collider);
      return shape.kind === "capsule" ? shape : null;
    } catch { return null; }
  }

  /**
   * The capsule `movement` moves on `actor`, whose world scale is `scale`: the capsule Collider its Collider setting
   * names (by its own id, then by the id of the Class component it comes from), or its own Radius and Height when
   * that names none, or one that is no capsule. The result is shared: read it, never keep or change it.
   */
  movementCapsule(actor: Actor, movement: ActorComponent, scale: Vec3): MovementCapsule {
    const props = parsedMovementProperties.get(movement);
    const id = props.colliderComponentId;
    let collider: ActorComponent | null = null;
    if (id)
      for (const component of actor.components) {
        if (component.classId !== "ColliderComponent" || component.destroyed || component.owner !== actor) continue;
        if (component.guid === id) { collider = component; break; }
        if (component.sourceId === id) collider ??= component;
      }
    const shapeSource = collider?.getVariable("shape");
    // Where its parent components put it, as every other Collider.
    const local = collider ? componentActorTransform(collider) : undefined;
    const cached = this.capsuleByMovement.get(movement);
    if (cached && cached.props === props && cached.collider === collider && cached.shapeSource === shapeSource) {
      const pose = cached.pose;
      // A component that turns above the Collider places it a rounding error elsewhere each time: still the same capsule.
      if (!local || (
        sameWithin(pose[0]!, local.position.x, CAPSULE_PLACE_SLOP) && sameWithin(pose[1]!, local.position.y, CAPSULE_PLACE_SLOP) &&
        sameWithin(pose[2]!, local.position.z, CAPSULE_PLACE_SLOP) &&
        sameWithin(pose[3]!, local.scale.x, CAPSULE_SCALE_SLOP) && sameWithin(pose[4]!, local.scale.y, CAPSULE_SCALE_SLOP) &&
        sameWithin(pose[5]!, local.scale.z, CAPSULE_SCALE_SLOP) &&
        pose[6] === scale.x && pose[7] === scale.y && pose[8] === scale.z)) return cached.capsule;
    }
    return this.takeCapsule(movement, props, collider, shapeSource, local, scale);
  }

  /** `movementCapsule` when something it follows from has changed. Apart, as its function would cost each look at the kept one an object. */
  private takeCapsule(movement: ActorComponent, props: MovementProperties, collider: ActorComponent | null, shapeSource: unknown, local: Transform | undefined, scale: Vec3): MovementCapsule {
    const cached = this.capsuleByMovement.get(movement);
    let shape: AuthoredColliderShape | undefined;
    // A shape the world cannot hold is no capsule: Movement keeps its own.
    try { shape = collider ? this.ordinaryShape(collider) : undefined; } catch { shape = undefined; }
    const at = (placed: Pick<Transform, "position" | "scale"> | undefined) =>
      shape && placed ? colliderCapsule({ shape, position: placed.position, scale: placed.scale }, scale) : null;
    // Something above the Collider scaled flat, as to hide it, leaves no capsule: Movement keeps the one it had, or
    // before it had any the Collider's by itself, so that the character stays where it stands.
    const taken = at(local) ?? (cached?.collider === collider && cached.shapeSource === shapeSource ? cached.taken : null) ?? at(collider?.transform);
    const capsule = taken ?? movementCapsule(props, null, scale);
    this.capsuleByMovement.set(movement, {
      props, collider, shapeSource, taken, capsule,
      pose: local ? [local.position.x, local.position.y, local.position.z, local.scale.x, local.scale.y, local.scale.z, scale.x, scale.y, scale.z] : [],
    });
    return capsule;
  }

  geometry(
    component: ActorComponent,
    id: string,
  ): PreparedColliderGeometry {
    let geometries = this.geometryByComponent.get(component);
    if (!geometries) {
      geometries = new Map();
      this.geometryByComponent.set(component, geometries);
    }
    let prepared = geometries.get(id);
    if (!prepared) {
      prepared = new PreparedColliderGeometry();
      geometries.set(id, prepared);
    }
    return prepared;
  }

  forgetGeometry(component: ActorComponent): void {
    this.geometryByComponent.delete(component);
  }

  /** Movement's upright capsule (`movementCapsule`): its own keeps its world size whatever the actor's scale. */
  private collectMovementCapsule(
    actor: Actor,
    bodyId: string,
    movement: ActorComponent,
    world: Transform,
    colliders: Map<string, ColliderDesc>,
  ): void {
    const { radius, height, center } = this.movementCapsule(actor, movement, world.scale);
    const id = componentColliderPhysicsId(actor.guid, movement.guid);
    colliders.set(id, {
      id, bodyId,
      shape: { kind: this.backend.kind === "3d" ? "capsule" : "capsule2d", radius, halfHeight: height / 2 - radius },
      ...(center.x !== 0 || center.y !== 0 || center.z !== 0 ? { translation: { ...center } } : {}),
      rotation: uprightCapsuleRotation(world.rotation), friction: 0, restitution: 0, isTrigger: false, layer: 1, mask: 0xffffffff,
    });
  }

  /**
   * `bake` for `component` at `local`, its place on its actor (`componentActorTransform`), under the actor's world
   * `scale`. Turned parent components on an actor whose scale is not uniform skew a component that sits straight
   * itself: before parents counted it ran, in the wrong place, so it must not stop Play now. It is baked at the nearest
   * pose (its place exact, each side its length, the nearest rotation) and `onFault` hears of it once. A component
   * that skews by its own transform throws, as it always has.
   */
  bakePlaced<T>(component: ActorComponent, local: Transform, scale: Vec3, bake: (local: Transform, scale: Vec3) => T): T {
    if (!component.parentId) return bake(local, scale);
    try {
      return bake(local, scale);
    } catch (error) {
      if (!(error instanceof ColliderShearError)) throw error;
      try {
        bake(component.transform, scale);
      } catch {
        throw error;
      }
      this.tellOnce(component);
      const nearest = composeParentChildTransform({
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: this.backend.kind === "2d" ? { x: scale.x, y: scale.y, z: 1 } : scale,
      }, local);
      return bake(nearest, UNIT_SCALE);
    }
  }

  private tellOnce(component: ActorComponent, otherWorld?: string): void {
    if (this.faulty.has(component)) return;
    this.faulty.add(component);
    if (component.owner) this.onFault?.(component.owner, component, otherWorld);
  }

  /** Whether a scale of 0 leaves colliders no volume in this world. */
  private flat(scale: Vec3): boolean {
    return !colliderHasVolume(this.backend.kind === "2d" ? "box2d" : "box", scale);
  }

  /**
   * Every collider an actor's own components supply, sized by its world `scale`. An actor or component shrunk to 0 on an
   * axis (Tween Actor Scale) supplies none until it grows again; a Blocking Volume keeps its least thickness.
   */
  private collectOwnColliders(
    actor: Actor,
    bodyId: string,
    scale: Vec3,
    colliders: Map<string, ColliderDesc>,
  ): void {
    const shrunkAway = this.flat(scale);
    for (const component of actor.components) {
      if (
        component.classId !== "ColliderComponent" ||
        component.destroyed ||
        component.owner !== actor ||
        shrunkAway
      ) {
        continue;
      }
      // One whose shape only the other Physics World has does nothing; the actor's others, and the game, go on.
      const otherWorld = otherWorldShape(component.getVariable("shape"), this.backend.kind);
      if (otherWorld) {
        this.tellOnce(component, otherWorld);
        continue;
      }
      const local = componentActorTransform(component);
      if (this.flat(local.scale)) continue;
      const collider = this.ordinaryCollider(component);
      // A Light Only Collider casts 2D light shadows only (`SpriteTileColliders.lightOutlines`): no physics collider.
      if (collider.blocks === "light") continue;
      if (collider.shape.kind === "sprite") {
        this.tiles.collectSpriteCollider(actor, component, local, collider, bodyId, scale, colliders);
        continue;
      }
      const shape = collider.shape;
      const baked = this.bakePlaced(component, local, scale, (place, actorScale) =>
        this.geometry(component, "ordinary").prepare(shape, place, actorScale));
      const id = componentColliderPhysicsId(actor.guid, component.guid);
      colliders.set(id, {
        id,
        bodyId,
        shape: baked.shape,
        friction: collider.friction,
        restitution: collider.restitution,
        isTrigger: collider.isTrigger,
        ...this.collisionFilter(collider, component.getVariable("collisionPreset")),
        translation: baked.translation,
        rotation: baked.rotation,
      });
    }

    const blocking = actor.components.find(
      (component) =>
        component.classId === "BlockingVolumeComponent" &&
        !component.destroyed &&
        component.owner === actor,
    );
    if (blocking)
      this.collectBlockingVolumeCollider(actor, bodyId, blocking, scale, colliders);
    if (shrunkAway) return;
    this.tiles.collectTilemaps(actor, bodyId, scale, colliders);
    this.meshes.collectMeshColliders(actor, bodyId, scale, colliders);
    this.meshes.collectLandscapeColliders(actor, bodyId, scale, colliders);
    this.meshes.collectDynamicMeshColliders(actor, bodyId, scale, colliders);
    // Adding buoyancy alone is enough for a physical float. Authored collision wins.
    const buoyancy = actor.components.find((c) => c.classId === "WaterBuoyancyComponent" && !c.destroyed && c.owner === actor);
    const float = buoyancy && componentActorTransform(buoyancy);
    if (this.backend.kind === "3d" && colliders.size === 0 && float && !this.flat(float.scale)) {
      const props = normalizeWaterBuoyancy(Object.fromEntries(buoyancy.variables));
      const collider = parseColliderProperties({}, "3d");
      const baked = this.bakePlaced(buoyancy, float, scale, (place, actorScale) => {
        const transform = { ...place, position: { ...place.position } };
        const offset = rotateVector(transform.rotation, { x: props.offset[0] * transform.scale.x, y: props.offset[1] * transform.scale.y, z: props.offset[2] * transform.scale.z });
        transform.position.x += offset.x; transform.position.y += offset.y; transform.position.z += offset.z;
        return this.geometry(buoyancy, "water").prepare({ kind: "box", halfExtents: { x: props.width / 2, y: props.height / 2, z: props.length / 2 } }, transform, actorScale);
      });
      const id = componentColliderPhysicsId(actor.guid, buoyancy.guid);
      colliders.set(id, { ...collider, ...baked, id, bodyId });
    }
  }

  /** A hosted child's solid colliders, moved into the host's body frame. */
  private collectHostedColliders(
    host: Actor,
    bodyId: string,
    { actor, relative }: HostedShape,
    colliders: Map<string, ColliderDesc>,
  ): void {
    const own = this.hostedScratch;
    own.clear();
    // Collected exactly as the child's own body would be, then re-attached.
    this.collectOwnColliders(actor, `body:${actor.guid}`, { ...relative.scale }, own);
    // Native bodies use unit rotations, as the child's own body did.
    const rotation = unitQuaternion(relative.rotation);
    for (const collider of own.values()) {
      if (collider.isTrigger) continue;
      const offset = collider.translation
        ? rotateQuatVec(rotation, collider.translation)
        : { x: 0, y: 0, z: 0 };
      const id = hostedColliderPhysicsId(collider.id, host.guid);
      colliders.set(id, {
        ...collider,
        id,
        bodyId,
        actorId: actor.guid,
        translation: {
          x: relative.position.x + offset.x,
          y: relative.position.y + offset.y,
          z: relative.position.z + offset.z,
        },
        rotation: collider.rotation ? multiplyQuatsRaw(rotation, collider.rotation) : rotation,
      });
    }
    own.clear();
  }

  /**
   * Written into reusable scratch; the caller copies it only when it changed.
   * A host also covers each hosted child: its pose in the host frame (which
   * ignores the host's world pose) and its collision components.
   */
  private describe(
    actor: Actor,
    drive: MovementDrive | null,
    world: Transform,
    triggersOnly: boolean,
    hosted: readonly HostedShape[] | undefined,
  ): DescriptorScratch {
    const descriptor = this.collisionScratch;
    descriptor.begin();
    descriptor.push(actor);
    if (drive) {
      const rotation = uprightCapsuleRotation(world.rotation, this.capsuleRotation);
      // Movement's own capsule is a fixed world size: visual frames, local component transforms and scale cannot
      // change it. One taken from a Collider follows that Collider's size, position and scale.
      const capsule = this.movementCapsule(actor, drive.component, world.scale);
      descriptor.push(drive.component);
      descriptor.push(drive.dynamic);
      descriptor.push(capsule.radius);
      descriptor.push(capsule.height);
      descriptor.push(capsule.center.x);
      descriptor.push(capsule.center.y);
      descriptor.push(capsule.center.z);
      descriptor.push(rotation.x);
      descriptor.push(rotation.y);
      descriptor.push(rotation.z);
      descriptor.push(rotation.w);
    }
    if (!drive || drive.dynamic) {
      const scale = world.scale;
      descriptor.push(actorParentGuid(actor));
      descriptor.push(scale.x);
      descriptor.push(scale.y);
      descriptor.push(scale.z);
      descriptor.push(triggersOnly);
      this.pushComponentDescriptors(descriptor, actor);
    }
    if (hosted)
      for (const { actor: child, relative } of hosted) {
        descriptor.push(child);
        descriptor.pushTransform(relative);
        this.pushComponentDescriptors(descriptor, child);
      }
    return descriptor;
  }

  private pushComponentDescriptors(descriptor: DescriptorScratch, actor: Actor): void {
    for (const component of actor.components) {
      if (!COLLISION_DESCRIPTOR_CLASSES.has(component.classId)) continue;
      descriptor.push(component);
      descriptor.push(component.owner);
      descriptor.push(component.destroyed);
      descriptor.push(component.parentId);
      descriptor.push(componentAssetGuid(component));
      // Its place on the actor, so moving a parent component rebuilds it too.
      descriptor.pushTransform(componentActorTransform(component));
      if (component.destroyed) continue;
      if (component.classId === "DynamicRuntimeMeshComponent")
        for (const value of dynamicMeshCollisionDescriptor(component))
          descriptor.push(value);
      // Landscape's own collision variables follow the shared ones.
      const variables = this.descriptorVariables(component);
      for (let index = 0; index < variables.length; index++) descriptor.push(variables[index]);
      if (component.classId === "MeshComponent")
        this.meshes.pushMeshDescriptor(descriptor, component);
      if (component.classId === "TilemapComponent")
        this.tiles.pushTilemapDescriptor(descriptor, component);
      if (component.classId === "SpriteComponent")
        this.tiles.pushSpriteDescriptor(descriptor, actor, component);
    }
  }

  /**
   * The component's descriptor variables. They are read again only after a
   * write advanced its variables revision (a map without one, NaN, always
   * re-reads), so a steady collider reads none and its descriptor is unchanged.
   */
  private descriptorVariables(component: ActorComponent): readonly unknown[] {
    const revision = component.variablesRevision;
    let cached = this.variablesByComponent.get(component);
    if (cached?.revision === revision) return cached.values;
    // A component's class never changes, so neither does its list of names.
    const names = component.classId === "LandscapeComponent"
      ? LANDSCAPE_DESCRIPTOR_VARIABLES
      : COLLISION_DESCRIPTOR_VARIABLES;
    if (!cached) this.variablesByComponent.set(component, cached = { revision: Number.NaN, values: [] });
    for (let index = 0; index < names.length; index++) cached.values[index] = component.getVariable(names[index]!);
    cached.revision = revision;
    return cached.values;
  }

  private collectBlockingVolumeCollider(
    actor: Actor,
    bodyId: string,
    component: Actor["components"][number],
    scale: Vec3,
    colliders: Map<string, ColliderDesc>,
  ): void {
    // A 1 m box at scale 1, never thinner than 10 cm.
    const hx = Math.max(Math.abs(scale.x) * VOLUME_UNIT_SIZE / 2, MIN_BLOCKING_VOLUME_HALF_EXTENT);
    const hy = Math.max(Math.abs(scale.y) * VOLUME_UNIT_SIZE / 2, MIN_BLOCKING_VOLUME_HALF_EXTENT);
    const hz = Math.max(Math.abs(scale.z) * VOLUME_UNIT_SIZE / 2, MIN_BLOCKING_VOLUME_HALF_EXTENT);
    const id = componentColliderPhysicsId(actor.guid, component.guid);
    colliders.set(id, {
      id,
      bodyId,
      shape:
        this.backend.kind === "2d"
          ? { kind: "box2d", halfExtents: { x: hx, y: hy } }
          : { kind: "box", halfExtents: { x: hx, y: hy, z: hz } },
      friction: 0.5,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 0xffffffff,
    });
  }
}

function sameColliderDescriptor(
  a: ColliderDesc | undefined,
  b: ColliderDesc,
): boolean {
  return (
    !!a &&
    a.shape === b.shape &&
    a.friction === b.friction &&
    a.restitution === b.restitution &&
    a.isTrigger === b.isTrigger &&
    a.layer === b.layer &&
    a.mask === b.mask &&
    (a.overlapMask ?? 0) === (b.overlapMask ?? 0) &&
    a.translation?.x === b.translation?.x &&
    a.translation?.y === b.translation?.y &&
    a.translation?.z === b.translation?.z &&
    a.rotation?.x === b.rotation?.x &&
    a.rotation?.y === b.rotation?.y &&
    a.rotation?.z === b.rotation?.z &&
    a.rotation?.w === b.rotation?.w
  );
}

/** Components whose inspector edits rebuild their owner's colliders. */
export const COLLIDER_REFRESH_CLASSES = new Set([
  "MeshComponent",
  "DynamicRuntimeMeshComponent",
  "LandscapeComponent",
  "ColliderComponent",
  "SpriteComponent",
  "TilemapComponent",
  "BlockingVolumeComponent",
]);

const COLLISION_DESCRIPTOR_CLASSES = new Set([
  "ColliderComponent",
  "MeshComponent",
  "DynamicRuntimeMeshComponent",
  "LandscapeComponent",
  "SpriteComponent",
  "TilemapComponent",
  "BlockingVolumeComponent",
  "WaterBuoyancyComponent",
  "MovementComponent",
]);

const COLLISION_DESCRIPTOR_VARIABLES = [
  "shape",
  "friction",
  "restitution",
  "isTrigger",
  "layer",
  "mask",
  "overlapMask",
  "collisionPreset",
  "blocks",
  "collisionMode",
  "meshKind",
  "assetGuid",
  "width",
  "length",
  "height",
  "offset",
  "radius",
] as const;

const LANDSCAPE_DESCRIPTOR_VARIABLES = [
  ...COLLISION_DESCRIPTOR_VARIABLES,
  "collisionsEnabled",
  "depth",
  "subdivisions",
  "heights",
  "data",
] as const;

const WORLD_UP: Vec3 = { x: 0, y: 1, z: 0 };
/** The actor scale of a pose that already holds it (`PhysicsColliderSets.bakePlaced`); never written. */
const UNIT_SCALE: Vec3 = { x: 1, y: 1, z: 1 };
const inverseScratch: PhysicsTransform["rotation"] = { x: 0, y: 0, z: 0, w: 1 };
const upScratch: Vec3 = { x: 0, y: 0, z: 0 };

/**
 * An upright capsule needs an axis correction, never a twist around that axis.
 * Written into `out`; the per-tick descriptor passes reused storage.
 */
function uprightCapsuleRotation(
  rotation: PhysicsTransform["rotation"],
  out: PhysicsTransform["rotation"] = { x: 0, y: 0, z: 0, w: 1 },
): PhysicsTransform["rotation"] {
  const up = rotateVectorRawInto(inverseQuaternionInto(rotation, inverseScratch), WORLD_UP.x, WORLD_UP.y, WORLD_UP.z, upScratch);
  const length = Math.hypot(up.x, up.y, up.z);
  if (length === 0) return setQuaternion(out, 0, 0, 0, 1);
  const x = up.z / length, z = -up.x / length, w = 1 + up.y / length;
  const norm = Math.hypot(x, z, w);
  if (norm < 1e-8) return setQuaternion(out, 1, 0, 0, 0);
  return setQuaternion(out, x === 0 ? 0 : x / norm, 0, z === 0 ? 0 : z / norm, w / norm);
}

function setQuaternion(
  out: PhysicsTransform["rotation"],
  x: number,
  y: number,
  z: number,
  w: number,
): PhysicsTransform["rotation"] {
  out.x = x;
  out.y = y;
  out.z = z;
  out.w = w;
  return out;
}
