import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";

/**
 * Rest pose of one glyph plane inside its text root: the plane a glyph gets as
 * its own mesh (`glyphPlanePositions`), sheared, scaled and translated. A batch
 * bakes this pose into its vertices.
 */
export type GlyphBatchQuad = {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Horizontal shear per unit of height (MSDF italic), about the line at `shearPivot` above the quad's centre. */
  shear: number;
  shearPivot: number;
  scaleX: number;
  scaleY: number;
  /** Atlas rectangle; without one the quad keeps a plane's 0..1 UVs. */
  uvs?: { u0: number; v0: number; u1: number; v1: number };
  /** The glyph's box along its line, from its pen to its advance; its quad without one. */
  pen?: readonly [number, number];
};

/** The quads' extent along their lines, pen to advance (`text2dPenBox`): what a measure of a drawn text reads for a batch. */
export function glyphBatchPenBox(quads: readonly GlyphBatchQuad[]): [number, number] {
  let min = Infinity, max = -Infinity;
  for (let index = 0; index < quads.length; index += 1) {
    const quad = quads[index]!;
    min = Math.min(min, quad.pen?.[0] ?? quad.x - quad.width / 2);
    max = Math.max(max, quad.pen?.[1] ?? quad.x + quad.width / 2);
  }
  return [min, max];
}

/** Corner order of Babylon's `CreatePlane`, which the glyph UVs and winding follow: each corner's x and y. */
const CORNERS = [-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5] as const;

/**
 * Write each quad's four corners (x, y, z) into `positions`. `counterX` and
 * `counterY` shrink the glyph shape about its own centre, as an overlay-box
 * resize does so letters keep their size while the box scales.
 */
export function writeGlyphBatchPositions(
  quads: readonly GlyphBatchQuad[],
  positions: Float32Array,
  counterX = 1,
  counterY = 1,
): void {
  let offset = 0;
  for (let index = 0; index < quads.length; index += 1) {
    const quad = quads[index]!;
    const width = quad.width * quad.scaleX * counterX;
    const height = quad.height * quad.scaleY * counterY;
    const pivot = quad.shearPivot * quad.scaleY * counterY;
    for (let corner = 0; corner < CORNERS.length; corner += 2) {
      const y = CORNERS[corner + 1]! * height;
      positions[offset++] = CORNERS[corner]! * width + (y - pivot) * quad.shear + quad.x;
      positions[offset++] = y + quad.y;
      positions[offset++] = 0;
    }
  }
}

/**
 * A glyph plane's own vertices, as `CreatePlane` gives them, sheared about the line `pivot` above its centre: an
 * italic MSDF glyph leans about its baseline, as a canvas obliques a face. Positions only; the plane keeps its UVs.
 */
export function glyphPlanePositions(width: number, height: number, shear: number, pivot: number): Float32Array {
  const positions = new Float32Array(12);
  writeGlyphBatchPositions([{ x: 0, y: 0, width, height, shear, shearPivot: pivot, scaleX: 1, scaleY: 1 }], positions);
  return positions;
}

const WHOLE_TEXTURE = { u0: 0, v0: 0, u1: 1, v1: 1 } as const;

/** Writes each quad's atlas rectangle into `uvs`, a corner after the other. */
function writeGlyphBatchUvs(quads: readonly GlyphBatchQuad[], uvs: Float32Array): void {
  for (let index = 0, at = 0; index < quads.length; index += 1) {
    const rect = quads[index]!.uvs ?? WHOLE_TEXTURE;
    uvs[at++] = rect.u0; uvs[at++] = rect.v0;
    uvs[at++] = rect.u1; uvs[at++] = rect.v0;
    uvs[at++] = rect.u1; uvs[at++] = rect.v1;
    uvs[at++] = rect.u0; uvs[at++] = rect.v1;
  }
}

/** Four vertices and two triangles per quad, in quad order, like that many plane meshes concatenated. */
export function glyphBatchVertexData(quads: readonly GlyphBatchQuad[]): VertexData {
  const vertices = quads.length * 4;
  const positions = new Float32Array(vertices * 3);
  const normals = new Float32Array(vertices * 3);
  const uvs = new Float32Array(vertices * 2);
  const indices = vertices > 65535 ? new Uint32Array(quads.length * 6) : new Uint16Array(quads.length * 6);
  writeGlyphBatchPositions(quads, positions);
  writeGlyphBatchUvs(quads, uvs);
  for (let index = 0, at = 0; index < quads.length; index += 1) {
    const base = index * 4;
    for (let corner = 0; corner < 4; corner++) normals[(base + corner) * 3 + 2] = -1;
    indices[at++] = base; indices[at++] = base + 1; indices[at++] = base + 2;
    indices[at++] = base; indices[at++] = base + 2; indices[at++] = base + 3;
  }
  const data = new VertexData();
  data.positions = positions;
  data.normals = normals;
  data.uvs = uvs;
  data.indices = indices;
  return data;
}
