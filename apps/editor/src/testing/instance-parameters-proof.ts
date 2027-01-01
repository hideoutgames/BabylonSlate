/**
 * Test-build-only oracle for per-instance Material parameters: three pooled crates and a plain box drawn with one
 * Material whose Tint is marked Per Instance, through a world view's Forward FrameGraph. Each crate's leaf carries its
 * own Tint in its instance buffer; the plain box draws the Material's. The crates draw in one group.
 */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { installAssetBytes } from "@haptic/assets";
import { identitySerializedTransform, normalizeRenderingQuality, normalizeShadowSettings, packFoliageTransforms } from "@haptic/core";
import { compileMaterialPlan, createPrimitiveMesh, RENDERING_GROUP, setSceneRenderSettings } from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { encodeUvSphereGlb } from "@haptic/render/glb-test-fixtures";
import { createFoliageMesh, foliagePreparation, instanceParameterOf, nameVisual, plantRandoms, prepareInstanceParameters, visualRandom } from "@haptic/render/editor-proofs";
import { sceneInstancePool, setSceneInstancing } from "@haptic/render/editor-proofs";
import { createPooledPrimitiveVisual } from "@haptic/render/editor-proofs";
import { pooledLeafOf, setActorMeshMaterial } from "@haptic/render/editor-proofs";
import { applyWorldVisualGroup } from "@haptic/render/editor-proofs";

const WIDTH = 160;
const HEIGHT = 90;

export async function runInstanceParametersProof() {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine: AbstractEngine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(WIDTH, HEIGHT);
  const scene = new Scene(engine);
  try {
    scene.clearColor = new Color4(0, 0, 0, 1);
    setSceneInstancing(scene, true);
    const camera = new FreeCamera("camera", new Vector3(0, 100, -700), scene);
    camera.setTarget(new Vector3(0, 75, 0));
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, { quality: normalizeRenderingQuality({}), shadows: normalizeShadowSettings({ enabled: false }) });
    const doc = createDefaultMaterialDocument("tinted");
    const tint = doc.nodes.find((node) => node.id === "baseColor")!;
    tint.type = "param.color";
    tint.properties = { name: "Tint", value: [0.8, 0.8, 0.8, 1], perInstance: true };
    doc.edges.find((edge) => edge.sourceNodeId === "baseColor")!.sourcePinId = "rgb";
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error("the tinted Material did not lower");
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "tinted" });
    if (!compiled.ok) throw new Error(`the tinted Material did not compile: ${JSON.stringify(compiled.diagnostics)}`);
    await compiled.ready;
    const material = compiled.material;
    const attribute = instanceParameterOf(material, "Tint")!.attribute;
    const tints: Array<[number, number, number]> = [[0.9, 0.1, 0.1], [0.1, 0.9, 0.1], [0.1, 0.1, 0.9]];
    const leaves: AbstractMesh[] = [];
    for (const [index, x] of [-300, -100, 100].entries()) {
      // A crate is a mesh of its own only where the Engine does not instance in hardware.
      const root = createPooledPrimitiveVisual(scene, `crate-${index}`, "box") ?? createPrimitiveMesh(scene, `crate-${index}`, "box");
      root.position.set(x, 75, 0);
      applyWorldVisualGroup(root, { components: [] });
      setActorMeshMaterial(root, material);
      const drawn = pooledLeafOf(root) ?? root;
      // As a per-actor write of a per-instance parameter will: prepared, then its own value (linear in the buffer).
      prepareInstanceParameters(drawn, material);
      drawn.instancedBuffers[attribute] = new Color4(...tints[index]!, 1).toLinearSpace();
      leaves.push(drawn);
    }
    const plain = createPrimitiveMesh(scene, "plain", "box");
    plain.position.set(300, 75, 0);
    plain.renderingGroupId = RENDERING_GROUP.world;
    plain.material = material;
    const sun = new DirectionalLight("sun", new Vector3(0.2, -1, 0.6).normalize(), scene);
    sun.intensity = 2;

    const graph = new ForwardSceneFrameGraph(scene, {});
    for (let frame = 0, presented = 0; presented < 10; frame++) {
      if (frame > 600) throw new Error("The view did not present");
      await graph.prepare(camera);
      engine.beginFrame();
      let rendered: boolean;
      try { rendered = graph.render(camera, false).rendered !== false; } finally { engine.endFrame(); }
      if (rendered) presented++;
      // Read in the task that presented: a later task may find the canvas texture already released.
      if (presented < 10) await new Promise<void>((resolve) => setTimeout(resolve, 16));
    }
    const read = await engine.readPixels(0, 0, WIDTH, HEIGHT);
    const pixels = Array.from(new Uint8Array(read.buffer, read.byteOffset, read.byteLength));
    /** The colour at `position`'s pixel. */
    const at = (position: Vector3) => {
      const screen = Vector3.Project(position, Matrix.Identity(), scene.getTransformMatrix(), camera.viewport.toGlobal(WIDTH, HEIGHT));
      const offset = ((HEIGHT - 1 - Math.round(screen.y)) * WIDTH + Math.round(screen.x)) * 4;
      return [pixels[offset]!, pixels[offset + 1]!, pixels[offset + 2]!];
    };
    graph.dispose();
    await graph.whenReleased();
    return {
      crates: leaves.map((leaf) => at(leaf.getAbsolutePosition())),
      plain: at(plain.getAbsolutePosition()),
      sources: new Set(leaves.map((leaf) => leaf instanceof InstancedMesh ? leaf.sourceMesh : leaf)).size,
      pool: sceneInstancePool(scene).diagnostics().pooled,
    };
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

/**
 * Per Instance Random as it draws: crates of one group, a plain box, a box drawn a second time as its instance and the
 * plants of a Foliage, all with one unlit Material whose red is the number and whose green is a Tint marked Per Instance.
 * `drawn` is the red and green in the middle of each, from 0 to 1, and `told` the number the object has.
 */
export async function runInstanceRandomProof() {
  const size = 128, canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(size, size);
  const scene = new Scene(engine);
  try {
    setSceneInstancing(scene, true);
    const camera = new FreeCamera("camera", new Vector3(0, 0, -1000), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = camera.orthoBottom = -400;
    camera.orthoRight = camera.orthoTop = 400;
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, { quality: normalizeRenderingQuality({}), shadows: normalizeShadowSettings({ enabled: false }) });
    const doc = createDefaultMaterialDocument("varied"), position = { x: 0, y: 0 };
    doc.shadingModel = "unlit";
    doc.nodes = doc.nodes.filter((node) => node.id !== "baseColor");
    doc.nodes.push({ id: "random", type: "input.perInstanceRandom", position, properties: {} }, { id: "color", type: "vector.combine", position, properties: {} },
      { id: "green", type: "param.float", position, properties: { name: "Green", value: [0.5], perInstance: true } });
    const wire = (source: string, sourcePin: string, target: string, targetPin: string) => ({ id: `${source}-${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin });
    doc.edges = [wire("random", "random", "color", "x"), wire("green", "out", "color", "y"), wire("color", "xyz", "output", "baseColor")];
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "varied" });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    await compiled.ready;
    const { material } = compiled, objects: { kind: string; place: Vector3; number: () => number }[] = [];
    for (let index = 0; index < 4; index += 1) {
      const root = createPooledPrimitiveVisual(scene, `crate-${index}`, "box")!;
      root.position.set(-300 + index * 200, 250, 0);
      setActorMeshMaterial(root, material);
      nameVisual(root, `crate-${index}`, "body");
      objects.push({ kind: "crate", place: root.position, number: () => visualRandom(pooledLeafOf(root)!) });
    }
    const plain = createPrimitiveMesh(scene, "plain", "box");
    plain.position.set(-300, 0, 0);
    plain.material = material;
    nameVisual(plain, "plain", "body");
    const instance = plain.createInstance("instance");
    instance.position.set(-100, 0, 0);
    for (const mesh of [plain, instance]) objects.push({ kind: "plain", place: mesh.position, number: () => visualRandom(mesh) });
    const places = [-300, -100, 100, 300].map((x): [number, number, number] => [x, -250, 0]);
    const foliage = createFoliageMesh(scene, "stroke", { batches: [{ modelGuid: "ball", materialGuid: "varied", transforms: packFoliageTransforms(places.map((place) => ({ ...identitySerializedTransform(), position: place }))) }] },
      { modelSources: new Map([["ball", installAssetBytes(encodeUvSphereGlb(8, 12), "model/gltf-binary")]]), resolveMaterial: () => material });
    await foliagePreparation(foliage);
    // A cell is 3,200 to a side: two hold two plants each.
    for (const cell of foliage.getChildMeshes().filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances))
      cell.thinInstanceGetWorldMatrices().forEach((matrix, index, all) => objects.push({ kind: "plant", place: matrix.getTranslation(), number: () => plantRandoms(cell, all.length)[index]! }));
    for (const mesh of scene.meshes) mesh.renderingGroupId = RENDERING_GROUP.world;
    const graph = new ForwardSceneFrameGraph(scene, {}), deadline = performance.now() + 60_000;
    for (let presented = 0; presented < 4;) {
      await graph.prepare(camera);
      engine.beginFrame();
      try { if (graph.render(camera, false).rendered !== false) presented += 1; } finally { engine.endFrame(); }
      if (performance.now() > deadline) throw new Error("The view did not present");
      if (presented < 4) await new Promise<void>((resolve) => setTimeout(resolve, 8));
    }
    const gl = engine._gl as WebGL2RenderingContext, pixel = new Uint8Array(4);
    const linear = (byte: number) => byte / 255 <= 0.04045 ? byte / 255 / 12.92 : ((byte / 255 + 0.055) / 1.055) ** 2.4;
    const result = objects.map(({ kind, place, number }) => {
      gl.readPixels(Math.floor((place.x + 400) / 800 * size), Math.floor((place.y + 400) / 800 * size), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return { kind, drawn: [linear(pixel[0]!), linear(pixel[1]!)], told: number() };
    });
    const glError = gl.getError();
    graph.dispose();
    await graph.whenReleased();
    return { objects: result, glError };
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
