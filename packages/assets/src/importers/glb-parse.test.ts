import { describe, expect, it } from "vitest";
import {
  embedGlbExternalImages,
  encodeGlbJsonBin,
  gltfAnimationClips,
  ingestGltfForImport,
  MISSING_GLTF_BIN,
  parseGlbForBrowse,
  parseGltfJsonForBrowse,
  splitGlbJsonBin,
  stripUnmatchedGltfImageUris,
} from "./glb-parse";
import { accessorValues } from "../glb-geometry";
import { importModel } from "./model";
import { buildMinimalGlbFixture, ONE_BY_ONE_PNG } from "../test-support/glb-fixtures";
import { webpHeader } from "../test-support/image-headers";

function kenneyStyleSidecarGlb(uri = "Textures/colormap.png"): Uint8Array {
  return encodeGlbJsonBin(
    {
      asset: { version: "2.0" },
      buffers: [{ byteLength: 0 }],
      images: [{ name: "colormap", uri }],
      textures: [{ source: 0 }],
      materials: [
        {
          name: "colormap",
          pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
        },
      ],
    },
    new Uint8Array(0),
  );
}

/** A pack GLB: images 0 and 2 are embedded, image 1 is an external file that was not supplied. */
function packWithMissingImage(json: Record<string, unknown>): Uint8Array {
  const length = ONE_BY_ONE_PNG.byteLength;
  return encodeGlbJsonBin(
    {
      asset: { version: "2.0" },
      buffers: [{ byteLength: length }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: length }],
      images: [
        { name: "albedo", mimeType: "image/png", bufferView: 0 },
        { name: "missing", uri: "Textures/missing.png" },
        { name: "emissive", mimeType: "image/png", bufferView: 0 },
      ],
      ...json,
    },
    ONE_BY_ONE_PNG,
  );
}

/** The glTF loader throws `/textures/N/source: Failed to find index` unless every texture has an image. */
function expectEveryTextureBacked(json: Record<string, unknown>): void {
  const images = (json.images as unknown[] | undefined) ?? [];
  for (const texture of (json.textures as Array<{ source?: number }> | undefined) ?? []) {
    expect(Number.isInteger(texture.source)).toBe(true);
    expect(images[texture.source!]).toBeDefined();
  }
}

describe("parseGlbForBrowse", () => {
  it("extracts materials, embedded images, and animations from a fixture GLB", () => {
    const glb = buildMinimalGlbFixture({
      materialName: "HeroMat",
      animationName: "Walk",
    });
    const browse = parseGlbForBrowse(glb);
    expect(browse).not.toBeNull();
    expect(browse!.materials).toHaveLength(1);
    expect(browse!.materials[0]!.name).toBe("HeroMat");
    expect(browse!.materials[0]!.albedoImageIndex).toBe(0);
    expect(browse!.materials[0]!.unlit).toBe(false);
    expect(browse!.images).toHaveLength(1);
    expect(browse!.images[0]!.bytes.byteLength).toBeGreaterThan(0);
    expect(browse!.animations[0]!.name).toBe("Walk");
  });

  it("parses glTF JSON with a data-URI image", () => {
    const png = buildMinimalGlbFixture(); // unused size; craft small data uri
    void png;
    const dataUri =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const browse = parseGltfJsonForBrowse(
      JSON.stringify({
        asset: { version: "2.0" },
        images: [{ name: "Embedded", uri: dataUri }],
        textures: [{ source: 0 }],
        materials: [
          {
            name: "Mat",
            pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
          },
        ],
        animations: [],
      }),
    );
    expect(browse).not.toBeNull();
    expect(browse!.images[0]!.bytes.byteLength).toBeGreaterThan(0);
    expect(browse!.materials[0]!.albedoImageIndex).toBe(0);
    expect(browse!.materials[0]!.unlit).toBe(false);
  });

  it("marks KHR_materials_unlit as unlit", () => {
    const browse = parseGltfJsonForBrowse(
      JSON.stringify({
        asset: { version: "2.0" },
        materials: [
          {
            name: "Toon",
            pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
            extensions: { KHR_materials_unlit: {} },
          },
        ],
        textures: [{ source: 0 }],
        images: [],
      }),
    );
    expect(browse).not.toBeNull();
    expect(browse!.materials[0]!.unlit).toBe(true);
  });

  it("rejects non-GLB bytes", () => {
    expect(parseGlbForBrowse(new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it("classifies a skin rig from skins.joints", () => {
    const browse = parseGltfJsonForBrowse(
      JSON.stringify({
        asset: { version: "2.0" },
        nodes: [{ name: "Hips" }, { name: "Spine" }, { name: "Mesh", mesh: 0, skin: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        skins: [{ name: "Armature", joints: [0, 1] }],
        animations: [
          {
            name: "Walk",
            channels: [{ target: { node: 0, path: "rotation" }, sampler: 0 }],
            samplers: [{ input: 0, output: 1 }],
          },
        ],
        accessors: [
          { componentType: 5126, type: "SCALAR", count: 2, max: [1.25] },
          { componentType: 5126, type: "VEC4", count: 2 },
        ],
      }),
    );
    expect(browse).not.toBeNull();
    expect(browse!.rigKind).toBe("skin");
    expect(browse!.bones.map((bone) => bone.name)).toEqual(["Hips", "Spine"]);
    expect(browse!.animations[0]).toEqual({ name: "Walk", durationMs: 1250 });
  });

  it("starts a take at a channel keyed only at t = 0", () => {
    const clips = gltfAnimationClips({
      animations: [
        { name: "Wave", samplers: [{ input: 0, output: 2 }, { input: 1, output: 2 }] },
        { name: "Pose", samplers: [{ input: 0, output: 2 }] },
      ],
      accessors: [
        { componentType: 5126, type: "SCALAR", count: 1, min: [0], max: [0] },
        { componentType: 5126, type: "SCALAR", count: 2, min: [0.5], max: [1.5] },
        { componentType: 5126, type: "VEC4", count: 1 },
      ],
    });
    expect(clips).toEqual([{ name: "Wave", durationMs: 1500 }, { name: "Pose" }]);
  });

  it("classifies a hierarchy rig when clips target parented meshes and there is no skin", () => {
    const browse = parseGltfJsonForBrowse(
      JSON.stringify({
        asset: { version: "2.0" },
        nodes: [
          { name: "character", children: [1] },
          { name: "root", children: [2, 3] },
          { name: "torso", mesh: 0 },
          { name: "head", mesh: 1 },
        ],
        meshes: [{ primitives: [] }, { primitives: [] }],
        animations: [
          {
            name: "idle",
            channels: [
              { target: { node: 2, path: "rotation" }, sampler: 0 },
              { target: { node: 3, path: "rotation" }, sampler: 0 },
            ],
            samplers: [{ input: 0, output: 1 }],
          },
        ],
        accessors: [{ componentType: 5126, type: "SCALAR", count: 2, max: [0.5] }],
      }),
    );
    expect(browse!.rigKind).toBe("hierarchy");
    expect(browse!.bones.map((bone) => bone.name)).toEqual(["character", "root", "torso", "head"]);
    expect(browse!.bones.map((bone) => bone.name)).not.toContain("__root__");
    expect(browse!.animations[0]).toEqual({ name: "idle", durationMs: 500 });
  });

  it("does not invent a hierarchy skeleton for two independent animated meshes", () => {
    const browse = parseGltfJsonForBrowse(
      JSON.stringify({
        asset: { version: "2.0" },
        nodes: [
          { name: "crate", mesh: 0 },
          { name: "door", mesh: 1 },
        ],
        meshes: [{ primitives: [] }, { primitives: [] }],
        animations: [
          {
            name: "props",
            channels: [
              { target: { node: 0, path: "rotation" }, sampler: 0 },
              { target: { node: 1, path: "rotation" }, sampler: 0 },
            ],
            samplers: [{ input: 0, output: 1 }],
          },
        ],
        accessors: [{ componentType: 5126, type: "SCALAR", count: 2, max: [1] }],
      }),
    );
    expect(browse!.rigKind).toBe("none");
    expect(browse!.bones.map((bone) => bone.name)).toEqual([]);
  });

  it("limits hierarchy bones to the animated parented-mesh tree", () => {
    const browse = parseGltfJsonForBrowse(
      JSON.stringify({
        asset: { version: "2.0" },
        nodes: [
          { name: "character", children: [1] },
          { name: "root", children: [2, 3] },
          { name: "torso", mesh: 0 },
          { name: "head", mesh: 1 },
          { name: "crate", mesh: 2 },
        ],
        meshes: [{ primitives: [] }, { primitives: [] }, { primitives: [] }],
        animations: [
          {
            name: "idle",
            channels: [
              { target: { node: 2, path: "rotation" }, sampler: 0 },
              { target: { node: 3, path: "rotation" }, sampler: 0 },
            ],
            samplers: [{ input: 0, output: 1 }],
          },
        ],
        accessors: [{ componentType: 5126, type: "SCALAR", count: 2, max: [0.5] }],
      }),
    );
    expect(browse!.rigKind).toBe("hierarchy");
    expect(browse!.bones.map((bone) => bone.name)).toEqual(["character", "root", "torso", "head"]);
  });

  it("does not invent a skeleton for a one-node object clip", () => {
    const browse = parseGltfJsonForBrowse(
      JSON.stringify({
        asset: { version: "2.0" },
        nodes: [{ name: "crate", mesh: 0 }],
        meshes: [{ primitives: [] }],
        animations: [
          {
            name: "spin",
            channels: [{ target: { node: 0, path: "rotation" }, sampler: 0 }],
            samplers: [{ input: 0, output: 1 }],
          },
        ],
      }),
    );
    expect(browse!.rigKind).toBe("none");
    expect(browse!.bones.map((bone) => bone.name)).toEqual([]);
  });

  it("omits a glTF node named __root__ from the bones", () => {
    const browse = parseGltfJsonForBrowse(
      JSON.stringify({
        asset: { version: "2.0" },
        nodes: [
          { name: "__root__", children: [1, 2] },
          { name: "torso", mesh: 0 },
          { name: "head", mesh: 1 },
        ],
        meshes: [{ primitives: [] }, { primitives: [] }],
        animations: [
          {
            name: "idle",
            channels: [
              { target: { node: 1, path: "rotation" }, sampler: 0 },
              { target: { node: 2, path: "rotation" }, sampler: 0 },
            ],
            samplers: [{ input: 0, output: 1 }],
          },
        ],
      }),
    );
    expect(browse!.rigKind).toBe("hierarchy");
    expect(browse!.bones.map((bone) => bone.name)).toEqual(["torso", "head"]);
  });

  it("does not invent a hierarchy skeleton from one targeted ancestor and a single mesh descendant", () => {
    const browse = parseGltfJsonForBrowse(
      JSON.stringify({
        asset: { version: "2.0" },
        nodes: [
          { name: "character", children: [1] },
          { name: "empty", children: [2] },
          { name: "torso", mesh: 0 },
        ],
        meshes: [{ primitives: [] }],
        animations: [
          {
            name: "idle",
            channels: [{ target: { node: 0, path: "rotation" }, sampler: 0 }],
            samplers: [{ input: 0, output: 1 }],
          },
        ],
      }),
    );
    // #361: hierarchy needs two or more parented Mesh parts that share an ancestor.
    expect(browse!.rigKind).toBe("none");
    expect(browse!.bones.map((bone) => bone.name)).toEqual([]);
  });

  it("importModel wires browsable dependents with pixel chunks from GLB", async () => {
    const glb = buildMinimalGlbFixture();
    const results = await importModel(glb, {
      fileName: "hero.glb",
      existingGuids: new Set(),
    });
    const types = results.map((r) => r.type);
    expect(types).toContain("Model");
    expect(types).toContain("Material");
    expect(types).toContain("Texture");
    expect(types).toContain("Animation");
    const texture = results.find((r) => r.type === "Texture")!;
    expect(texture.chunks.some((c) => c.kind === "pixels")).toBe(true);
    const model = results.find((r) => r.type === "Model")!;
    expect(model.payload.textureCount).toBeUndefined();
    expect(model.payload.materialCount).toBeUndefined();
    expect(model.payload.animationCount).toBeUndefined();
    // The clip is its Animation asset; the Model lists no clip names.
    expect("clipNames" in model.payload).toBe(false);
    expect(results.find((r) => r.type === "Animation")!.payload).toMatchObject({ clipName: "FixtureClip" });
    const material = results.find((r) => r.type === "Material")!;
    expect(model.payload.materialSlots).toEqual([
      {
        index: 0,
        name: "FixtureMat",
        materialGuid: material.guid,
      },
    ]);
    expect(material.dependencies).toEqual([texture.guid]);
    const sample = (material.payload.nodes as Array<{ type?: string }>).find(
      (node) => node.type === "texture.sample",
    );
    expect(sample).toBeDefined();
    const animation = results.find((r) => r.type === "Animation")!;
    expect(animation.payload).toMatchObject({
      clipName: "FixtureClip",
      modelGuid: model.guid,
      skeletonGuid: null,
    });
    expect(model.payload.skeletonGuid).toBeNull();
    expect(results.some((r) => r.type === "Skeleton")).toBe(false);
  });

  it("does not invent an Animation dependent when the glTF has no clips", async () => {
    const dataUri =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const results = await importModel(
      new TextEncoder().encode(
        JSON.stringify({
          asset: { version: "2.0" },
          images: [{ name: "Embedded", uri: dataUri }],
          textures: [{ source: 0 }],
          materials: [
            {
              name: "Mat",
              pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
            },
          ],
          animations: [],
        }),
      ),
      { fileName: "statue.gltf", existingGuids: new Set() },
    );
    expect(results.map((r) => r.type).sort()).toEqual([
      "Material",
      "Model",
      "Texture",
    ]);
    const model = results.find((r) => r.type === "Model")!;
    expect(model.payload.skeletonGuid).toBeNull();
  });

  it("imports a Skeleton and Animation rows for a skinned glTF", async () => {
    const results = await importModel(
      new TextEncoder().encode(
        JSON.stringify({
          asset: { version: "2.0" },
          materials: [{ name: "SkinMat" }],
          nodes: [{ name: "Hips", children: [1] }, { name: "Spine" }, { name: "Body", mesh: 0, skin: 0 }],
          meshes: [{ primitives: [{ attributes: {} }] }],
          skins: [{ joints: [0, 1] }],
          animations: [
            {
              name: "Walk",
              channels: [{ target: { node: 0, path: "rotation" }, sampler: 0 }],
              samplers: [{ input: 0, output: 1 }],
            },
          ],
          accessors: [{ max: [1] }],
        }),
      ),
      { fileName: "hero.gltf", existingGuids: new Set() },
    );
    const model = results.find((r) => r.type === "Model")!;
    const skeleton = results.find((r) => r.type === "Skeleton")!;
    const animation = results.find((r) => r.type === "Animation")!;
    expect(skeleton.payload).toMatchObject({ modelGuid: model.guid, kind: "skin" });
    expect((skeleton.payload.bones as Array<{ name: string; parent: string | null }>)
      .map(({ name, parent }) => [name, parent])).toEqual([["Hips", null], ["Spine", "Hips"]]);
    expect(model.payload.skeletonGuid).toBe(skeleton.guid);
    expect(animation.payload).toMatchObject({
      clipName: "Walk",
      modelGuid: model.guid,
      skeletonGuid: skeleton.guid,
      durationMs: 1000,
      clipDurationMs: 1000,
    });
    expect(model.dependencies).toContain(skeleton.guid);
    expect(model.dependencies).toContain(animation.guid);
  });

  it("imports a hierarchy Skeleton for parented-mesh clips", async () => {
    const results = await importModel(
      new TextEncoder().encode(
        JSON.stringify({
          asset: { version: "2.0" },
          materials: [{ name: "Parts" }],
          nodes: [
            { name: "character", children: [1] },
            { name: "root", children: [2, 3] },
            { name: "torso", mesh: 0 },
            { name: "head", mesh: 1 },
          ],
          meshes: [{ primitives: [] }, { primitives: [] }],
          animations: [
            {
              name: "idle",
              channels: [
                { target: { node: 2, path: "rotation" }, sampler: 0 },
                { target: { node: 3, path: "rotation" }, sampler: 0 },
              ],
              samplers: [{ input: 0 }],
            },
          ],
          accessors: [{ max: [0.5] }],
        }),
      ),
      { fileName: "mannequin.gltf", existingGuids: new Set() },
    );
    const skeleton = results.find((r) => r.type === "Skeleton")!;
    expect(skeleton.payload).toMatchObject({ kind: "hierarchy" });
    expect((skeleton.payload.bones as Array<{ name: string; parent: string | null }>).map(({ name, parent }) => [name, parent]))
      .toEqual([["character", null], ["root", "character"], ["torso", "root"], ["head", "root"]]);
  });

  it("imports an animation library with no mesh as a hierarchy Skeleton and its Animations, with no Material", async () => {
    // An FBX animation file converts to animated nodes only: no mesh, no skin.
    const results = await importModel(
      new TextEncoder().encode(
        JSON.stringify({
          asset: { version: "2.0" },
          nodes: [
            { name: "__fbx_root__", children: [1] },
            { name: "Root", children: [2, 4] },
            { name: "Hips", children: [3] },
            { name: "Spine" },
            { name: "LeftFootCtrl" },
          ],
          animations: [
            {
              name: "Root|Idle",
              channels: [
                { target: { node: 2, path: "rotation" }, sampler: 0 },
                { target: { node: 3, path: "rotation" }, sampler: 0 },
              ],
              samplers: [{ input: 0 }],
            },
          ],
          accessors: [{ max: [1.25] }],
        }),
      ),
      { fileName: "idle.gltf", existingGuids: new Set() },
    );
    expect(results.map((r) => r.type).sort()).toEqual(["Animation", "Model", "Skeleton"]);
    const skeleton = results.find((r) => r.type === "Skeleton")!;
    expect(skeleton.payload).toMatchObject({ kind: "hierarchy" });
    // The clips key Hips and Spine rotation, so those hold a pose, not a rest; Root sits under the converter's root.
    expect(skeleton.payload.bones).toEqual([
      { name: "Root", parent: null, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      { name: "Hips", parent: "Root", position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], posed: ["rotation"] },
      { name: "Spine", parent: "Hips", position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], posed: ["rotation"] },
    ]);
    expect(results.find((r) => r.type === "Animation")!.payload).toMatchObject({
      clipName: "Root|Idle",
      durationMs: 1250,
    });
    expect(results.find((r) => r.type === "Model")!.payload).toMatchObject({ materialSlots: [] });
  });

  describe("shared Skeletons", () => {
    const riggedGltf = (jointNames: string[]) => new TextEncoder().encode(JSON.stringify({
      asset: { version: "2.0" },
      nodes: [
        ...jointNames.map((name, index) => ({
          name,
          translation: [0, index === 0 ? 1 : 0.3, 0],
          ...(index + 1 < jointNames.length ? { children: [index + 1] } : {}),
        })),
        { name: "Body", mesh: 0, skin: 0 },
      ],
      meshes: [{ primitives: [] }],
      skins: [{ joints: jointNames.map((_, index) => index) }],
      animations: [{
        name: "Walk",
        channels: [{ target: { node: 0, path: "rotation" }, sampler: 0 }],
        samplers: [{ input: 0 }],
      }],
      accessors: [{ max: [1] }],
    }));
    const existing = (bones: string[]) => ({
      guid: "shared-skeleton",
      name: "Hero_Skeleton",
      payload: {
        modelGuid: "hero-model",
        kind: "skin" as const,
        sockets: [],
        bones: bones.map((name, index) => ({
          name,
          parent: index === 0 ? null : bones[index - 1]!,
          position: [0, index === 0 ? 1 : 0.3, 0] as [number, number, number],
          rotation: [0, 0, 0, 1] as [number, number, number, number],
          scale: [1, 1, 1] as [number, number, number],
        })),
      },
    });

    it("puts a Model whose rig matches an existing Skeleton, and its Animations, on that Skeleton", async () => {
      const results = await importModel(riggedGltf(["Hips", "Spine"]), {
        fileName: "knight.gltf",
        existingGuids: new Set(),
        skeletons: [existing(["Hips", "Spine", "Head"])],
      });
      expect(results.filter((r) => r.type === "Skeleton")).toEqual([]);
      expect(results.find((r) => r.type === "Model")!.payload.skeletonGuid).toBe("shared-skeleton");
      expect(results.find((r) => r.type === "Animation")!.payload.skeletonGuid).toBe("shared-skeleton");
    });

    it("adds a larger rig's extra bones to the Skeleton it joins", async () => {
      const results = await importModel(riggedGltf(["Hips", "Spine", "Head"]), {
        fileName: "knight.gltf",
        existingGuids: new Set(),
        skeletons: [existing(["Hips", "Spine"])],
      });
      const update = results.find((r) => r.type === "Skeleton")!;
      expect(update.attachToGuid).toBe("shared-skeleton");
      expect((update.payload.bones as Array<{ name: string; parent: string | null }>).map(({ name, parent }) => [name, parent]))
        .toEqual([["Hips", null], ["Spine", "Hips"], ["Head", "Spine"]]);
    });

    it("gives a rig with other proportions its own Skeleton", async () => {
      const larger = existing(["Hips", "Spine"]);
      larger.payload.bones[1]!.position = [0, 0.75, 0];
      const results = await importModel(riggedGltf(["Hips", "Spine"]), {
        fileName: "large.gltf",
        existingGuids: new Set(),
        skeletons: [larger],
      });
      const skeleton = results.find((r) => r.type === "Skeleton")!;
      expect(skeleton.attachToGuid).toBeUndefined();
      expect(results.find((r) => r.type === "Model")!.payload.skeletonGuid).toBe(skeleton.guid);
    });
  });

  it("rejects OBJ instead of writing stub Model assets", async () => {
    await expect(
      importModel(new Uint8Array([1]), {
        fileName: "mesh.obj",
        existingGuids: new Set(),
      }),
    ).rejects.toThrow(/GLB or glTF/i);
  });

  it("extracts a bufferView image when glTF omits byteOffset (default 0)", () => {
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
      0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
      0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x05, 0xfe, 0xd4, 0xef, 0x00, 0x00,
      0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const glb = encodeGlbJsonBin(
      {
        asset: { version: "2.0" },
        buffers: [{ byteLength: png.byteLength }],
        bufferViews: [{ buffer: 0, byteLength: png.byteLength }],
        images: [{ mimeType: "image/png", bufferView: 0, name: "Albedo" }],
        textures: [{ source: 0 }],
        materials: [
          {
            name: "Rock",
            pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
          },
        ],
      },
      png,
    );
    const split = splitGlbJsonBin(glb);
    const browse = parseGlbForBrowse(glb);
    expect(browse).not.toBeNull();
    expect(browse!.images).toHaveLength(1);
    expect(browse!.images[0]!.bytes.byteLength).toBe(png.byteLength);
    expect(browse!.images[0]!.bytes).toEqual(png);
    // A view of the file, not a copy of each image.
    expect(browse!.images[0]!.bytes.buffer).toBe(split!.bin.buffer);
    expect(browse!.rigKind).toBe("none");
  });

  it("imports a pixel-art palette model as a Material that samples its uncompressed palette nearest", async () => {
    // A Holiday Pack model: one NEAREST-sampled colormap, read through an identity KHR_texture_transform.
    const glb = encodeGlbJsonBin(
      {
        asset: { version: "2.0" },
        buffers: [{ byteLength: ONE_BY_ONE_PNG.byteLength }],
        bufferViews: [{ buffer: 0, byteLength: ONE_BY_ONE_PNG.byteLength }],
        images: [{ mimeType: "image/png", bufferView: 0, name: "colormap" }],
        samplers: [{ magFilter: 9728, minFilter: 9984 }],
        textures: [{ source: 0, sampler: 0 }],
        materials: [{ name: "colormap", pbrMetallicRoughness: {
          baseColorTexture: { index: 0, extensions: { KHR_texture_transform: { texCoord: 0 } } },
        } }],
      },
      ONE_BY_ONE_PNG,
    );
    const results = await importModel(glb, { fileName: "tree.glb", existingGuids: new Set() });
    const texture = results.find((result) => result.type === "Texture")!;
    expect(texture.payload).toMatchObject({ usage: "pixelArt" });
    expect(texture.payload.compressionState).toBeUndefined();
    const material = results.find((result) => result.type === "Material")!;
    expect(material.payload.importNotice).toBeUndefined();
    const nodes = material.payload.nodes as Array<{ type: string; properties: Record<string, unknown> }>;
    expect(nodes.find((node) => node.type === "texture.sample")?.properties).toMatchObject({ textureGuid: texture.guid, filter: "nearest" });
    expect(results.find((result) => result.type === "Model")!.payload.materialSlots)
      .toEqual([expect.objectContaining({ materialGuid: material.guid })]);
  });

  it("wires a texture whose image only EXT_texture_webp names into its Material, and keeps a texture's own image first", async () => {
    // Header only: the import reads its size and stores its bytes, and never decodes it.
    const webp = webpHeader("VP8L", 4, 4);
    const image = { mimeType: "image/webp", bufferView: 0 };
    const glb = encodeGlbJsonBin(
      {
        asset: { version: "2.0" },
        buffers: [{ byteLength: webp.byteLength }],
        bufferViews: [{ buffer: 0, byteLength: webp.byteLength }],
        extensionsUsed: ["EXT_texture_webp"],
        images: [{ ...image, name: "fallback" }, { ...image, name: "leaf" }, { ...image, name: "palette" }],
        samplers: [{ magFilter: 9728 }],
        textures: [
          { extensions: { EXT_texture_webp: { source: 1 } } },
          { source: 0, extensions: { EXT_texture_webp: { source: 1 } } },
          { sampler: 0, extensions: { EXT_texture_webp: { source: 2 } } },
        ],
        materials: [{ name: "leaf", pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, emissiveTexture: { index: 1 }, occlusionTexture: { index: 2 } }],
      },
      webp,
    );
    expect(parseGlbForBrowse(glb)!.materials[0]).toMatchObject({ albedoImageIndex: 1, textureImages: [1, 0, 2] });
    const results = await importModel(glb, { fileName: "leaf.glb", existingGuids: new Set() });
    const [fallback, leaf, palette] = results.filter((result) => result.type === "Texture");
    const nodes = results.find((result) => result.type === "Material")!.payload.nodes as Array<{ id: string; properties: Record<string, unknown> }>;
    const sampled = (id: string) => nodes.find((node) => node.id === id)?.properties.textureGuid;
    expect([sampled("albedo"), sampled("emission"), sampled("occlusion")]).toEqual([leaf!.guid, fallback!.guid, palette!.guid]);
    // Read only through a nearest sampler, the palette keeps its exact texels.
    expect([fallback, leaf, palette].map((texture) => texture!.payload.usage)).toEqual(["albedo", "albedo", "pixelArt"]);
  });

  it("importModel copies omitted-offset GLB pixels onto a Texture with no Skeleton", async () => {
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
      0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
      0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x05, 0xfe, 0xd4, 0xef, 0x00, 0x00,
      0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const glb = encodeGlbJsonBin(
      {
        asset: { version: "2.0" },
        buffers: [{ byteLength: png.byteLength }],
        bufferViews: [{ buffer: 0, byteLength: png.byteLength }],
        images: [{ mimeType: "image/png", bufferView: 0, name: "Albedo" }],
        textures: [{ source: 0 }],
        materials: [
          {
            name: "Rock",
            pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
          },
        ],
      },
      png,
    );
    const results = await importModel(glb, {
      fileName: "statue.glb",
      existingGuids: new Set(),
    });
    expect(results.some((r) => r.type === "Skeleton")).toBe(false);
    const model = results.find((r) => r.type === "Model")!;
    expect(model.payload.skeletonGuid).toBeNull();
    const texture = results.find((r) => r.type === "Texture")!;
    const pixels = texture.chunks.find((c) => c.kind === "pixels");
    expect(pixels?.data.byteLength).toBe(png.byteLength);
    expect(pixels?.data).toEqual(png);
  });
});

describe("encodeGlbJsonBin", () => {
  it("pads the JSON chunk by UTF-8 bytes so non-ASCII names keep the BIN chunk aligned", () => {
    const bin = Uint8Array.from([1, 2, 3, 4]);
    const glb = encodeGlbJsonBin({ asset: { version: "2.0" }, nodes: [{ name: "é" }] }, bin);
    const jsonLength = new DataView(glb.buffer, glb.byteOffset, glb.byteLength).getUint32(12, true);
    expect(jsonLength % 4).toBe(0);
    const split = splitGlbJsonBin(glb);
    expect(split?.json.nodes).toEqual([{ name: "é" }]);
    expect(split?.bin).toEqual(bin);
  });
});

describe("embedGlbExternalImages", () => {
  it("rewrites an image uri into a bufferView using a sidecar PNG", () => {
    const png = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
      0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
      0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x05, 0xfe, 0xd4, 0xef, 0x00, 0x00,
      0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    const glb = encodeGlbJsonBin(
      {
        asset: { version: "2.0" },
        buffers: [{ byteLength: 0 }],
        images: [{ name: "texture-d", uri: "Textures/texture-d.png" }],
      },
      new Uint8Array(0),
    );
    const embedded = embedGlbExternalImages(glb, {
      "Textures/texture-d.png": png,
    });
    const split = splitGlbJsonBin(embedded);
    expect(split).not.toBeNull();
    const image = (split!.json.images as Array<{ uri?: string; bufferView?: number }>)[0];
    expect(image?.uri).toBeUndefined();
    expect(image?.bufferView).toBe(0);
    const browse = parseGlbForBrowse(embedded);
    expect(browse?.images[0]?.bytes).toEqual(png);
  });

  it("appends several images after the existing BIN, each 4-byte aligned, keeping the BIN's bytes", () => {
    const existing = Uint8Array.from([9, 8, 7, 6]);
    const images = [Uint8Array.from([1, 2, 3]), Uint8Array.from([4, 5, 6, 7, 8]), Uint8Array.from([9])];
    const glb = encodeGlbJsonBin(
      {
        asset: { version: "2.0" },
        buffers: [{ byteLength: 4 }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4 }],
        images: images.map((_, index) => ({ uri: `t${index}.png` })),
      },
      existing,
    );
    const split = splitGlbJsonBin(
      embedGlbExternalImages(glb, Object.fromEntries(images.map((bytes, index) => [`t${index}.png`, bytes]))),
    )!;
    const views = split.json.bufferViews as Array<{ byteOffset: number; byteLength: number }>;
    expect(views.map(({ byteOffset, byteLength }) => [byteOffset, byteLength])).toEqual([[0, 4], [4, 3], [8, 5], [16, 1]]);
    expect([...split.bin.subarray(0, 4)]).toEqual([9, 8, 7, 6]);
    images.forEach((bytes, index) => {
      const view = views[index + 1]!;
      expect(split.bin.subarray(view.byteOffset, view.byteOffset + view.byteLength)).toEqual(bytes);
    });
    expect((split.json.buffers as Array<{ byteLength: number }>)[0]!.byteLength).toBe(20);
  });

  it("keeps a named placeholder for an image whose data URI does not decode", () => {
    const glb = encodeGlbJsonBin(
      { asset: { version: "2.0" }, images: [{ name: "broken", uri: "data:image/png;base64,***" }, { name: "escape", uri: "data:text/plain,%E0%A4%A" }] },
      new Uint8Array(0),
    );
    const browse = parseGlbForBrowse(glb)!;
    expect(browse.images.map((image) => [image.name, image.bytes.byteLength])).toEqual([["broken", 0], ["escape", 0]]);
  });

  it("fails a material nested past the depth limit by name", () => {
    let nested: Record<string, unknown> = { index: 0 };
    for (let level = 0; level < 100; level++) nested = { inner: nested };
    const glb = packWithMissingImage({
      textures: [{ source: 0 }, { source: 1 }, { source: 2 }],
      materials: [{ name: "Deep", extensions: { deep: nested } }],
    });
    expect(() => stripUnmatchedGltfImageUris(glb)).toThrow(/nested more than 64 levels deep/);
  });

  it("stripUnmatchedGltfImageUris removes relative image URIs so the GLB does not fetch", () => {
    const glb = kenneyStyleSidecarGlb();
    const stripped = stripUnmatchedGltfImageUris(glb);
    const split = splitGlbJsonBin(stripped);
    expect(split).not.toBeNull();
    const images = (split!.json.images as Array<{ uri?: string }>) ?? [];
    expect(images.some((image) => typeof image.uri === "string" && !image.uri.startsWith("data:"))).toBe(
      false,
    );
  });

  it("drops the textures of an unsupplied image and every material reference to them", () => {
    const glb = packWithMissingImage({
      textures: [{ source: 0 }, { source: 1 }, { source: 2 }],
      materials: [
        {
          name: "kept",
          pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
          emissiveTexture: { index: 2 },
        },
        {
          name: "lost",
          pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], baseColorTexture: { index: 1 } },
          normalTexture: { index: 1, scale: 2 },
          extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatTexture: { index: 1 } } },
        },
      ],
    });
    const split = splitGlbJsonBin(stripUnmatchedGltfImageUris(glb))!;
    expect((split.json.images as Array<{ name: string }>).map((image) => image.name)).toEqual([
      "albedo",
      "emissive",
    ]);
    expect(split.json.textures).toEqual([{ source: 0 }, { source: 1 }]);
    expectEveryTextureBacked(split.json);
    expect(split.json.materials).toEqual([
      {
        name: "kept",
        pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
        emissiveTexture: { index: 1 },
      },
      {
        name: "lost",
        pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] },
        extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1 } },
      },
    ]);
  });

  it("moves extension-sourced textures to the kept images and drops those whose image is gone", () => {
    const glb = packWithMissingImage({
      textures: [
        { source: 1 },
        { source: 0 },
        { extensions: { EXT_texture_webp: { source: 2 } } },
        { extensions: { EXT_texture_webp: { source: 1 } } },
      ],
      materials: [
        {
          pbrMetallicRoughness: { baseColorTexture: { index: 1 }, metallicRoughnessTexture: { index: 0 } },
          emissiveTexture: { index: 2 },
          occlusionTexture: { index: 3 },
        },
      ],
    });
    const split = splitGlbJsonBin(stripUnmatchedGltfImageUris(glb))!;
    expect(split.json.textures).toEqual([
      { source: 0 },
      { extensions: { EXT_texture_webp: { source: 1 } } },
    ]);
    expect(split.json.materials).toEqual([
      { pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, emissiveTexture: { index: 1 } },
    ]);
  });

  it("leaves a GLB without images or textures when its only image is missing", () => {
    const split = splitGlbJsonBin(stripUnmatchedGltfImageUris(kenneyStyleSidecarGlb()))!;
    expect(split.json.images).toBeUndefined();
    expect(split.json.textures).toBeUndefined();
    expect(split.json.materials).toEqual([{ name: "colormap", pbrMetallicRoughness: {} }]);
  });
});

describe("stripUnmatchedGltfImageUris textures without an image", () => {
  const withEmbeddedImage = (json: Record<string, unknown>) =>
    encodeGlbJsonBin(
      {
        asset: { version: "2.0" },
        buffers: [{ byteLength: ONE_BY_ONE_PNG.byteLength }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: ONE_BY_ONE_PNG.byteLength }],
        ...json,
      },
      ONE_BY_ONE_PNG,
    );

  it("drops textures a file ships with no image, or an image index it lacks", () => {
    const glb = withEmbeddedImage({
      images: [{ bufferView: 0, mimeType: "image/png" }],
      textures: [{}, { source: 0 }, { source: 5 }],
      materials: [
        {
          pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } },
          normalTexture: { index: 2 },
        },
      ],
    });
    const split = splitGlbJsonBin(stripUnmatchedGltfImageUris(glb))!;
    expect(split.json.textures).toEqual([{ source: 0 }]);
    expectEveryTextureBacked(split.json);
    expect(split.json.materials).toEqual([{ pbrMetallicRoughness: { metallicRoughnessTexture: { index: 0 } } }]);
  });

  it("returns a GLB whose textures all have images untouched", () => {
    const glb = withEmbeddedImage({
      images: [{ bufferView: 0, mimeType: "image/png" }],
      textures: [{ source: 0 }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    });
    expect(stripUnmatchedGltfImageUris(glb)).toBe(glb);
  });

  it("ignores texture-like keys under extras", () => {
    const glb = withEmbeddedImage({
      textures: [{}],
      materials: [{ extras: { paintTexture: { index: 0 } } }],
    });
    const split = splitGlbJsonBin(stripUnmatchedGltfImageUris(glb))!;
    expect(split.json.textures).toBeUndefined();
    expect(split.json.materials).toEqual([{ extras: { paintTexture: { index: 0 } } }]);
  });
});

describe("ingestGltfForImport missing BIN", () => {
  const gltfWithExternalBin = new TextEncoder().encode(
    JSON.stringify({
      asset: { version: "2.0" },
      buffers: [{ uri: "Hero.bin", byteLength: 12 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 12 }],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 1,
          type: "VEC3",
        },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    }),
  );

  it("throws when a .gltf points at a relative BIN with no sidecar", () => {
    expect(() =>
      ingestGltfForImport("Hero.gltf", gltfWithExternalBin),
    ).toThrow(/\.bin buffer/i);
  });

  it("embeds the BIN sidecar into a self-contained GLB", () => {
    const bin = new Uint8Array(12);
    const ingested = ingestGltfForImport("Hero.gltf", gltfWithExternalBin, {
      "Hero.bin": bin,
    });
    expect(ingested.mime).toBe("model/gltf-binary");
    const split = splitGlbJsonBin(ingested.bytes);
    expect(split).not.toBeNull();
    expect(split!.bin?.byteLength).toBe(12);
    const buffer0 = (split!.json.buffers as Array<{ uri?: string }>)[0];
    expect(buffer0?.uri).toBeUndefined();
  });

  it("decodes a data-URI buffer into the BIN chunk and refuses a remote buffer URL", () => {
    const withUri = (uri: string) => new TextEncoder().encode(JSON.stringify({
      asset: { version: "2.0" },
      buffers: [{ uri, byteLength: 4 }],
    }));
    const ingested = ingestGltfForImport("Hero.gltf", withUri("data:application/octet-stream;base64,AQIDBA=="));
    const split = splitGlbJsonBin(ingested.bytes)!;
    expect(split.bin).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect((split.json.buffers as Array<{ uri?: string; byteLength: number }>)[0]).toEqual({ byteLength: 4 });
    expect(() => ingestGltfForImport("Hero.gltf", withUri("https://example.com/Hero.bin"))).toThrow(/not a URL/);
  });
});

describe("ingestGltfForImport with several buffers", () => {
  const bufferUri = (bytes: Uint8Array) => `data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}`;
  const view = (buffer: number, byteOffset: number, byteLength: number) => ({ buffer, byteOffset, byteLength });
  // Positions, then indices, then an image, each in a buffer of its own; the second starts four bytes in.
  const positions = new Uint8Array(Float32Array.from([1, 2, 3, 4, 5, 6]).buffer);
  const indices = Uint8Array.from([9, 9, 9, 9, 1, 0, 1]);
  const pixels = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const document = (uris: Array<string | undefined>) => ({
    asset: { version: "2.0" },
    buffers: [positions, indices, pixels].map((bytes, index) => ({ byteLength: bytes.byteLength, ...(uris[index] ? { uri: uris[index] } : {}) })),
    bufferViews: [view(0, 0, 24), view(1, 4, 3), view(2, 0, 7)],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 2, type: "VEC3" },
      { bufferView: 1, componentType: 5121, count: 3, type: "SCALAR" },
    ],
    images: [{ name: "Swatch", mimeType: "image/png", bufferView: 2 }],
  });
  const contents = (glb: Uint8Array) => {
    const { json, bin } = splitGlbJsonBin(glb)!;
    return { buffers: json.buffers, positions: accessorValues(json, bin, 0, 3), indices: accessorValues(json, bin, 1, 1), pixels: [...parseGlbForBrowse(glb)!.images[0]!.bytes] };
  };
  const whole = { positions: [1, 2, 3, 4, 5, 6], indices: [1, 0, 1], pixels: [...pixels] };

  it("reads each buffer of a .gltf from its own file or data URI into the one the Model keeps", () => {
    const json = document(["a.bin", "b.bin", bufferUri(pixels)]);
    const { bytes } = ingestGltfForImport("Parts.gltf", new TextEncoder().encode(JSON.stringify(json)), { "a.bin": positions, "b.bin": indices });
    expect(contents(bytes)).toMatchObject({ ...whole, buffers: [{ byteLength: 40 }] });
  });

  it("brings the other buffers of a .glb in after its own chunk", () => {
    const json = document([undefined, "b.bin", bufferUri(pixels)]);
    const { bytes } = ingestGltfForImport("Parts.glb", encodeGlbJsonBin(json, positions), { "b.bin": indices });
    expect(contents(bytes)).toMatchObject(whole);
  });

  it("asks for the .bin when only one of two came", () => {
    const bytes = new TextEncoder().encode(JSON.stringify(document(["a.bin", "b.bin", bufferUri(pixels)])));
    expect(() => ingestGltfForImport("Parts.gltf", bytes, { "a.bin": positions })).toThrow(MISSING_GLTF_BIN);
  });

  it("keeps a meshopt fallback buffer apart, and follows the compressed bytes to where they went", () => {
    const json = {
      asset: { version: "2.0" },
      buffers: [{ byteLength: 24, extensions: { EXT_meshopt_compression: { fallback: true } } }, { byteLength: 24, uri: "a.bin" }, { byteLength: 7, uri: "b.bin" }],
      bufferViews: [{ ...view(0, 0, 24), extensions: { EXT_meshopt_compression: { ...view(2, 4, 3), byteStride: 12, count: 2, mode: "ATTRIBUTES" } } }],
    };
    const { bytes } = ingestGltfForImport("Parts.gltf", new TextEncoder().encode(JSON.stringify(json)), { "a.bin": positions, "b.bin": indices });
    expect(splitGlbJsonBin(bytes)!.json).toMatchObject({
      buffers: [{ byteLength: 32 }, { byteLength: 24, extensions: { EXT_meshopt_compression: { fallback: true } } }],
      bufferViews: [{ buffer: 1, byteOffset: 0, extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: 28 } } }],
    });
  });
});

describe("ingestGltfForImport missing images", () => {
  it("names the image files no sidecar supplied", () => {
    const glb = packWithMissingImage({});
    expect(ingestGltfForImport("pack.glb", glb).missingImageUris).toEqual(["Textures/missing.png"]);
    expect(
      ingestGltfForImport("pack.glb", glb, { "missing.png": ONE_BY_ONE_PNG }).missingImageUris,
    ).toEqual([]);
  });
});

describe("importModel sidecar GLB", () => {
  it("embeds ImportOptions.sidecars before browse so the Texture has pixels and pending encode", async () => {
    const glb = kenneyStyleSidecarGlb();
    const results = await importModel(glb, {
      fileName: "tree.glb",
      existingGuids: new Set(),
      sidecars: { "Textures/colormap.png": ONE_BY_ONE_PNG },
    });
    const model = results.find((result) => result.type === "Model")!;
    const source = model.chunks.find((chunk) => chunk.id === "source")!;
    const split = splitGlbJsonBin(source.data);
    const image = (split!.json.images as Array<{ uri?: string; bufferView?: number }>)[0];
    expect(image?.uri).toBeUndefined();
    expect(image?.bufferView).toBeDefined();
    const texture = results.find((result) => result.type === "Texture")!;
    const pixels = texture.chunks.find((chunk) => chunk.kind === "pixels");
    expect(pixels?.data).toEqual(ONE_BY_ONE_PNG);
    expect(texture.payload.compressionState).toBe("pending");
    // The file calls its image and its material `colormap`: assets of different types share the name.
    expect([texture.name, results.find((result) => result.type === "Material")!.name]).toEqual(["tree_colormap", "tree_colormap"]);
  });

  it("does not leave Compress pending when a Kenney-style URI has no sidecar", async () => {
    const results = await importModel(kenneyStyleSidecarGlb(), {
      fileName: "tree.glb",
      existingGuids: new Set(),
    });
    const model = results.find((result) => result.type === "Model")!;
    const source = model.chunks.find((chunk) => chunk.id === "source")!;
    const split = splitGlbJsonBin(source.data);
    const images = (split!.json.images as Array<{ uri?: string }>) ?? [];
    expect(
      images.some(
        (image) => typeof image.uri === "string" && !image.uri.startsWith("data:"),
      ),
    ).toBe(false);
    for (const texture of results.filter((result) => result.type === "Texture")) {
      const pixels = texture.chunks.find((chunk) => chunk.kind === "pixels");
      if (!pixels?.data.byteLength) {
        expect(texture.payload.compressionState).not.toBe("pending");
      }
    }
  });

  it("keeps a loadable Model and an editable Material when the texture files were not supplied", async () => {
    const results = await importModel(kenneyStyleSidecarGlb(), {
      fileName: "tree.glb",
      existingGuids: new Set(),
    });
    const model = results.find((result) => result.type === "Model")!;
    const split = splitGlbJsonBin(model.chunks.find((chunk) => chunk.id === "source")!.data)!;
    expectEveryTextureBacked(split.json);
    const material = results.find((result) => result.type === "Material")!;
    expect(material.dependencies).toEqual([]);
    expect(material.payload.importNotice).toBeUndefined();
    expect(model.payload.materialSlots).toEqual([
      expect.objectContaining({ index: 0, name: "colormap", materialGuid: material.guid }),
    ]);
  });
});
