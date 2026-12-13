import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateLineSystem } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import type { Scene } from "@babylonjs/core/scene";
import type { EditorCameraBounds2D } from "./editor-grid";
import { markEditorHelperMesh } from "./helper-mesh";
import { SELECTION_COLOR } from "./selection-style";
import { RENDERING_GROUP } from "./sorting";

/** A Preview Size's view frame: light, so it reads apart from the orange canvas frame. */
const VIEW_FRAME_COLOR = new Color3(0.85, 0.85, 0.9);
/** In front of every 2D visual (a smaller Z draws nearer the 2D camera). */
const GUIDE_Z = -50;

export type CanvasGuides = { frames: readonly EditorCameraBounds2D[]; ticks: ReadonlyArray<readonly [number, number, number, number]> };

/**
 * A Scene Layer tab's Canvas guides: a Preview Size's view frames and the selected elements' anchor ticks, drawn as
 * lines that nothing picks. Each call replaces what it drew.
 */
export class CanvasGuideLines {
  private frames: LinesMesh | null = null;
  private ticks: LinesMesh | null = null;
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
    const tickLines = guides.ticks.map(([x1, y1, x2, y2]) => [new Vector3(x1, y1, GUIDE_Z), new Vector3(x2, y2, GUIDE_Z)]);
    if (tickLines.length > 0) this.ticks = this.lines("canvasGuides:ticks", tickLines, SELECTION_COLOR);
  }

  clear(): void {
    this.frames?.dispose();
    this.ticks?.dispose();
    this.frames = this.ticks = null;
  }

  private lines(name: string, lines: Vector3[][], color: Color3): LinesMesh {
    const mesh = CreateLineSystem(name, { lines }, this.scene);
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
