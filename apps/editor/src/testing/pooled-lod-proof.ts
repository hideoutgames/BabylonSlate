/**
 * Test-build-only oracle for Auto LOD on pooled model leaves: two instances of a dense sphere model drawn through the
 * instance pool, one near and one far, through a world view's Forward FrameGraph. Both draw; the far one draws its
 * group source's coarser level, in that level's batch.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { normalizeRenderingQuality, normalizeShadowSettings } from "@haptic/core";
import { compileMaterialPlan, setSceneRenderSettings } from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { encodeUvSphereGlb } from "@haptic/render/glb-test-fixtures";
import { setSceneInstancing } from "@haptic/render/editor-proofs";
import { loadModelContainer } from "@haptic/render/editor-proofs";
import { attachModelLods, generateModelLods } from "@haptic/render/editor-proofs";
import { poolModelLeaves } from "@haptic/render/editor-proofs";
import { setDrawnMaterial } from "@haptic/render/editor-proofs";
import { createPooledPrimitiveVisual, pooledLeafOf, setActorMeshMaterial, setScenePrimitiveLods } from "@haptic/render/editor-proofs";
import { RENDERING_GROUP } from "@haptic/render/editor-proofs";

/**
 * The engine's Sphere primitive, one filling the view and `FAR` in the distance, drawn with and without its levels
 * (`setScenePrimitiveLods`): the vertices a frame draws, its draw calls, the near Sphere's pixels, and those of all.
 */
export async function runPrimitiveLodProof() {
  const FAR = 40, SIZE = 256;
  const draw = async (levels: boolean, far: boolean) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    document.getElementById("root")!.append(canvas);
    const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
    engine.setSize(SIZE, SIZE);
    const scene = new Scene(engine);
    try {
      scene.clearColor = new Color4(0, 0, 0, 1);
      setSceneInstancing(scene, true);
      setScenePrimitiveLods(scene, levels);
      const camera = new FreeCamera("camera", new Vector3(0, 0, -200), scene);
      camera.minZ = 10;
      camera.maxZ = 50_000;
      scene.activeCamera = camera;
      setSceneRenderSettings(scene, {
        quality: normalizeRenderingQuality({ geometry: { autoLod: true, lodDistanceScale: 1 } }),
        shadows: normalizeShadowSettings({ enabled: false }),
      });
      new DirectionalLight("sun", new Vector3(0.4, -0.5, 1).normalize(), scene).intensity = 2;
      const roots = [createPooledPrimitiveVisual(scene, "near", "sphere")!];
      if (far) for (let index = 0; index < FAR; index++) {
        const root = createPooledPrimitiveVisual(scene, `far-${index}`, "sphere")!;
        // Two columns of twenty, left and right of the near Sphere.
        root.position.set(index % 2 ? 3_100 : -3_100, (Math.floor(index / 2) - 9.5) * 300, 8_000);
        roots.push(root);
      }
      const material = new StandardMaterial("stone", scene);
      for (const root of roots) setActorMeshMaterial(root, material);
      const source = () => pooledLeafOf(roots[0]!)!.sourceMesh;
      for (let wait = 0; levels && !source().hasLODLevels; wait++) {
        if (wait > 600) throw new Error("The Sphere received no levels");
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      await scene.whenReadyAsync();
      const gl = engine._gl as WebGL2RenderingContext;
      const drawInstanced = gl.drawElementsInstanced.bind(gl);
      let vertices = 0, draws = 0;
      gl.drawElementsInstanced = (mode, count, type, offset, instances) => {
        vertices += count * instances;
        draws++;
        drawInstanced(mode, count, type, offset, instances);
      };
      engine.beginFrame();
      scene.render();
      engine.endFrame();
      const read = await engine.readPixels(0, 0, SIZE, SIZE);
      return { vertices, draws, pixels: new Uint8Array(read.buffer, read.byteOffset, read.byteLength).slice() };
    } finally {
      scene.dispose();
      engine.dispose();
      canvas.remove();
    }
  };
  const difference = (a: Uint8Array, b: Uint8Array) => {
    let pixels = 0, lit = 0;
    for (let at = 0; at < a.length; at += 4) {
      if (a[at] !== b[at] || a[at + 1] !== b[at + 1] || a[at + 2] !== b[at + 2]) pixels++;
      if (a[at]! + a[at + 1]! + a[at + 2]! > 30) lit++;
    }
    return { pixels, lit };
  };
  const full = await draw(false, true), levelled = await draw(true, true);
  const nearFull = await draw(false, false), nearLevelled = await draw(true, false);
  return {
    full: { vertices: full.vertices, draws: full.draws },
    levelled: { vertices: levelled.vertices, draws: levelled.draws },
    near: { full: nearFull.vertices, levelled: nearLevelled.vertices, ...difference(nearFull.pixels, nearLevelled.pixels) },
    all: difference(full.pixels, levelled.pixels),
  };
}

const WIDTH = 160;
const HEIGHT = 90;

export async function runPooledLodProof() {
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
    const camera = new FreeCamera("camera", new Vector3(0, 0, -400), scene);
    camera.setTarget(new Vector3(0, 0, 0));
    camera.minZ = 10;
    camera.maxZ = 50_000;
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, {
      quality: normalizeRenderingQuality({ geometry: { autoLod: true, lodDistanceScale: 1 } }),
      shadows: normalizeShadowSettings({ enabled: false }),
    });
    const doc = createDefaultMaterialDocument("stone");
    doc.nodes.find((node) => node.id === "baseColor")!.properties.value = [0.9, 0.9, 0.9];
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error("the stone Material did not lower");
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "stone" });
    if (!compiled.ok) throw new Error("the stone Material did not compile");
    await compiled.ready;
    const container = await loadModelContainer(scene, encodeUvSphereGlb(), "sphere.glb");
    const lods = await generateModelLods(container);
    /** An instance of the sphere at `position` and `scale`, its leaves pooled and its levels attached. */
    const sphere = (name: string, position: Vector3, scale: number) => {
      const root = new Mesh(name, scene);
      for (const node of container.instantiateModelsToScene((source) => source, false, { doNotInstantiate: true }).rootNodes) node.parent = root;
      root.position.copyFrom(position);
      root.scaling.setAll(scale);
      for (const mesh of root.getChildMeshes()) { mesh.renderingGroupId = RENDERING_GROUP.world; mesh.material = compiled.material; }
      const members = poolModelLeaves(root, container, { retain: () => () => {} });
      for (const member of members) setDrawnMaterial(member, compiled.material);
      attachModelLods(root, lods);
      return members[0];
    };
    const near = sphere("near", new Vector3(-80, 0, 0), 60);
    // Far away but scaled up, so it still covers pixels while its coverage selects a coarse level.
    const far = sphere("far", new Vector3(3000, 0, 30_000), 2000);
    const sun = new DirectionalLight("sun", new Vector3(0.2, -0.5, 1).normalize(), scene);
    sun.intensity = 2;

    // A game's view: the lean preparation selects each leaf's level per frame, as Babylon's does.
    const graph = new ForwardSceneFrameGraph(scene, { leanPreparation: true });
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
    const brightness = (mesh: InstancedMesh | undefined) => {
      if (!mesh) return -1;
      const screen = Vector3.Project(mesh.getBoundingInfo().boundingSphere.centerWorld, Matrix.Identity(), scene.getTransformMatrix(),
        camera.viewport.toGlobal(WIDTH, HEIGHT));
      const offset = ((HEIGHT - 1 - Math.round(screen.y)) * WIDTH + Math.round(screen.x)) * 4;
      return Math.max(pixels[offset]!, pixels[offset + 1]!, pixels[offset + 2]!);
    };
    const levelOf = (mesh: InstancedMesh | undefined) => {
      const drawn = (mesh as unknown as { _currentLOD?: unknown } | undefined)?._currentLOD;
      if (!mesh || !drawn) return -1;
      return drawn === mesh.sourceMesh ? 0 : mesh.sourceMesh.getLODLevels().findIndex((level) => level.mesh === drawn) + 1;
    };
    const result = {
      pooled: !!near && !!far && near.sourceMesh === far.sourceMesh,
      levels: near?.sourceMesh.getLODLevels().length ?? 0,
      nearLevel: levelOf(near), farLevel: levelOf(far),
      nearBrightness: brightness(near), farBrightness: brightness(far),
    };
    graph.dispose();
    await graph.whenReleased();
    return result;
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
