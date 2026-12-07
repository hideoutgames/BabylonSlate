import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateLines } from "@babylonjs/core/Meshes/Builders/linesBuilder";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import type { UtilityLayerRenderer } from "@babylonjs/core/Rendering/utilityLayerRenderer";
import { componentSurface, type SerializedActor } from "@haptic/core";
import {
  boundsOfSources,
  fillOverlayBoxSources,
  recordLayoutInputs,
  sameLayoutInputs,
  type LayoutInputs,
  type OverlayBoxLocalBounds,
} from "./overlay-transform-box";
import type { RenderScheduler } from "./render-scheduler";
import { renderLayoutWorldMatrix } from "./render-transform";
import { SELECTION_COLOR } from "./selection-style";

/**
 * Whether the editor outlines a selected actor by its bounds rectangle instead of its silhouette: a 2D element, whose
 * transparent areas (a text's glyph gaps, a sprite's clear pixels) are part of what it is. Any actor with a 3D surface
 * keeps its silhouette. In a Scene Layer (`overlay`) every other actor is a 2D element, layout containers included,
 * which draw nothing but have a laid-out rectangle; in a world viewport only actors that draw a 2D surface (Sprite,
 * Tilemap) are.
 */
export function outlinesActorBounds(actor: Pick<SerializedActor, "components"> | undefined, overlay: boolean): boolean {
  if (!actor) return false;
  let flat = false;
  for (const component of actor.components) {
    const surface = componentSurface(component.classId);
    if (surface === "3d") return false;
    if (surface === "2d") flat = true;
  }
  return flat || overlay;
}

/**
 * The four corners of an element's bounds rectangle in world space, counter-clockwise from its local minimum: the
 * rectangle the 2D transform box frames (`fillOverlayBoxSources`), so a 2D Text's text box and a slotted element's
 * laid-out slot, in `origin`'s laid-out frame. Its rotation and scale apply, so the rectangle is oriented.
 */
export function selectionBoundsCorners(origin: AbstractMesh, visuals: readonly AbstractMesh[], sources: AbstractMesh[] = []): Vector3[] {
  const bounds = boundsOfSources(origin, fillOverlayBoxSources(sources, origin, visuals));
  return worldCorners(origin, bounds);
}

const scratchWorld = new Matrix();

function worldCorners(origin: AbstractMesh, { minX, maxX, minY, maxY }: OverlayBoxLocalBounds, into?: Vector3[]): Vector3[] {
  const world = renderLayoutWorldMatrix(origin, scratchWorld);
  const corners = into ?? [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  const local: [number, number][] = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]];
  for (let index = 0; index < 5; index++) {
    Vector3.TransformCoordinatesFromFloatsToRef(local[index]![0], local[index]![1], 0, world, corners[index]!);
  }
  return corners;
}

/** One selected 2D element: its actor root and the visuals its bounds are read from (`EditorSceneSync.visualMeshesForActor`). */
export interface SelectionBoundsTarget {
  origin: AbstractMesh;
  visuals: readonly AbstractMesh[];
}

/** The selection's bounds rectangles, one per element, drawn as the 2D box draws its frame. */
export interface SelectionBoundsOutlines {
  /** Replaces the outlined elements; an empty list draws nothing and costs nothing per frame. */
  set(targets: readonly SelectionBoundsTarget[]): void;
  dispose(): void;
}

type Outline = SelectionBoundsTarget & { lines: LinesMesh; points: Vector3[]; sources: AbstractMesh[]; inputs: LayoutInputs; laidOut: LayoutInputs };

/**
 * Draws a selected 2D element's outline as its bounds rectangle, in the selection colour, on the editor's utility
 * layer: lines one pixel wide whatever the zoom, over the scene as the gizmos are. Editor viewports only; Play never
 * builds it. Each frame re-lays a rectangle only when what its bounds read has changed.
 */
export function createSelectionBoundsOutlines(layer: UtilityLayerRenderer, scheduler?: Pick<RenderScheduler, "invalidate">): SelectionBoundsOutlines {
  const util = layer.utilityLayerScene;
  let outlines: Outline[] = [];
  const layout = (outline: Outline, force: boolean) => {
    const { origin, visuals, sources, inputs, laidOut } = outline;
    if (origin.isDisposed()) return;
    fillOverlayBoxSources(sources, origin, visuals);
    if (!force) {
      recordLayoutInputs(inputs, origin, sources, 0);
      if (sameLayoutInputs(inputs, laidOut)) return;
    }
    origin.computeWorldMatrix(true);
    worldCorners(origin, boundsOfSources(origin, sources), outline.points);
    CreateLines(outline.lines.name, { points: outline.points, instance: outline.lines });
    recordLayoutInputs(laidOut, origin, sources, 0);
  };
  const observer = util.onBeforeRenderObservable.add(() => {
    for (const outline of outlines) layout(outline, false);
  });
  const clear = () => {
    for (const outline of outlines) outline.lines.dispose();
    outlines = [];
  };
  return {
    set(targets) {
      const same = targets.length === outlines.length && targets.every((target, index) => {
        const outline = outlines[index]!;
        return outline.origin === target.origin && outline.visuals.length === target.visuals.length &&
          target.visuals.every((visual, at) => visual === outline.visuals[at]);
      });
      if (same) return;
      clear();
      outlines = targets.map((target, index) => {
        const points = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
        const lines = CreateLines(`selection-bounds-outline-${index}`, { points, updatable: true }, util);
        lines.color = SELECTION_COLOR;
        lines.isPickable = false;
        // Its positions are rewritten in place, so its bounds would go stale for the utility layer's culling.
        lines.alwaysSelectAsActiveMesh = true;
        const outline: Outline = { origin: target.origin, visuals: [...target.visuals], lines, points, sources: [],
          inputs: { numbers: [], refs: [] }, laidOut: { numbers: [], refs: [] } };
        layout(outline, true);
        return outline;
      });
      scheduler?.invalidate("selection");
    },
    dispose() {
      util.onBeforeRenderObservable.remove(observer);
      clear();
    },
  };
}
