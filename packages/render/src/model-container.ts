import "./gltf-loader";
import type { AssetContainer, InstantiatedEntries } from "@babylonjs/core/assetContainer";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { MorphTargetManager } from "@babylonjs/core/Morph/morphTargetManager";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { GLTFLoaderAnimationStartMode } from "@babylonjs/loaders/glTF/glTFFileLoader";
import {
  gltfAnimationClips,
  gltfNodeName,
  type GlbBrowseAnimation,
} from "@haptic/assets";
import { gltfLoaderExtension, packedGltfBytes } from "./model-mesh";

/** glTF primitive `mode`s that draw triangles: a list (the default), a strip and a fan. */
const GLTF_TRIANGLES = 4;
const GLTF_TRIANGLE_STRIP = 5;
const GLTF_TRIANGLE_FAN = 6;
const PRIMITIVE_POINTER = /^\/meshes\/(\d+)\/primitives\/(\d+)$/;
type GltfJson = { materials?: unknown[]; meshes?: Array<{ primitives?: Array<{ material?: unknown; mode?: unknown }> }> };
type PrimitiveHost = { _internalMetadata?: { gltf?: { pointers?: unknown } } };
/** Each loaded primitive's glTF material index, keyed by the metadata object its clones and instances share. */
const primitiveMaterials = new WeakMap<object, number | null>();

/**
 * The glTF material a Model's mesh draws with in its file, which names its Material slot: null for none, undefined
 * for a mesh no glTF primitive made. A file without materials draws every primitive with its one slot, 0.
 */
export function modelMaterialIndexOf(mesh: AbstractMesh): number | null | undefined {
  const metadata = (mesh as PrimitiveHost)._internalMetadata;
  return metadata ? primitiveMaterials.get(metadata) : undefined;
}

/**
 * Tag a materialized blueprint mesh with the glTF primitive material index its source had,
 * stored on `_internalMetadata` so clones and instances inherit the exact same slot mapping.
 */
export function setModelMaterialIndex(mesh: AbstractMesh, materialIndex: number | null): void {
  const host = mesh as PrimitiveHost;
  host._internalMetadata ??= {};
  primitiveMaterials.set(host._internalMetadata, materialIndex);
}

/**
 * Note each primitive's material index, and give it what a Material draws: a triangle list. Babylon keeps a primitive's
 * draw mode on its material, which the load skips, so every mesh draws as a list: strips and fans are written out as
 * one, and points and lines lose their geometry (hiding the mesh would not last, as an actor's visibility sets its meshes').
 */
function notePrimitives(container: Pick<AssetContainer, "meshes" | "geometries">, json: GltfJson): void {
  const hasMaterials = (json.materials?.length ?? 0) > 0;
  for (const mesh of container.meshes) {
    const metadata = (mesh as PrimitiveHost)._internalMetadata;
    const pointers = metadata?.gltf?.pointers;
    const match = Array.isArray(pointers)
      ? pointers.map((pointer) => typeof pointer === "string" ? PRIMITIVE_POINTER.exec(pointer) : null).find(Boolean)
      : null;
    if (!metadata || !match) continue;
    const primitive = json.meshes?.[Number(match[1])]?.primitives?.[Number(match[2])];
    primitiveMaterials.set(metadata, typeof primitive?.material === "number" ? primitive.material : hasMaterials ? null : 0);
    const mode = typeof primitive?.mode === "number" ? primitive.mode : GLTF_TRIANGLES;
    if (mode === GLTF_TRIANGLES || !(mesh instanceof Mesh) || !mesh.geometry) continue;
    if (mode === GLTF_TRIANGLE_STRIP || mode === GLTF_TRIANGLE_FAN) {
      const order = mesh.isUnIndexed ? null : mesh.getIndices();
      const listed = triangleList(mode, order, order?.length ?? mesh.getTotalVertices());
      mesh.isUnIndexed = false;
      mesh.setIndices(listed, mesh.getTotalVertices());
    } else {
      const { geometry } = mesh;
      container.geometries = container.geometries.filter((entry) => entry !== geometry);
      geometry.dispose();
    }
  }
}

/** The triangles a strip or fan of `count` corners draws, as glTF 2.0 orders them, so each keeps its front face. */
function triangleList(mode: number, order: ArrayLike<number> | null, count: number): number[] {
  const corner = (at: number) => order ? order[at]! : at;
  const list: number[] = [];
  for (let i = 0; i + 2 < count; i++) {
    if (mode === GLTF_TRIANGLE_STRIP) list.push(corner(i), corner(i + 1 + (i % 2)), corner(i + 2 - (i % 2)));
    else list.push(corner(i + 1), corner(i + 2), corner(0));
  }
  return list;
}

/**
 * Every mesh of a Material that reads vertex colors needs them: a missing buffer reads as zero, which draws black, where
 * glTF takes white. The colors get four components, as the engine's own meshes have, and the Material alone says what
 * their alpha does, where Babylon would blend an opaque mesh by it.
 */
function completeVertexColors(container: Pick<AssetContainer, "meshes">): void {
  const meshes = container.meshes.filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.getTotalVertices() > 0);
  const colored = new Set(meshes.filter((mesh) => mesh.isVerticesDataPresent(VertexBuffer.ColorKind)).map(modelMaterialIndexOf));
  for (const mesh of meshes) {
    if (!colored.has(modelMaterialIndexOf(mesh))) continue;
    mesh.hasVertexAlpha = false;
    const buffer = mesh.getVertexBuffer(VertexBuffer.ColorKind);
    if (buffer?.getSize() === 4) continue;
    const colors = new Float32Array(mesh.getTotalVertices() * 4).fill(1);
    const rgb = buffer && mesh.getVerticesData(VertexBuffer.ColorKind);
    if (rgb) for (let vertex = 0; vertex * 4 < colors.length; vertex++) for (let c = 0; c < 3; c++) colors[vertex * 4 + c] = rgb[vertex * 3 + c]!;
    mesh.setVerticesData(VertexBuffer.ColorKind, colors, false, 4);
  }
}

/**
 * glTF shades a triangle mesh without NORMAL flat. Surface Materials read the normal attribute, and a missing buffer
 * reads as zero, which lights nothing: the mesh draws black. Indexed meshes are unfolded into faces; unindexed ones
 * already are.
 */
function addMissingFlatNormals(container: Pick<AssetContainer, "meshes">): void {
  for (const mesh of container.meshes) {
    if (!(mesh instanceof Mesh) || mesh.isVerticesDataPresent(VertexBuffer.NormalKind)) continue;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) continue;
    if (!mesh.isUnIndexed) {
      // Babylon flattens a normal buffer it finds, and unfolds the skin and morph streams in step.
      mesh.setVerticesData(VertexBuffer.NormalKind, new Float32Array(positions.length), false, 3);
      mesh.convertToFlatShadedMesh();
      continue;
    }
    const normals = new Float32Array(positions.length);
    for (let at = 0; at + 8 < positions.length; at += 9) {
      const corner = Vector3.FromArray(positions, at);
      const along = Vector3.FromArray(positions, at + 3).subtractInPlace(corner);
      const across = Vector3.FromArray(positions, at + 6).subtractInPlace(corner);
      const normal = Vector3.Cross(along, across).normalize();
      for (let vertex = 0; vertex < 3; vertex++) normal.toArray(normals, at + vertex * 3);
    }
    mesh.setVerticesData(VertexBuffer.NormalKind, normals, false, 3);
  }
}

/**
 * Load the authored model pose, without the file's materials: a Model draws its meshes with its slots' Materials
 * (`applyModelMaterialSlots`). Playback belongs to the caller, never the loader.
 */
export async function loadModelContainer(
  scene: Scene,
  bytes: Uint8Array,
  name: string,
) {
  let clips: GlbBrowseAnimation[] = [];
  let json: GltfJson = {};
  const targetFps = 60;
  const container = await LoadAssetContainerAsync(
    packedGltfBytes(bytes),
    scene,
    {
      pluginExtension: gltfLoaderExtension(bytes),
      name,
      pluginOptions: {
        gltf: {
          animationStartMode: GLTFLoaderAnimationStartMode.NONE,
          targetFps,
          skipMaterials: true,
          onParsed: (data) => {
            json = data.json as GltfJson;
            clips = gltfAnimationClips(data.json as Record<string, unknown>);
            const animations =
              (data.json as { animations?: { name?: string }[] }).animations ??
              [];
            for (const [index, animation] of animations.entries())
              animation.name = clips[index]!.name;
            // Under the names the import gives their bones, which Skeletons, sockets and retargeting look them up by.
            for (const [index, node] of ((data.json as { nodes?: { name?: string }[] }).nodes ?? []).entries())
              node.name = gltfNodeName(node, index);
          },
        },
      },
    },
  );
  notePrimitives(container, json);
  completeVertexColors(container);
  addMissingFlatNormals(container);
  // glTF normalizes groups to frame zero, inserting a leading hold for DCC takes.
  // Keep source keys intact but play/seek only the authored range of each take.
  const byName = new Map(clips.map((clip) => [clip.name, clip]));
  for (const group of container.animationGroups) {
    const clip = byName.get(group.name);
    if (!clip) continue;
    if (clip.durationMs !== undefined) {
      group.from = ((clip.startTimeMs ?? 0) / 1000) * targetFps;
      group.to = group.from + (clip.durationMs / 1000) * targetFps;
    }
  }
  return container;
}

/**
 * An instance of a loaded Model with meshes of its own. Babylon clones each morph target manager (and its texture) with
 * its mesh, but neither the mesh nor the entries dispose it: this instance's `dispose` does.
 */
export function instantiateModelContainer(
  container: AssetContainer,
  nameOf: (sourceName: string) => string,
): InstantiatedEntries {
  const instance = container.instantiateModelsToScene(nameOf, false, { doNotInstantiate: true });
  const morphs = new Set<MorphTargetManager>();
  for (const root of instance.rootNodes) {
    // Read now: a disposed mesh no longer names its manager.
    for (const node of [root, ...root.getChildMeshes(false)]) {
      if (node instanceof Mesh && node.morphTargetManager) morphs.add(node.morphTargetManager);
    }
  }
  if (morphs.size > 0) {
    const disposeEntries = instance.dispose.bind(instance);
    instance.dispose = () => {
      disposeEntries();
      for (const morph of morphs) morph.dispose();
      morphs.clear();
    };
  }
  return instance;
}

/** Parent every loaded node that has no parent yet under `parent`. */
export function parentContainerRoots(
  parent: Node,
  container: {
    rootNodes?: readonly Node[];
    transformNodes: readonly TransformNode[];
    meshes: readonly AbstractMesh[];
  },
): void {
  const candidates = [
    ...(container.rootNodes ?? []),
    ...container.transformNodes,
    ...container.meshes,
  ];
  const seen = new Set<Node>();
  for (const node of candidates) {
    if (seen.has(node) || node === parent) continue;
    seen.add(node);
    if (!node.parent) node.parent = parent;
  }
}
