import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Vector2 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import type { Scene } from "@babylonjs/core/scene";
import { PolygonMeshBuilder } from "@babylonjs/core/Meshes/polygonMesh";
import {
  CreateTextShapePaths,
  type IFontData,
} from "@babylonjs/core/Meshes/Builders/textBuilder";
import earcut from "earcut";
import {
  parseText3DProperties,
  type Text3DAlignment,
  type Text3DProperties,
} from "@haptic/core";
import {
  bundledAsciiTypeFace,
  parseTypeFaceJson,
} from "./default-typeface";
import type { MeshAssetContext } from "./mesh-assets";
import { setUnlitMaterial, type UnlitBinding, type UnlitMaterialKey } from "./unlit-material";
import { VisualBundle } from "./visual-bundle";

const TEXT3D_RESOLUTION = 4;
/** Max cached CPU 3D text geometries per font (zero GPU memory held between Scenes). */
const TEXT3D_GEOMETRY_CACHE_MAX = 256;
// Keyed by the cached chunk instance; CreateTextShapePaths only reads the font.
const parsedTypeFaces = new WeakMap<Uint8Array, IFontData | null>();

interface CachedText3DGeometry {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array | Uint32Array;
}

const text3DGeometryCache = new WeakMap<IFontData, Map<string, CachedText3DGeometry | null>>();

function getCachedText3DGeometry(font: IFontData, key: string): CachedText3DGeometry | null | undefined {
  const byFont = text3DGeometryCache.get(font);
  if (!byFont || !byFont.has(key)) return undefined;
  const hit = byFont.get(key)!;
  // Touch LRU order.
  byFont.delete(key);
  byFont.set(key, hit);
  return hit;
}

function putCachedText3DGeometry(font: IFontData, key: string, value: CachedText3DGeometry | null): void {
  let byFont = text3DGeometryCache.get(font);
  if (!byFont) {
    byFont = new Map();
    text3DGeometryCache.set(font, byFont);
  }
  byFont.delete(key);
  byFont.set(key, value);
  while (byFont.size > TEXT3D_GEOMETRY_CACHE_MAX) {
    const oldest = byFont.keys().next().value;
    if (oldest === undefined) break;
    byFont.delete(oldest);
  }
}

function materializeText3DGeometry(scene: Scene, name: string, cached: CachedText3DGeometry): Mesh {
  const mesh = new Mesh(name, scene);
  const vd = new VertexData();
  // Slice defensively so in-place mesh edits or baking cannot mutate the shared CPU cache entry.
  vd.positions = cached.positions.slice();
  vd.normals = cached.normals.slice();
  vd.uvs = cached.uvs.slice();
  vd.indices = cached.indices.slice();
  vd.applyToMesh(mesh);
  return mesh;
}

export function resolveText3DFontData(
  properties: Text3DProperties,
  assets?: MeshAssetContext,
): { font: IFontData; bundled: boolean } {
  const guid = properties.fontAssetGuid;
  if (guid) {
    const bytes = assets?.fontFacetypeBytes?.get(guid);
    if (bytes) {
      let parsed = parsedTypeFaces.get(bytes);
      if (parsed === undefined) {
        parsed = parseTypeFaceJson(bytes);
        parsedTypeFaces.set(bytes, parsed);
      }
      if (parsed) return { font: parsed, bundled: false };
    }
  }
  return { font: bundledAsciiTypeFace, bundled: true };
}

/** 3D Text draws from both sides, fogged with the world. */
const TEXT3D_MATERIAL: UnlitMaterialKey = { textured: false, backFaceCulling: false, fog: true, role: "world" };

function text3DBinding(color: readonly [number, number, number]): UnlitBinding {
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return {
    texture: null, color: [clamp(color[0]), clamp(color[1]), clamp(color[2])], alpha: 1, cutoff: 0, blend: false, textureAlpha: false,
  };
}

function applyText3DVisual(mesh: Mesh, binding: UnlitBinding): Mesh {
  setUnlitMaterial(mesh, TEXT3D_MATERIAL, binding);
  mesh.receiveShadows = false;
  mesh.metadata = { ...(mesh.metadata ?? {}), text3d: true };
  return mesh;
}

/** One character's flat triangles in font units, its origin at the pen, built once per font. */
interface Text3DGlyph {
  advance: number;
  /** x and y per vertex. */
  points: number[];
  uvs: number[];
  indices: number[];
}

/** Characters kept per font: more than any alphabet, and a bound for text that walks a whole CJK font. */
const TEXT3D_GLYPH_CACHE_MAX = 2048;
/** Null for a character the font draws nothing for, without even an advance. */
const text3DGlyphs = new WeakMap<IFontData, Map<string, Text3DGlyph | null>>();

function buildText3DGlyph(font: IFontData, char: string, scene: Scene): Text3DGlyph | null {
  const source = font.glyphs[char] || font.glyphs["?"];
  if (!source) return null;
  const glyph: Text3DGlyph = { advance: source.ha, points: [], uvs: [], indices: [] };
  // At the font's own resolution the shape's scale is one: font units.
  for (const shapePath of CreateTextShapePaths(char, font.resolution, TEXT3D_RESOLUTION, font)) {
    // Each hole belongs to the contour that contains it; a hole inside no
    // contour is never punched into an unrelated one.
    const holes = shapePath.holes.slice();
    for (const path of shapePath.paths) {
      const contour = path.getPoints().map((point) => new Vector2(point.x, point.y));
      if (contour.length < 3) continue;
      if (contour[0]!.equalsWithEpsilon(contour[contour.length - 1]!, 1e-8)) contour.pop();
      const builder = new PolygonMeshBuilder("text3d-glyph", contour, scene, earcut);
      for (const hole of holes.slice()) {
        const points = hole.getPoints();
        if (!points.some((point) => path.isPointInside(point))) continue;
        builder.addHole(points.map((point) => new Vector2(point.x, point.y)));
        holes.splice(holes.indexOf(hole), 1);
      }
      const polygon = builder.buildVertexData();
      const first = glyph.points.length / 2;
      const positions = polygon.positions!;
      for (let i = 0; i < positions.length; i += 3) glyph.points.push(positions[i]!, positions[i + 2]!);
      for (const uv of polygon.uvs!) glyph.uvs.push(uv);
      for (const index of polygon.indices!) glyph.indices.push(first + index);
    }
  }
  return glyph;
}

function text3DGlyph(font: IFontData, char: string, scene: Scene): Text3DGlyph | null {
  let glyphs = text3DGlyphs.get(font);
  if (!glyphs) text3DGlyphs.set(font, glyphs = new Map());
  let glyph = glyphs.get(char);
  if (glyph === undefined) {
    if (glyphs.size >= TEXT3D_GLYPH_CACHE_MAX) glyphs.clear();
    glyphs.set(char, glyph = buildText3DGlyph(font, char, scene));
  }
  return glyph;
}

/**
 * The text's triangles standing in the XY plane, facing the way Babylon's own text does: every line aligned along X,
 * centred on Y and Z. Null for a text that draws nothing.
 */
function layOutText3D(scene: Scene, text: string, size: number, font: IFontData, alignment: Text3DAlignment): CachedText3DGeometry | null {
  const scale = size / font.resolution;
  const lineHeight = (font.boundingBox.yMax - font.boundingBox.yMin + font.underlineThickness) * scale;
  const placed: { glyph: Text3DGlyph; x: number; y: number; line: number }[] = [];
  /** What each line draws along X, from its start. */
  const lines: { minX: number; maxX: number }[] = [{ minX: Infinity, maxX: -Infinity }];
  let penX = 0;
  let penY = 0;
  let vertices = 0;
  let indexCount = 0;
  for (const char of text) {
    if (char === "\n") {
      penX = 0;
      penY -= lineHeight;
      lines.push({ minX: Infinity, maxX: -Infinity });
      continue;
    }
    const glyph = text3DGlyph(font, char, scene);
    if (!glyph) continue;
    if (glyph.points.length > 0) {
      placed.push({ glyph, x: penX, y: penY, line: lines.length - 1 });
      const line = lines.at(-1)!;
      for (let i = 0; i < glyph.points.length; i += 2) {
        line.minX = Math.min(line.minX, glyph.points[i]! * scale + penX);
        line.maxX = Math.max(line.maxX, glyph.points[i]! * scale + penX);
      }
      vertices += glyph.points.length / 2;
      indexCount += glyph.indices.length;
    }
    penX += glyph.advance * scale;
  }
  if (vertices === 0) return null;
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const uvs = new Float32Array(vertices * 2);
  const indices = vertices > 0xffff ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  // Left keeps the lines' starts under each other, the leftmost at the origin.
  const start = -lines.reduce((least, line) => Math.min(least, line.minX), Infinity);
  const alignX = lines.map((line) => alignment === "left" ? start : alignment === "right" ? -line.maxX : -(line.minX + line.maxX) / 2);
  let minY = Infinity;
  let maxY = -Infinity;
  let vertex = 0;
  let index = 0;
  for (const { glyph, x, y, line } of placed) {
    for (const local of glyph.indices) indices[index++] = vertex + local;
    uvs.set(glyph.uvs, vertex * 2);
    for (let i = 0; i < glyph.points.length; i += 2, vertex += 1) {
      const px = glyph.points[i]! * scale + x + alignX[line]!;
      const py = glyph.points[i + 1]! * scale + y;
      positions[vertex * 3] = px;
      positions[vertex * 3 + 1] = py;
      normals[vertex * 3 + 2] = -1;
      minY = Math.min(minY, py);
      maxY = Math.max(maxY, py);
    }
  }
  // Babylon's own text keeps its middle half its height above the origin; Haptic's text always has.
  const alignY = -(minY + maxY) / 2 + (maxY - minY) / 2;
  for (let i = 1; i < positions.length; i += 3) positions[i]! += alignY;
  return { positions, normals, uvs, indices };
}

function normalizeText3DNewlines(text: string): string {
  return text.replace(/\r\n|\r/g, "\n");
}

function createFlatTextMesh(
  scene: Scene,
  name: string,
  text: string,
  size: number,
  font: IFontData,
  alignment: Text3DAlignment,
): Mesh | null {
  const normalized = normalizeText3DNewlines(text);
  const cacheKey = `${normalized}\0${size}\0${alignment}`;
  const cached = getCachedText3DGeometry(font, cacheKey);
  if (cached !== undefined) {
    return cached ? materializeText3DGeometry(scene, name, cached) : null;
  }
  const geometry = layOutText3D(scene, normalized, size, font, alignment);
  putCachedText3DGeometry(font, cacheKey, geometry);
  return geometry ? materializeText3DGeometry(scene, name, geometry) : null;
}

function createFallbackPlane(
  scene: Scene,
  name: string,
  parsed: Text3DProperties,
  binding: UnlitBinding,
): Mesh {
  const mesh = CreatePlane(name, { size: parsed.size }, scene);
  return applyText3DVisual(mesh, binding);
}

export function createText3DMesh(
  scene: Scene,
  name: string,
  properties: unknown,
  assets?: MeshAssetContext,
): Mesh {
  const parsed = parseText3DProperties(properties);
  const { font } = resolveText3DFontData(parsed, assets);
  const text = parsed.text.length > 0 ? parsed.text : " ";
  const bundle = new VisualBundle();
  try {
    const binding = text3DBinding(parsed.color);
    const created = createFlatTextMesh(scene, name, text, parsed.size, font, parsed.alignment);
    let mesh: Mesh;
    if (!created || !created.getVerticesData(VertexBuffer.PositionKind)) {
      created?.dispose();
      mesh = createFallbackPlane(scene, name, parsed, binding);
    } else mesh = applyText3DVisual(created, binding);
    bundle.ownRenderUser(mesh);
    mesh.onDisposeObservable.addOnce(() => bundle.dispose());
    return mesh;
  } catch (error) {
    bundle.dispose();
    throw error;
  }
}
