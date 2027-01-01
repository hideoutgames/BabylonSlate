import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { joystick2DValue, sceneLayerCanvasToLayer, type OverlayPointerHit } from "@haptic/core";
import { joystick2DMesh, type Joystick2DMesh } from "./joystick2d-mesh";
import type { SceneLayerView } from "./scene-layer-compositor";

type Capture = { visual: Joystick2DMesh; layer: SceneLayerView; actorGuid: unknown; x: number; y: number };

// Pointer moves arrive many times per frame; reuse the projection scratch.
const scratchWorld = new Vector3();
const scratchLocal = new Vector3();
const scratchInverse = new Matrix();

/** Pointer ownership and axis aggregation shared by editor Play and the player. */
export class Joystick2DInput {
  private readonly captures = new Map<number, Capture>();
  private readonly ignoredPointers = new Set<number>();
  private emitted = new Map<string, number>();
  private readonly layerFor: (id: string) => SceneLayerView | undefined;
  private readonly size: () => { width: number; height: number };
  private readonly emit: (controlId: string, value: number) => void;

  constructor(
    layerFor: (id: string) => SceneLayerView | undefined,
    size: () => { width: number; height: number },
    emit: (controlId: string, value: number) => void,
  ) {
    this.layerFor = layerFor;
    this.size = size;
    this.emit = emit;
  }

  owns(pointerId: number): boolean {
    return this.captures.has(pointerId) || this.ignoredPointers.has(pointerId);
  }

  down(pointerId: number, hits: readonly OverlayPointerHit[], x: number, y: number): boolean {
    if (this.captures.has(pointerId)) return true;
    this.refresh();
    for (const hit of hits) {
      if (!hit.joystickMeshName) continue;
      const layer = this.layerFor(hit.layerId);
      const mesh = layer?.scene.getMeshByName(hit.joystickMeshName);
      const visual = mesh ? joystick2DMesh(mesh) : undefined;
      if (!layer || !visual || !this.usable(visual)) continue;
      // A second finger on an occupied stick is consumed without stealing it.
      if ([...this.captures.values()].some(capture => capture.visual === visual)) {
        this.ignoredPointers.add(pointerId);
        return true;
      }
      this.captures.set(pointerId, { visual, layer, actorGuid: visual.mesh.metadata?.overlayActorGuid, x: 0, y: 0 });
      this.watch(pointerId, visual);
      this.move(pointerId, x, y);
      return true;
    }
    return false;
  }

  private readonly disposalHooks = new Map<number, () => void>();

  /** A visual that goes lets go of the stick once the commands at hand are through, if none has taken its place by then. */
  private watch(pointerId: number, { mesh }: Joystick2DMesh): void {
    const observer = mesh.onDisposeObservable.addOnce(() => queueMicrotask(() => this.refresh()));
    // Detach the hook on ordinary release; do not accumulate hooks per gesture.
    this.disposalHooks.set(pointerId, () => mesh.onDisposeObservable.remove(observer));
  }

  /**
   * Whether the player can still use the stick a pointer holds. Its actor's visuals are all built again when another of
   * the actor's components changes: the pointer then holds the new one, pushed as the old one was.
   */
  private held(pointerId: number, capture: Capture): boolean {
    if (this.layerFor(capture.layer.layerId) !== capture.layer) return false;
    const old = capture.visual;
    if (old.mesh.isDisposed()) {
      const mesh = capture.layer.scene.getMeshByName(old.mesh.name), visual = mesh && joystick2DMesh(mesh);
      // Its actor may be gone and another have its place.
      if (!visual || mesh.metadata?.overlayActorGuid !== capture.actorGuid) return false;
      visual.thumb.position.x = old.thumb.position.x;
      visual.thumb.position.y = old.thumb.position.y;
      capture.visual = visual;
      this.watch(pointerId, visual);
      this.publish();
    }
    return this.usable(capture.visual);
  }

  move(pointerId: number, x: number, y: number): boolean {
    if (this.ignoredPointers.has(pointerId)) return true;
    const capture = this.captures.get(pointerId);
    if (!capture) return false;
    if (!this.held(pointerId, capture)) {
      this.release(pointerId);
      return true;
    }
    const { width, height } = this.size();
    const matrix = capture.visual.mesh.computeWorldMatrix(true);
    if (Math.abs(matrix.determinant()) < 1e-12) { this.release(pointerId); return true; }
    // Layer XY and component-local XY can differ through layout, parenting, rotation and scale.
    Vector3.TransformCoordinatesFromFloatsToRef(0, 0, 0, matrix, scratchWorld);
    // A World Layer Component's layer maps the pointer through its quad in the world.
    const point = capture.layer.canvasToLayer
      ? capture.layer.canvasToLayer(x, y, width, height)
      : sceneLayerCanvasToLayer(x, y, width, height, capture.layer.viewBounds, capture.layer.cameraState);
    if (!point) return true;
    scratchWorld.x = point.x;
    scratchWorld.y = point.y;
    matrix.invertToRef(scratchInverse);
    const local = Vector3.TransformCoordinatesToRef(scratchWorld, scratchInverse, scratchLocal);
    const value = joystick2DValue(local.x, local.y, capture.visual.properties);
    capture.x = value.x; capture.y = value.y;
    capture.visual.thumb.position.x = value.offsetX;
    capture.visual.thumb.position.y = value.offsetY;
    this.publish();
    return true;
  }

  release(pointerId: number): boolean {
    if (this.ignoredPointers.delete(pointerId)) return true;
    const capture = this.captures.get(pointerId);
    if (!capture) return false;
    this.captures.delete(pointerId);
    this.disposalHooks.get(pointerId)?.();
    this.disposalHooks.delete(pointerId);
    capture.visual.thumb.position.x = 0;
    capture.visual.thumb.position.y = 0;
    this.publish();
    return true;
  }

  refresh(): void {
    for (const [id, capture] of this.captures) {
      if (!this.held(id, capture)) this.release(id);
    }
  }

  reset(): void {
    for (const id of this.captures.keys()) this.release(id);
    this.ignoredPointers.clear();
  }

  /** One that is off, or that a disabled button holds, takes no input. */
  private usable(visual: Joystick2DMesh): boolean {
    return visual.properties.enabled && !visual.turnedOff && !visual.mesh.isDisposed() && visual.mesh.isEnabled() && visual.mesh.isVisible && visual.mesh.visibility > 0;
  }

  /** Strongest value per control for the pointers currently captured; rebuilt in place by each publish. */
  private values = new Map<string, number>();

  private contribute(control: string, value: number): void {
    if (!this.values.has(control) || Math.abs(value) > Math.abs(this.values.get(control)!)) this.values.set(control, value);
  }

  /** Emits only changes. `emit` must not re-enter the input: the maps below are reused. */
  private publish(): void {
    const values = this.values;
    values.clear();
    for (const { visual, x, y } of this.captures.values()) {
      this.contribute(visual.properties.horizontalControl, x);
      this.contribute(visual.properties.verticalControl, y);
    }
    // Previously emitted controls first, then newly active ones, as one pass over their union.
    for (const [control, previous] of this.emitted) {
      const value = values.get(control) ?? 0;
      if (value !== previous) this.emit(control, value);
    }
    for (const [control, value] of values) {
      if (!this.emitted.has(control) && value !== 0) this.emit(control, value);
    }
    // Swap rather than copy; the old emitted map is cleared by the next publish.
    this.values = this.emitted;
    this.emitted = values;
  }
}
