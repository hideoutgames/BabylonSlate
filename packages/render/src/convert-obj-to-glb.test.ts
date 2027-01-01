import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FilesInputStore } from "@babylonjs/core/Misc/filesInputStore";
import { OBJFileLoader } from "@babylonjs/loaders/OBJ/objFileLoader";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { ImportLimitError, importModel, MESH_CONVERSION_MAX_SOURCE_BYTES, parseGlbForBrowse } from "@haptic/assets";
import {
  convertObjImportBatch,
  convertObjToGlb,
  exportConvertedSceneToGlb,
} from "./convert-obj-to-glb";
import { isGltfModelBytes } from "./model-mesh";

const TRIANGLE_OBJ = `v 0 0 0
v 1 0 0
v 0 1 0
f 1 2 3
`;

const GLB_MAGIC = 0x46546c67;

describe("convertObjToGlb", () => {
  const engines: NullEngine[] = [];
  afterEach(() => {
    while (engines.length > 0) engines.pop()?.dispose();
  });

  it("converts a triangle OBJ into a GLB", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const glb = await convertObjToGlb(
      new TextEncoder().encode(TRIANGLE_OBJ),
      { engine, fileName: "triangle.obj" },
    );
    expect(isGltfModelBytes(glb)).toBe(true);
    expect(new DataView(glb.buffer, glb.byteOffset, glb.byteLength).getUint32(0, true)).toBe(
      GLB_MAGIC,
    );
  });

  it("turns Flip Green Channel on for a bump map that the OBJ's material names as a DirectX normal map", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const texture = new Uint8Array(readFileSync(new URL("../../../e2e/fixtures/albedo.png", import.meta.url)));
    const glb = await convertObjToGlb(new TextEncoder().encode(`mtllib crate.mtl\nvt 0 0\nvt 1 0\nvt 0 1\nusemtl wood\n${TRIANGLE_OBJ.replace("f 1 2 3", "f 1/1 2/2 3/3")}`), {
      engine, fileName: "crate.obj",
      sidecars: [
        { name: "crate.mtl", bytes: new TextEncoder().encode("newmtl wood\nmap_Kd wood_diff.png\nmap_bump wood_nor_dx.png\n") },
        { name: "wood_diff.png", bytes: texture }, { name: "wood_nor_dx.png", bytes: texture },
      ],
    });
    const results = await importModel(glb, { fileName: "crate.glb", existingGuids: new Set() });
    expect(results.filter(({ type }) => type === "Texture").map(({ payload }) => [payload.usage, payload.flipGreenChannel])).toEqual([["albedo", undefined], ["normal", true]]);
  });

  it("imports the converted GLB as a Model without Skeleton or Animation", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const glb = await convertObjToGlb(
      new TextEncoder().encode(TRIANGLE_OBJ),
      { engine, fileName: "crate.obj" },
    );
    const results = await importModel(glb, {
      fileName: "crate.glb",
      existingGuids: new Set(),
    });
    expect(results.map((result) => result.type)).toContain("Model");
    expect(results.some((result) => result.type === "Skeleton")).toBe(false);
    expect(results.some((result) => result.type === "Animation")).toBe(false);
    const model = results.find((result) => result.type === "Model")!;
    expect(model.payload.skeletonGuid).toBeNull();
    expect(model.chunks[0]?.mime).toBe("model/gltf-binary");
  });

  it("converts OBJ files in a mixed picker batch and leaves unrelated images", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const { files, errors } = await convertObjImportBatch(
      [
        { name: "Hero.obj", bytes: new TextEncoder().encode(TRIANGLE_OBJ) },
        { name: "unrelated.png", bytes: new Uint8Array([1, 2, 3]) },
      ],
      { engine },
    );
    expect(errors).toEqual([]);
    expect(files.map((file) => file.name)).toEqual(["Hero.glb", "unrelated.png"]);
    expect(isGltfModelBytes(files[0]!.bytes)).toBe(true);
  });

  it("runs one conversion at a time, so each loader sees only its own files in Babylon's shared file store", async () => {
    const engine = new NullEngine();
    engines.push(engine);
    const seen: string[][] = [];
    const load = OBJFileLoader.prototype.loadAssetContainerAsync;
    const spy = vi.spyOn(OBJFileLoader.prototype, "loadAssetContainerAsync").mockImplementation(function (this: OBJFileLoader, ...args) {
      seen.push(Object.keys(FilesInputStore.FilesToLoad).sort());
      return load.apply(this, args);
    });
    try {
      const encode = (text: string) => new TextEncoder().encode(text);
      await Promise.all(["first", "second"].map((name) => convertObjToGlb(encode(TRIANGLE_OBJ), {
        engine,
        fileName: `${name}.obj`,
        sidecars: [{ name: `${name}.mtl`, bytes: encode("newmtl Paint\nKd 1 0 0\n") }],
      })));
    } finally {
      spy.mockRestore();
    }
    expect(seen).toEqual([
      ["first.mtl", "first.obj"],
      ["second.mtl", "second.obj"],
    ]);
    expect(Object.keys(FilesInputStore.FilesToLoad)).toEqual([]);
  });

  it("refuses an OBJ larger than the conversion limit before reading it", async () => {
    const huge = { byteLength: MESH_CONVERSION_MAX_SOURCE_BYTES + 1 } as Uint8Array;
    await expect(convertObjToGlb(huge)).rejects.toThrow(ImportLimitError);
  });
});


describe("exportConvertedSceneToGlb", () => {
  const engines: NullEngine[] = [];
  afterEach(() => {
    while (engines.length > 0) engines.pop()?.dispose();
  });

  function scratchScene(): Scene {
    const engine = new NullEngine();
    engines.push(engine);
    return new Scene(engine);
  }

  it("exports an animated node tree with no mesh, as an FBX animation file converts", async () => {
    const scene = scratchScene();
    const root = new TransformNode("Root", scene);
    const hips = new TransformNode("Hips", scene);
    hips.parent = root;
    const turn = new Animation("turn", "rotationQuaternion", 30, Animation.ANIMATIONTYPE_QUATERNION);
    turn.setKeys([
      { frame: 0, value: Quaternion.Identity() },
      { frame: 30, value: Quaternion.RotationYawPitchRoll(Math.PI / 2, 0, 0) },
    ]);
    const idle = new AnimationGroup("Idle", scene);
    idle.addTargetedAnimation(turn, hips);

    const browse = parseGlbForBrowse(await exportConvertedSceneToGlb(scene, "FBX"));
    expect(browse!.hasMeshes).toBe(false);
    expect(browse!.animations.map((clip) => clip.name)).toEqual(["Idle"]);
    expect(browse!.rigKind).toBe("hierarchy");
    expect(browse!.bones.map((bone) => bone.name)).toEqual(["Root", "Hips"]);
  });

  it("refuses a scene with neither meshes nor animations", async () => {
    const scene = scratchScene();
    new TransformNode("Empty", scene);
    await expect(exportConvertedSceneToGlb(scene, "FBX")).rejects.toThrow(
      "FBX conversion produced no meshes.",
    );
  });
});
