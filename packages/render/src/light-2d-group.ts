import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import type { Light2DBinding } from "@haptic/core";
import { add2DLight, add2DOccluder, setOccluderPose, setOccluderShapes, type Light2DRecord, type Occluder2DRecord } from "./lights-2d";

const part = Matrix.Identity();
const world = Matrix.Identity();
const up = Vector3.Zero();

/** One 2D light: its authored values, its local chain, and its record in the Scene's block. */
class Light2DOwner {
  readonly record: Light2DRecord;
  private readonly local = Matrix.Identity();
  private readonly remove: () => void;
  private bindingError: string | undefined;

  constructor(scene: Scene, binding: Light2DBinding) {
    this.record = { properties: binding.properties, x: 0, y: 0, directionX: 0, directionY: 1 };
    this.remove = add2DLight(scene, this.record);
    this.update(binding);
  }

  update(binding: Light2DBinding): void {
    this.record.properties = binding.properties;
    this.bindingError = binding.error;
    Matrix.IdentityToRef(this.local);
    for (const transform of binding.transforms) {
      Matrix.ComposeToRef(Vector3.FromArray(transform.scale), Quaternion.FromArray(transform.rotation), Vector3.FromArray(transform.position), part);
      this.local.multiplyToRef(part, this.local);
    }
  }

  /** Poses the light from its actor's world: position, and its +Y projected onto the XY plane. */
  setWorld(actorWorld: Matrix): void {
    this.local.multiplyToRef(actorWorld, world);
    const m = world.m;
    Vector3.TransformNormalFromFloatsToRef(0, 1, 0, world, up);
    const length = Math.hypot(up.x, up.y);
    const record = this.record;
    record.error = this.bindingError ?? (!m.every(Number.isFinite) ? "2D Light requires a finite transform." : undefined);
    record.x = m[12]!;
    record.y = m[13]!;
    // A light whose +Y points along Z (turned out of the plane) keeps the plane's up.
    record.directionX = length > 0.000001 ? up.x / length : 0;
    record.directionY = length > 0.000001 ? up.y / length : 1;
  }

  dispose(): void { this.remove(); }
}

/** One actor's 2D lights, posed from its world matrix whether or not its render meshes have arrived. */
export class Light2DGroup {
  readonly owners = new Map<string, Light2DOwner>();
  private readonly world = Matrix.Identity();
  private signature = "";
  private readonly scene: Scene;

  constructor(scene: Scene) { this.scene = scene; }

  /** Applies `bindings`; returns whether anything changed. */
  update(bindings: readonly Light2DBinding[]): boolean {
    const signature = JSON.stringify(bindings);
    if (signature === this.signature) return false;
    const live = new Set(bindings.map((binding) => binding.id));
    for (const [id, owner] of this.owners) if (!live.has(id)) { owner.dispose(); this.owners.delete(id); }
    for (const binding of bindings) {
      let owner = this.owners.get(binding.id);
      if (!owner) { owner = new Light2DOwner(this.scene, binding); this.owners.set(binding.id, owner); }
      else owner.update(binding);
      owner.setWorld(this.world);
    }
    this.signature = signature;
    return true;
  }

  setWorld(actorWorld: Matrix): void {
    this.world.copyFrom(actorWorld);
    for (const owner of this.owners.values()) owner.setWorld(actorWorld);
  }

  /** Turns the group's lights off while their actor is hidden. */
  setHidden(hidden: boolean): void {
    for (const owner of this.owners.values()) owner.record.hidden = hidden;
  }

  /** The record of the light with component `id`, if the group holds it. */
  record(id: string): Light2DRecord | undefined {
    return this.owners.get(id)?.record;
  }

  dispose(): void {
    for (const owner of this.owners.values()) owner.dispose();
    this.owners.clear();
    this.signature = "";
  }
}

/**
 * An actor's 2D shadow casters, given in its own frame before its world scale and posed from its root's world: the
 * world's translation and rotation about Z pose the record, and its 2D linear part (scale, mirrors included) is baked
 * into the outlines whenever it changes.
 */
export class Occluder2DGroup {
  private readonly record: Occluder2DRecord = { shapes: [], x: 0, y: 0, angle: 0, dirty: true, world: [] };
  private readonly remove: () => void;
  private signature = "";
  private local: Occluder2DRecord["shapes"] = [];
  private body: Occluder2DRecord["shapes"] = [];
  private hidden = false;
  /** The world's 2D linear part the record's outlines were baked with. */
  private readonly linear = [1, 0, 0, 1];

  constructor(scene: Scene) { this.remove = add2DOccluder(scene, this.record); }

  /**
   * Applies the actor's outlines, and `bodyShapes` already in its body's frame and scale (posed, never scaled);
   * returns whether they changed.
   */
  update(shapes: Occluder2DRecord["shapes"], bodyShapes: Occluder2DRecord["shapes"] = []): boolean {
    const signature = JSON.stringify([shapes, bodyShapes]);
    if (signature === this.signature) return false;
    this.signature = signature;
    this.local = shapes;
    this.body = bodyShapes;
    this.bake();
    return true;
  }

  setWorld(world: Matrix): void {
    const m = world.m;
    const linear = this.linear;
    if (linear[0] !== m[0] || linear[1] !== m[1] || linear[2] !== m[4] || linear[3] !== m[5]) {
      linear[0] = m[0]!; linear[1] = m[1]!; linear[2] = m[4]!; linear[3] = m[5]!;
      this.bake();
    }
    setOccluderPose(this.record, m[12]!, m[13]!, Math.atan2(m[1]!, m[0]!));
  }

  /** Casts nothing while the actor is hidden, as a hidden mesh casts no shadow in 3D. */
  setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    this.bake();
  }

  /** The local outlines through the world's linear part, turned back by the pose angle the record applies; none while hidden. */
  private bake(): void {
    if (this.hidden) { setOccluderShapes(this.record, []); return; }
    const [a, b, c, d] = this.linear as [number, number, number, number];
    const angle = Math.atan2(b, a);
    const cos = Math.cos(-angle), sin = Math.sin(-angle);
    setOccluderShapes(this.record, [...this.local.map((shape) => {
      const points = new Array<number>(shape.points.length);
      for (let index = 0; index < shape.points.length; index += 2) {
        const x = shape.points[index]!, y = shape.points[index + 1]!;
        // Babylon rows: the X axis maps to (a, b), the Y axis to (c, d).
        const wx = x * a + y * c, wy = x * b + y * d;
        points[index] = wx * cos - wy * sin;
        points[index + 1] = wx * sin + wy * cos;
      }
      return { ...shape, points };
    }), ...this.body]);
  }

  dispose(): void { this.remove(); }
}
