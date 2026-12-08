import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";
import {
  overlayNineSliceCells,
  overlayPanelDestFromScale,
  overlayPanelDestSize,
  parseOverlayPanelProperties,
  type OverlayPanelProperties,
} from "@haptic/core";
import { applyAlbedoTexture, type MeshAssetContext } from "./mesh-assets";
import {
  applyOverlayUnlitMaterial,
  applyUserInterfaceFallback,
  overlayTextureSize,
} from "./overlay-texture-quad";
import { acceptsUserInterfaceMaterial } from "./user-interface-material";
import { markEmptySurface } from "./overlay-empty-surface";

export type OverlayPanelMeshOptions = OverlayPanelProperties & {
  destWidth?: number;
  destHeight?: number;
};

/** The source the panel slices, in pixels: its Texture's, else its own destination (layer units are design pixels). */
function sourceSizePx(
  properties: OverlayPanelProperties,
  destWidth: number,
  destHeight: number,
  assets?: MeshAssetContext,
): { width: number; height: number } {
  if (properties.source !== "texture" || !properties.textureGuid) {
    return { width: destWidth, height: destHeight };
  }
  return overlayTextureSize(properties.textureGuid, assets?.textureBytes, assets?.texturePixelSizes);
}

/** 9-slice unlit overlay panel used by editor Preview and Play `2dpanel`. */
export function createOverlayPanelMesh(
  scene: Scene,
  name: string,
  properties: OverlayPanelMeshOptions,
  assets?: MeshAssetContext,
): Mesh {
  const parsed = parseOverlayPanelProperties(properties);
  const dest = overlayPanelDestFromScale(
    typeof properties.destWidth === "number" ? properties.destWidth : 1,
    typeof properties.destHeight === "number" ? properties.destHeight : 1,
  );
  // The panel slices in layer units (design pixels): its corners keep one design pixel per texel.
  const size = overlayPanelDestSize(dest);
  const src = sourceSizePx(parsed, size.width, size.height, assets);
  const cells = overlayNineSliceCells({
    destWidth: size.width,
    destHeight: size.height,
    srcWidthPx: src.width,
    srcHeightPx: src.height,
    marginLeft: parsed.marginLeft,
    marginRight: parsed.marginRight,
    marginTop: parsed.marginTop,
    marginBottom: parsed.marginBottom,
  });
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vertex = 0;
  // The mesh spans the `OVERLAY_SURFACE_SIZE` square its node's scale (the destination scale) sizes.
  const unitX = 1 / dest.destWidth;
  const unitY = 1 / dest.destHeight;
  for (const cell of cells) {
    if (cell.width <= 1e-8 || cell.height <= 1e-8) continue;
    const x0 = cell.x * unitX;
    const y0 = cell.y * unitY;
    const x1 = (cell.x + cell.width) * unitX;
    const y1 = (cell.y + cell.height) * unitY;
    positions.push(x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0);
    uvs.push(cell.u0, cell.v0, cell.u1, cell.v0, cell.u1, cell.v1, cell.u0, cell.v1);
    indices.push(vertex, vertex + 1, vertex + 2, vertex, vertex + 2, vertex + 3);
    vertex += 4;
  }
  const mesh = new Mesh(name, scene);
  if (positions.length === 0) {
    applyOverlayUnlitMaterial(mesh);
    markEmptySurface(mesh);
    return mesh;
  }
  const vertexData = new VertexData();
  vertexData.positions = positions;
  vertexData.indices = indices;
  vertexData.uvs = uvs;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  vertexData.normals = normals;
  vertexData.applyToMesh(mesh);
  const compiled =
    parsed.source === "material" && parsed.materialGuid
      ? assets?.resolveMaterial?.(parsed.materialGuid, {
          scene,
          unlit: true,
        }) ?? null
      : null;
  // A User Interface Material draws over the fallback look, which draws nothing (`markEmptySurface`); any other
  // Material leaves it. A texture panel with no image draws nothing either.
  if (parsed.source === "material") applyUserInterfaceFallback(mesh);
  else applyOverlayUnlitMaterial(mesh);
  if (parsed.source === "material" || !parsed.textureGuid) markEmptySurface(mesh);
  if (acceptsUserInterfaceMaterial(compiled)) mesh.material = compiled;
  if (parsed.source === "texture") {
    applyAlbedoTexture(mesh, scene, parsed.textureGuid, assets);
  }
  return mesh;
}

export function overlayPanelVisualKind(properties: OverlayPanelMeshOptions): string {
  const parsed = parseOverlayPanelProperties(properties);
  const dest = overlayPanelDestFromScale(
    typeof properties.destWidth === "number" ? properties.destWidth : 1,
    typeof properties.destHeight === "number" ? properties.destHeight : 1,
  );
  return [
    "2dpanel",
    parsed.source,
    parsed.textureGuid ?? "",
    parsed.materialGuid ?? "",
    parsed.marginLeft,
    parsed.marginRight,
    parsed.marginTop,
    parsed.marginBottom,
    parsed.hitTest,
    dest.destWidth,
    dest.destHeight,
  ].join(":");
}
