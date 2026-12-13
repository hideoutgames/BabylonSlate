import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import type { EditorCameraBounds2D } from "./editor-grid";
import { markEditorHelperMesh } from "./helper-mesh";
import { overlayMinTargetWorldSize } from "./overlay-touch-target";
import { SELECTION_COLOR } from "./selection-style";
import { RENDERING_GROUP } from "./sorting";

/** A Preview Size's view frame: light, so it reads apart from the orange canvas frame. */
const VIEW_FRAME_COLOR = new Color3(0.85, 0.85, 0.9);
/** In front of every 2D visual (a smaller Z draws nearer the 2D camera). */
const GUIDE_Z = -50;
/**
 * An anchor tick's width across, in CSS pixels at every zoom and device pixel ratio, as the transform box keeps its
 * handles (11 CSS px squares): a little larger, so a tick on a corner still shows around the handle there.
 */
export const CANVAS_ANCHOR_TICK_PX = 16;

export type CanvasGuides = { frames: readonly EditorCameraBounds2D[]; anchors: ReadonlyArray<readonly [number, number]> };

/** One cross per anchor point, `size` world units across: a horizontal then a vertical segment each. */
export function canvasAnchorTickLines(anchors: CanvasGuides["anchors"], size: number): Vector3[][] {
  const half = size / 2;
  return anchors.flatMap(([x, y]) => [
    [new Vector3(x - half, y, GUIDE_Z), new Vector3(x + half, y, GUIDE_Z)],
    [new Vector3(x, y - half, GUIDE_Z), new Vector3(x, y + half, GUIDE_Z)],
  ]);
}

/** `CANVAS_ANCHOR_TICK_PX` in world units at the scene's 2D camera, as the transform box sizes its handles. */
export function canvasAnchorTickWorldSize(scene: Scene): number {
  const camera = scene.activeCamera;
  const engine = scene.getEngine();
  // CSS pixels, so the device pixel ratio changes nothing; without a laid-out canvas (headless), its render height.
  const cssHeight = engine.getRenderingCanvas()?.clientHeight || engine.getRenderHeight();
  return overlayMinTargetWorldSize(CANVAS_ANCHOR_TICK_PX, cssHeight, Math.abs((camera?.orthoTop ?? 0) - (camera?.orthoBottom ?? 0)));
}

/**
 * A Scene Layer tab's Canvas guides: a Preview Size's view frames and the selected elements' anchor ticks, drawn as
 * lines that nothing picks. Each call replaces what it drew. Ticks keep `CANVAS_ANCHOR_TICK_PX` on screen: before each
 * frame they are rebuilt when the camera's zoom or the canvas height changed their world size.
 */
export class CanvasGuideLines {
  private frames: LinesMesh | null = null;
  private ticks: LinesMesh | null = null;
  private anchors: CanvasGuides["anchors"] = [];
  private tickSize = 0;
  private observer: Observer<Scene> | null = null;
  private readonly scene: Scene;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  set(guides: CanvasGuides): void {
    this.clear();
    const frameLines = guides.frames.map((frame) => {
      const [x, y] = frame.center ?? [0, 0];
      const hw = frame.width / 2, hh = frame.height / 2;
      return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh], [-hw, -hh]].map(([dx, dy]) => new Vector3(x + dx!, y + dy!, GUIDE_Z));
    });
    if (frameLines.length > 0) this.frames = this.lines("canvasGuides:frames", frameLines, VIEW_FRAME_COLOR);
    this.anchors = guides.anchors;
    if (this.anchors.length === 0) return;
    this.syncTicks();
    this.observer = this.scene.onBeforeRenderObservable.add(() => this.syncTicks());
  }

  clear(): void {
    if (this.observer) this.scene.onBeforeRenderObservable.remove(this.observer);
    this.observer = null;
    this.frames?.dispose();
    this.ticks?.dispose();
    this.frames = this.ticks = null;
    this.anchors = [];
    this.tickSize = 0;
  }

  /** Rebuilds the ticks only when their world size moved (a zoom, a resize), so steady frames write nothing. */
  private syncTicks(): void {
    const size = canvasAnchorTickWorldSize(this.scene);
    if (!(size > 0) || (this.ticks && size === this.tickSize)) return;
    this.tickSize = size;
    const lines = canvasAnchorTickLines(this.anchors, size);
    if (this.ticks) CreateLineSystem("canvasGuides:ticks", { lines, instance: this.ticks }, this.scene);
    else this.ticks = this.lines("canvasGuides:ticks", lines, SELECTION_COLOR, true);
  }

  private lines(name: string, lines: Vector3[][], color: Color3, updatable = false): LinesMesh {
    const mesh = CreateLineSystem(name, { lines, updatable }, this.scene);
    mesh.color = color;
    mesh.isPickable = false;
    mesh.applyFog = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.renderingGroupId = RENDERING_GROUP.foreground;
    mesh.metadata = { editorUnpickable: true };
    markEditorHelperMesh(mesh);
    return mesh;
  }
}
