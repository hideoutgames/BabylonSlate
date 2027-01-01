import { EULER_SCRATCH, KeptRotation, KeptVector, multiplyQuatsRawInto, slerpQuatsScratch, type Transform } from "@haptic/core";
import { quatToPlanarAngle, type BodyPlacement, type PhysicsTransform } from "@haptic/physics";

/** A pose that a physics step writes over and over (`KeptVector`): moving a body allocates none. */
export class KeptPose implements PhysicsTransform {
  readonly position = new KeptVector();
  readonly rotation = new KeptRotation();

  copy({ position: p, rotation: r }: PhysicsTransform): this {
    const { position, rotation } = this;
    position.x = p.x; position.y = p.y; position.z = p.z;
    rotation.x = r.x; rotation.y = r.y; rotation.z = r.z; rotation.w = r.w;
    return this;
  }

  /** Goes `share` of the way from here to `to`, turning the shorter way. */
  approach({ position: p, rotation: r }: PhysicsTransform, share: number): this {
    const { position, rotation } = this;
    position.x += (p.x - position.x) * share; position.y += (p.y - position.y) * share; position.z += (p.z - position.z) * share;
    slerpQuatsScratch(rotation.x, rotation.y, rotation.z, rotation.w, r.x, r.y, r.z, r.w, share);
    rotation.x = EULER_SCRATCH.x; rotation.y = EULER_SCRATCH.y; rotation.z = EULER_SCRATCH.z; rotation.w = EULER_SCRATCH.w;
    return this;
  }

  /** A pose a 2D backend answered takes what that does not hold, the depth (Z-Order) and the turn out of the plane, from `world`. */
  takePlaneOf(world: Transform): this {
    const half = (quatToPlanarAngle(this.rotation) - quatToPlanarAngle(world.rotation)) / 2;
    this.position.z = world.position.z;
    turnScratch.z = Math.sin(half); turnScratch.w = Math.cos(half);
    multiplyQuatsRawInto(turnScratch, world.rotation, this.rotation);
    return this;
  }
}
const turnScratch = new KeptRotation();

/** Where a body is put or sent, kept in the same way. */
export class KeptPlacement implements BodyPlacement {
  bodyId = "";
  readonly transform = new KeptPose();
}

/** Objects handed out one by one and taken back all at once, so a step that needs as many as the last makes none. */
export class KeptPool<T> {
  private readonly kept: T[] = [];
  private used = 0;
  private readonly make: () => T;

  constructor(make: () => T) { this.make = make; }

  take(): T { return (this.kept[this.used++] ??= this.make()); }

  /** What was handed out is free again: nothing may hold on to it. */
  release(): void { this.used = 0; }
}
