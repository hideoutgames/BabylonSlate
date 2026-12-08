import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { CreatePlaneVertexData } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Scene } from "@babylonjs/core/scene";
import { overlayLayoutUnits, painterRevision, painterTextureSize, parsePainter2DProperties, type Painter2DProperties, type PainterColor, type PainterCommand, type PainterPathSegment } from "@haptic/core";
import { resampleMaterialTexture, trackMaterialTexture } from "./nearest-textures";
import { applyOverlayVisualStyle } from "./overlay-visual-style";
import { setUnlitMaterial, type UnlitMaterialKey } from "./unlit-material";

/** The painter's canvas, blended, from both sides, fogged with the world. */
const PAINTER_MATERIAL: UnlitMaterialKey = { textured: true, backFaceCulling: false, fog: true, role: "world" };

type PaintContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
function rgba([r, g, b, a]: PainterColor): string { return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`; }

function tracePath(context: PaintContext, path: readonly PainterPathSegment[]): void {
  context.beginPath();
  for (const segment of path) {
    switch (segment.kind) {
      case "move": context.moveTo(...segment.point); break;
      case "line": context.lineTo(...segment.point); break;
      case "quadratic": context.quadraticCurveTo(...segment.control, ...segment.point); break;
      case "bezier": context.bezierCurveTo(...segment.control1, ...segment.control2, ...segment.point); break;
      case "ellipse": context.ellipse(...segment.center, ...segment.radius, segment.rotation, segment.start, segment.end, segment.anticlockwise); break;
      case "close": context.closePath(); break;
    }
  }
}

/** Replays a complete component stream. Clip state never escapes this painter or replay. */
function paint2DCommands(context: PaintContext, commands: readonly PainterCommand[], width: number, height: number, worldWidth: number, worldHeight: number): void {
  context.save();
  let maskDepth = 0;
  try {
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, width, height);
    context.setTransform(width / worldWidth, 0, 0, -height / worldHeight, width / 2, height / 2);
    context.globalAlpha = 1;
    context.globalCompositeOperation = "source-over";
    for (const command of commands) {
      if (command.kind === "popMask") { if (maskDepth > 0) { context.restore(); maskDepth--; } continue; }
      tracePath(context, command.path);
      if (command.kind === "pushMask") { context.save(); context.clip(command.fillRule); maskDepth++; continue; }
      if (command.kind === "cutout") {
        context.save(); context.globalCompositeOperation = "destination-out"; context.fillStyle = "#fff"; context.fill(command.fillRule); context.restore(); continue;
      }
      context.fillStyle = rgba(command.style.fillColor);
      context.strokeStyle = rgba(command.style.strokeColor);
      context.lineWidth = command.style.strokeWidth;
      context.lineCap = command.style.lineCap;
      context.lineJoin = command.style.lineJoin;
      if (command.fill) context.fill(command.fillRule);
      if (command.stroke && command.style.strokeWidth > 0) context.stroke();
    }
  } finally {
    while (maskDepth-- > 0) context.restore();
    context.restore();
  }
}

type PainterVisual = {
  texture: DynamicTexture;
  /** As drawn: Width and Height in layer units. */
  properties: Painter2DProperties;
  /** The layer's Pixels Per Unit, which turns the stored Width and Height (pixels) into layer units. */
  layerPixelsPerUnit: number | undefined;
  /** Inputs of the replay the canvas and its upload currently reflect; unset until one completes. `revision` is the runtime's stamp on those commands, when it sent one. */
  painted?: { commands: PainterCommand[]; revision?: number; width: number; height: number; textureWidth: number; textureHeight: number };
};
const visuals = new WeakMap<Mesh, PainterVisual>();

/** Equality of parsed command data (numbers, strings, booleans, arrays and plain objects). */
function samePainterData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((value, index) => samePainterData(value, b[index]));
  if (Array.isArray(b)) return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && samePainterData(left[key], right[key]));
}

function textureSizeFor(scene: Scene, properties: Painter2DProperties): { width: number; height: number } {
  return painterTextureSize(properties.width, properties.height, properties.pixelsPerUnit, Math.min(4096, scene.getEngine().getCaps().maxTextureSize || 4096));
}

/**
 * A painter's properties as it draws them: its stored Width and Height (pixels) in layer units at the layer's Pixels Per
 * Unit. Drawing positions and Stroke Width are layer units already.
 */
function drawnPainterProperties(properties: Painter2DProperties, layerPixelsPerUnit: number | undefined): Painter2DProperties {
  return { ...properties, width: overlayLayoutUnits(properties.width, layerPixelsPerUnit), height: overlayLayoutUnits(properties.height, layerPixelsPerUnit) };
}

export function createPainter2DMesh(scene: Scene, name: string, value: unknown, layerPixelsPerUnit?: number): Mesh {
  const properties = drawnPainterProperties(parsePainter2DProperties(value), layerPixelsPerUnit);
  const mesh = MeshBuilder.CreatePlane(name, { width: properties.width, height: properties.height }, scene);
  mesh.metadata = { ...(mesh.metadata ?? {}), painter2d: true };
  let texture: DynamicTexture | undefined;
  mesh.onDisposeObservable.addOnce(() => { visuals.delete(mesh); texture?.dispose(); });
  try {
    texture = new DynamicTexture(`${name}-painter-canvas`, textureSizeFor(scene, properties), scene, false, Texture.BILINEAR_SAMPLINGMODE);
    texture.hasAlpha = true;
    texture.wrapU = Texture.CLAMP_ADDRESSMODE;
    texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    // A canvas a Material samples: Nearest Texture Filtering draws its texels square, like any other.
    trackMaterialTexture(scene.getEngine(), texture, undefined);
    setUnlitMaterial(mesh, PAINTER_MATERIAL, {
      texture, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: true, textureAlpha: true, twoSided: false,
    });
    visuals.set(mesh, { texture, properties, layerPixelsPerUnit });
    updatePainter2DMesh(mesh, value);
    applyOverlayVisualStyle(mesh, value);
    return mesh;
  } catch (error) { mesh.dispose(); throw error; }
}

/**
 * Drawing updates retain the plane, material and texture rather than rebuilding
 * the actor. A new world size reshapes the plane, and a new texel size resizes
 * the canvas texture, before the stream is replayed. A stream the canvas already
 * shows at the same sizes is neither replayed nor uploaded again. The runtime
 * stamps its payloads with a revision of the command stream: an equal revision
 * is taken as the same stream, so its commands are neither parsed nor compared,
 * and a payload with a different or no revision is compared with the canvas's.
 */
export function updatePainter2DMesh(mesh: Mesh, value: unknown): boolean {
  const visual = visuals.get(mesh);
  if (!visual || mesh.isDisposed()) return false;
  const painted = visual.painted;
  const revision = painterRevision(value);
  const sameRevision = painted !== undefined && revision !== undefined && painted.revision === revision;
  const properties = drawnPainterProperties(sameRevision
    ? { ...parsePainter2DProperties({ ...value as Record<string, unknown>, commands: [] }), commands: painted.commands }
    : parsePainter2DProperties(value), visual.layerPixelsPerUnit);
  if (properties.width !== visual.properties.width || properties.height !== visual.properties.height) {
    CreatePlaneVertexData({ width: properties.width, height: properties.height }).applyToMesh(mesh);
    // Babylon builds the new bounds at the origin and moves them with the next world matrix it computes, which a
    // frozen one (a Play slot's root between snapshots that move it) never is: move them here.
    mesh.refreshBoundingInfo();
  }
  const wanted = textureSizeFor(mesh.getScene(), properties);
  const current = visual.texture.getSize();
  if (wanted.width !== current.width || wanted.height !== current.height) {
    visual.texture.scaleTo(wanted.width, wanted.height);
    resampleMaterialTexture(mesh.getEngine(), visual.texture);
  }
  const size = visual.texture.getSize();
  if (painted && painted.width === properties.width && painted.height === properties.height &&
    painted.textureWidth === size.width && painted.textureHeight === size.height &&
    (sameRevision || samePainterData(painted.commands, properties.commands))) {
    visual.properties = properties;
    if (revision !== undefined) painted.revision = revision;
    return true;
  }
  // A replay that throws leaves the canvas partly drawn, so nothing counts as shown until the upload completes.
  visual.painted = undefined;
  paint2DCommands(visual.texture.getContext() as PaintContext, properties.commands, size.width, size.height, properties.width, properties.height);
  visual.properties = properties;
  visual.texture.update();
  visual.painted = { commands: properties.commands, revision, width: properties.width, height: properties.height, textureWidth: size.width, textureHeight: size.height };
  return true;
}
