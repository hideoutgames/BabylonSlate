import type { Camera } from "@babylonjs/core/Cameras/camera";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

/** Numbers kept of each mesh: its world box, rendering group, `alphaIndex` and what it does. */
const FIELDS = 9;

/**
 * What a plan (`sprite-cover-order.ts`) was last made of, asked once a frame: the view and, of each visual given, what
 * names it in the order, where it is and whether it draws, blends or neither. The plan holds while none of it changes.
 * A frame allocates nothing.
 */
export class CoverInputs {
  private camera: Camera | null = null;
  private readonly view = new Float64Array(16);
  private readonly meshes: (AbstractMesh | null)[] = [];
  private readonly names: string[] = [];
  private readonly metadata: unknown[] = [];
  private numbers = new Float64Array(FIELDS * 16);
  private count = 0;
  private at = 0;
  private same = false;

  /** Starts this frame's: the view that `camera` draws now. */
  begin(camera: Camera): void {
    camera.getProjectionMatrix();
    const m = camera.getTransformationMatrix().m, { view } = this;
    this.same &&= camera === this.camera;
    this.camera = camera;
    for (let index = 0; index < 16; index += 1) if (view[index] !== m[index]) {
      view[index] = m[index]!;
      this.same = false;
    }
    this.at = 0;
  }

  /** The next visual, in the order of the frame before, and what it does: a number the caller chooses. */
  add(mesh: AbstractMesh, does: number): void {
    const index = this.at++, at = index * FIELDS, { minimumWorld: min, maximumWorld: max } = mesh.getBoundingInfo().boundingBox;
    if (at === this.numbers.length) {
      const numbers = new Float64Array(at * 2);
      numbers.set(this.numbers);
      this.numbers = numbers;
    }
    const n = this.numbers;
    if (this.meshes[index] === mesh && this.names[index] === mesh.name && this.metadata[index] === mesh.metadata && n[at] === min.x && n[at + 1] === min.y && n[at + 2] === min.z &&
      n[at + 3] === max.x && n[at + 4] === max.y && n[at + 5] === max.z && n[at + 6] === mesh.renderingGroupId && n[at + 7] === mesh.alphaIndex && n[at + 8] === does) return;
    this.same = false;
    this.meshes[index] = mesh; this.names[index] = mesh.name; this.metadata[index] = mesh.metadata;
    n[at] = min.x; n[at + 1] = min.y; n[at + 2] = min.z; n[at + 3] = max.x; n[at + 4] = max.y; n[at + 5] = max.z;
    n[at + 6] = mesh.renderingGroupId; n[at + 7] = mesh.alphaIndex; n[at + 8] = does;
  }

  /** All are given: whether everything is as it was. */
  end(): boolean {
    const same = this.same && this.at === this.count;
    for (let index = this.at; index < this.count; index += 1) this.meshes[index] = this.metadata[index] = null;
    this.count = this.at;
    this.same = true;
    return same;
  }

  /** Nothing is planned: the next frame that plans starts afresh, and no mesh is named meanwhile. */
  forget(): void {
    for (let index = 0; index < this.count; index += 1) this.meshes[index] = this.metadata[index] = null;
    this.count = 0;
    this.camera = null;
    this.same = false;
  }
}
