import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument, type MaterialBlendMode } from "@haptic/shader-graph";
import { afterEach, describe, expect, it, vi } from "vitest";
import { beginManagedRenderAllocation, limitManagedRenderBytes, managedRenderReservations } from "./managed-render-resources";
import { compileMaterialPlan } from "./material-compiler";
import { releaseTargetSceneColor, shareTargetSceneColor, type TargetPicture } from "./target-scene-color";
import { sceneColorForPass, waterSceneCopyForPass } from "./water-scene-copy";

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

/** A solid box and a pane before a target of 64 by 32, whose passes note what draws and what is copied, in order. */
async function host(picture?: TargetPicture) {
  const engine = new NullEngine();
  engines.push(engine);
  // NullEngine does not record the allocator's format metadata the ledger reconciles.
  const allocate = engine.createRenderTargetTexture.bind(engine);
  vi.spyOn(engine, "createRenderTargetTexture").mockImplementation((size, options) => {
    const made = allocate(size, options);
    made.texture!.format = Constants.TEXTUREFORMAT_RGBA;
    return made;
  });
  const scene = new Scene(engine), events: string[] = [];
  /** Where in the target the last copy was taken from. */
  let from: number[] = [];
  const camera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  scene.activeCamera = camera;
  // NullEngine has no context: one that only takes the copy stands in.
  Object.assign(engine, {
    _gl: { TEXTURE_2D: 0x0de1, getExtension: () => null, copyTexSubImage2D: (...args: number[]) => { events.push(`copy ${args[6]}x${args[7]}${args[2] || args[3] ? ` at ${args[2]},${args[3]}` : ""}`); from = args.slice(4, 6); } },
    _bindTextureDirectly: () => true,
  });
  const material = async (name: string, blendMode: MaterialBlendMode, reads: boolean) => {
    const doc = createDefaultMaterialDocument(name);
    doc.blendMode = blendMode;
    if (reads) {
      doc.nodes.push({ id: "scene", type: "input.sceneColor", position: { x: 0, y: 0 }, properties: {} });
      doc.edges.push({ id: "shown", sourceNodeId: "scene", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "emissive" });
    }
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error(lowered.diagnostics.map((entry) => entry.message).join());
    const compiled = compileMaterialPlan(lowered.plan, { scene, name });
    if (!compiled.ok) throw new Error(compiled.diagnostics.map((entry) => entry.message).join());
    await compiled.ready;
    return compiled;
  };
  const put = (mesh: AbstractMesh, compiled: Awaited<ReturnType<typeof material>>, z: number) => { mesh.position.z = z; mesh.material = compiled.material; mesh.computeWorldMatrix(true); return mesh; };
  const target = new RenderTargetTexture("target", { width: 64, height: 32 }, scene, { generateMipMaps: false });
  target.activeCamera = camera;
  (target as unknown as { _objectRenderer: ObjectRenderer })._objectRenderer.disableDepthPrePass = true;
  shareTargetSceneColor(target, picture);
  const render = SubMesh.prototype.render;
  vi.spyOn(SubMesh.prototype, "render").mockImplementation(function (this: SubMesh, ...args) {
    events.push(this.getMesh().name);
    return render.apply(this, args);
  });
  const draw = (...meshes: AbstractMesh[]) => {
    events.length = 0;
    target.renderList = meshes;
    scene.incrementRenderId();
    target.render(false);
    return [...events];
  };
  const held = () => managedRenderReservations(engine).categoryBytes.sceneColor ?? 0;
  return { engine, scene, target, material, put, draw, held, from: () => from, entry: () => sceneColorForPass(scene, target.renderPassId)! };
}

describe("Scene Color in a pass with a target of its own", () => {
  it("copies what is solid before anything blended draws, in frames that show a reader", async () => {
    const { material, put, draw, scene, target } = await host();
    const box = put(MeshBuilder.CreateBox("box", {}, scene), await material("box", "opaque", false), 0);
    const sheet = put(MeshBuilder.CreatePlane("sheet", {}, scene), await material("sheet", "translucent", false), -2);
    const pane = put(MeshBuilder.CreatePlane("pane", {}, scene), await material("pane", "translucent", true), -4);
    expect(draw(pane, sheet, box)).toEqual(["box", "copy 64x32", "sheet", "pane"]);
    expect(draw(sheet, box)).toEqual(["box", "sheet"]);
    // Water in the pass stays as it is without a copy.
    expect(waterSceneCopyForPass(scene, target.renderPassId)).toBeNull();
  });

  it("makes no copy in a Scene without a reader, and gives its storage back with the last one or with the target's own", async () => {
    const { material, put, draw, held, scene, target, entry } = await host();
    const box = put(MeshBuilder.CreateBox("box", {}, scene), await material("box", "translucent", false), 0);
    expect(draw(box)).toEqual(["box"]);
    expect(held()).toBe(0);
    const reader = await material("pane", "translucent", true), pane = put(MeshBuilder.CreatePlane("pane", {}, scene), reader, -4);
    draw(pane, box);
    expect(held()).toBe(64 * 32 * 4);
    expect(entry().texture.getInternalTexture()).not.toBeNull();
    releaseTargetSceneColor(target);
    expect(entry().texture.getInternalTexture()).toBeNull();
    draw(pane, box);
    expect(entry().texture.getInternalTexture()).not.toBeNull();
    pane.dispose();
    reader.dispose();
    draw(box);
    expect(entry().texture.getInternalTexture()).toBeNull();
    const pass = target.renderPassId;
    target.dispose();
    expect(sceneColorForPass(scene, pass)).toBeNull();
  });

  it("follows the target's size", async () => {
    const { material, put, draw, scene, target, entry } = await host();
    const pane = put(MeshBuilder.CreatePlane("pane", {}, scene), await material("pane", "translucent", true), -4);
    draw(pane);
    target.resize({ width: 128, height: 64 });
    expect(draw(pane)).toEqual(["copy 128x64", "pane"]);
    expect(entry().invSize).toEqual([1 / 128, 1 / 64]);
  });

  it("draws on without a picture where the ledger has no room, says so once, and takes the picture as soon as there is room", async () => {
    const { engine, material, put, draw, scene, entry } = await host();
    const pane = put(MeshBuilder.CreatePlane("pane", {}, scene), await material("pane", "translucent", true), -4);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    limitManagedRenderBytes(engine, managedRenderReservations(engine).resourceBytes + 64 * 32 * 4);
    for (const round of [1, 2]) {
      // Something else of the Scene fills what is left.
      const other = beginManagedRenderAllocation(engine, 64 * 32 * 4)!;
      expect([draw(pane), draw(pane)]).toEqual([["pane"], ["pane"]]);
      expect(entry().texture.getInternalTexture()).toBeNull();
      expect(warn.mock.calls.map(([line]) => String(line))).toEqual(Array.from({ length: round }, () => expect.stringMatching(/Scene Color in Surface Materials in "target" \(needs 1 MiB, 0 MiB free\)/)));
      other.release();
      expect(draw(pane)).toEqual(["copy 64x32", "pane"]);
      expect(entry().texture.getInternalTexture()).not.toBeNull();
      releaseTargetSceneColor(scene.getTextureByName("target") as RenderTargetTexture);
      await vi.waitFor(() => expect(managedRenderReservations(engine).categoryBytes.sceneColor).toBe(0));
    }
  });

  it("copies only the part its pass drew, and tells a Material which that is and whether it is display color", async () => {
    const { material, put, draw, scene, entry, from } = await host({ drawnArea: { x: 16, y: 8, width: 32, height: 16 }, openAlpha: null });
    const pane = put(MeshBuilder.CreatePlane("pane", {}, scene), await material("pane", "translucent", true), -4);
    expect(draw(pane)).toEqual(["copy 32x16 at 16,8", "pane"]);
    expect(from()).toEqual([16, 8]);
    expect(entry()).toMatchObject({ own: { encoded: true, within: [16.5 / 64, 8.5 / 32, 47.5 / 64, 23.5 / 32] } });
    scene.imageProcessingConfiguration.applyByPostProcess = true;
    draw(pane);
    expect(entry()).toMatchObject({ own: { encoded: false } });
  });
});
