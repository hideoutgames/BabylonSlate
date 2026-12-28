/**
 * Test-build-only oracles for Auto LOD on what draws in batches: primitives, light Models that many instances share
 * (`runSharedLodProof`), and pooled model leaves: two instances of a dense sphere model drawn through the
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
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { installAssetBytes } from "@haptic/assets";
import { normalizeRenderingQuality, normalizeShadowSettings, packFoliageTransforms } from "@haptic/core";
import { compileMaterialPlan, setSceneRenderSettings, updateFoliageDistances } from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { encodeUvSphereGlb } from "@haptic/render/glb-test-fixtures";
import { setSceneInstancing } from "@haptic/render/editor-proofs";
import { loadModelContainer } from "@haptic/render/editor-proofs";
import { attachModelLods, generateModelLods } from "@haptic/render/editor-proofs";
import { poolModelLeaves } from "@haptic/render/editor-proofs";
import { setDrawnMaterial } from "@haptic/render/editor-proofs";
import { createPooledPrimitiveVisual, pooledLeafOf, setActorMeshMaterial, setScenePrimitiveLods } from "@haptic/render/editor-proofs";
import { createFoliageMesh, foliagePreparation, RENDERING_GROUP } from "@haptic/render/editor-proofs";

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

/** The GLB files a light Model proof draws, base64: the foliage Models and the plugin Sphere. */
export interface SharedLodModels { foliage: string[]; sphere: string }

const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));

/**
 * Meshes too light for levels of their own that many instances share (`sharedLevelsPay`): a foliage carpet of the given
 * Models, and a field of plugin Spheres in one pool group. From a view up close and one far off, each drawn at full
 * detail and with its levels: the vertices and draws of the frame, and how the pictures differ. `pictures` also returns
 * each frame as a PNG.
 */
export async function runSharedLodProof(models: SharedLodModels, { pictures = false } = {}) {
  // Large enough that a far plant, about 20 pixels tall, has an outline to compare.
  const width = 1280, height = 720;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(width, height);
  const quality = (autoLod: boolean) => ({
    quality: normalizeRenderingQuality({ geometry: { autoLod, lodDistanceScale: 1 } }), shadows: normalizeShadowSettings({ enabled: false }),
  });
  const world = () => {
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0.2, 0.25, 0.35, 1);
    setSceneInstancing(scene, true);
    const camera = new FreeCamera("camera", Vector3.Zero(), scene);
    camera.fov = Math.PI / 3;
    camera.minZ = 10;
    camera.maxZ = 100_000;
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, quality(true));
    new DirectionalLight("sun", new Vector3(0.5, -0.8, 0.6).normalize(), scene).intensity = 1.2;
    new HemisphericLight("sky", new Vector3(0, 1, 0), scene).intensity = 0.5;
    return { scene, camera, material: new StandardMaterial("stone", scene) };
  };
  type World = ReturnType<typeof world>;
  const frame = async ({ scene, camera }: World, autoLod: boolean, eye: Vector3, target: Vector3) => {
    setSceneRenderSettings(scene, quality(autoLod));
    camera.position.copyFrom(eye);
    camera.setTarget(target);
    camera.getViewMatrix(true);
    updateFoliageDistances(scene, camera, true);
    await scene.whenReadyAsync();
    const gl = engine._gl as WebGL2RenderingContext;
    const drawInstanced = gl.drawElementsInstanced;
    let vertices = 0, draws = 0;
    gl.drawElementsInstanced = function (this: WebGL2RenderingContext, mode, count, type, offset, instances) {
      vertices += count * instances;
      draws++;
      drawInstanced.call(this, mode, count, type, offset, instances);
    };
    engine.beginFrame();
    scene.render();
    engine.endFrame();
    gl.drawElementsInstanced = drawInstanced;
    const read = await engine.readPixels(0, 0, width, height);
    return { vertices, draws, pixels: new Uint8Array(read.buffer, read.byteOffset, read.byteLength).slice(), picture: pictures ? canvas.toDataURL("image/png") : undefined };
  };
  /** Both ways from one view: `differing` pixels, and those only one of them covers (`outline`), of those either does. */
  const compare = async (at: World, eye: Vector3, target: Vector3) => {
    const full = await frame(at, false, eye, target), levelled = await frame(at, true, eye, target);
    const a = full.pixels, b = levelled.pixels;
    // The clear colour, from the view's top corner.
    const sky = [...a.slice(-4)];
    const covered = (pixels: Uint8Array, offset: number) => pixels[offset] !== sky[0] || pixels[offset + 1] !== sky[1] || pixels[offset + 2] !== sky[2];
    let differing = 0, outline = 0, drawn = 0;
    for (let offset = 0; offset < a.length; offset += 4) {
      if (a[offset] !== b[offset] || a[offset + 1] !== b[offset + 1] || a[offset + 2] !== b[offset + 2]) differing++;
      const inFull = covered(a, offset), inLevelled = covered(b, offset);
      if (inFull || inLevelled) drawn++;
      if (inFull !== inLevelled) outline++;
    }
    return {
      full: { vertices: full.vertices, draws: full.draws, picture: full.picture },
      levelled: { vertices: levelled.vertices, draws: levelled.draws, picture: levelled.picture }, differing, outline, drawn,
    };
  };
  const until = async (done: () => boolean, what: string) => {
    for (let wait = 0; !done(); wait++) {
      if (wait > 600) throw new Error(`${what} received no levels`);
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
    }
  };
  const worlds: World[] = [];
  try {
    // A carpet 30 m square of 1,600 plants, as the stress scene's: the Models in turn, turned and scaled apart.
    const carpet = world();
    worlds.push(carpet);
    const SIDE = 40, STEP = 75;
    const plants = models.foliage.map((): Array<{ position: [number, number, number]; rotation: [number, number, number, number]; scale: [number, number, number] }> => []);
    for (let index = 0; index < SIDE * SIDE; index++) {
      const turn = index * 2.4, scale = 0.45 + ((index * 7) % 11) * 0.035;
      plants[index % plants.length]!.push({
        position: [(index % SIDE) * STEP + 100, 0, Math.floor(index / SIDE) * STEP + 100], rotation: [0, Math.sin(turn / 2), 0, Math.cos(turn / 2)], scale: [scale, scale, scale],
      });
    }
    const guid = (index: number) => `model-${index}`;
    const root = createFoliageMesh(carpet.scene, "carpet", {
      batches: plants.map((transforms, index) => ({ modelGuid: guid(index), materialGuid: "stone", cullDistance: 0, fadeRange: 0, shadowDistance: 0, transforms: packFoliageTransforms(transforms) })),
    }, {
      modelSources: new Map(models.foliage.map((model, index) => [guid(index), installAssetBytes(bytesOf(model), "model/gltf-binary")])),
      resolveMaterial: () => carpet.material,
    });
    await foliagePreparation(root);
    const middle = new Vector3(1_600, 0, 1_600), far = new Vector3(1_600, 4_000, -5_600);
    carpet.camera.position.copyFrom(far);
    carpet.camera.getViewMatrix(true);
    await until(() => {
      updateFoliageDistances(carpet.scene, carpet.camera, true);
      return root.getChildMeshes().every((mesh) => !(mesh as Mesh).geometry || /:lod\d$/.test((mesh as Mesh).geometry!.id));
    }, "The carpet");
    const foliage = { near: await compare(carpet, new Vector3(1_600, 160, -200), new Vector3(1_600, 40, 600)), far: await compare(carpet, far, middle) };

    const field = world();
    worlds.push(field);
    const container = await loadModelContainer(field.scene, bytesOf(models.sphere), "sphere.glb");
    let member: InstancedMesh | undefined;
    for (let index = 0; index < 400; index++) {
      const sphere = new Mesh(`sphere-${index}`, field.scene);
      for (const node of container.instantiateModelsToScene((source) => source, false, { doNotInstantiate: true }).rootNodes) node.parent = sphere;
      sphere.scaling.setAll(100);
      sphere.position.set(((index % 20) - 9.5) * 160, 0, Math.floor(index / 20) * 160);
      const leaves = poolModelLeaves(sphere, container, { retain: () => () => {}, sharedLods: () => generateModelLods(container, undefined, undefined, undefined, true) });
      for (const leaf of leaves) setDrawnMaterial(leaf, field.material);
      member = leaves[0];
    }
    await until(() => member!.sourceMesh.hasLODLevels, "The Spheres");
    const spheres = {
      // One Sphere fills most of the view, and hides all behind it.
      near: await compare(field, new Vector3(-80, 0, -110), new Vector3(-80, 0, 0)),
      far: await compare(field, new Vector3(0, 900, -1_800), new Vector3(0, 0, 1_500)),
    };
    return { foliage, spheres };
  } finally {
    for (const each of worlds) each.scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

/**
 * One plant as Foliage draws it and as a placed Model of the same transform does, for a Material that culls and one that
 * draws both sides, upright and mirrored: how many pixels it covers, how many differ, and how bright each picture is.
 */
export async function runFoliageWindingProof(model: string) {
  const SIZE = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  const draw = async (twoSided: boolean, mirrored: boolean, foliage: boolean) => {
    const scene = new Scene(engine);
    try {
      scene.clearColor = new Color4(0, 0, 0, 1);
      const camera = new FreeCamera("camera", new Vector3(150, 220, -350), scene);
      camera.setTarget(new Vector3(0, 60, 0));
      camera.minZ = 10;
      camera.maxZ = 10_000;
      scene.activeCamera = camera;
      new DirectionalLight("sun", new Vector3(-0.3, -0.8, 0.6).normalize(), scene).intensity = 2;
      const lowered = lowerMaterialDocument({ ...createDefaultMaterialDocument("Leaves"), twoSided });
      if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
      const leaves = compileMaterialPlan(lowered.plan, { scene, name: "leaves" });
      if (!leaves.ok) throw new Error(JSON.stringify(leaves.diagnostics));
      await leaves.ready;
      const scale: [number, number, number] = [mirrored ? -1 : 1, 1, 1];
      if (foliage) {
        await foliagePreparation(createFoliageMesh(scene, "plant", {
          batches: [{ modelGuid: "model", materialGuid: "leaves", cullDistance: 0, fadeRange: 0, shadowDistance: 0, transforms: packFoliageTransforms([{ position: [0, 0, 0], rotation: [0, 0, 0, 1], scale }]) }],
        }, { modelSources: new Map([["model", installAssetBytes(bytesOf(model), "model/gltf-binary")]]), resolveMaterial: () => leaves.material }));
      } else {
        const root = new Mesh("plant", scene);
        const container = await loadModelContainer(scene, bytesOf(model), "plant.glb");
        for (const node of container.instantiateModelsToScene((source) => source, false, { doNotInstantiate: true }).rootNodes) node.parent = root;
        for (const mesh of root.getChildMeshes()) mesh.material = leaves.material;
        root.scaling.set(scale[0] * 100, scale[1] * 100, scale[2] * 100);
      }
      await scene.whenReadyAsync();
      engine.beginFrame();
      scene.render();
      engine.endFrame();
      const read = await engine.readPixels(0, 0, SIZE, SIZE);
      return new Uint8Array(read.buffer, read.byteOffset, read.byteLength).slice();
    } finally {
      scene.dispose();
    }
  };
  try {
    const rows = [];
    for (const twoSided of [true, false]) for (const mirrored of [false, true]) {
      const plant = await draw(twoSided, mirrored, true), placed = await draw(twoSided, mirrored, false);
      let covered = 0, differing = 0, bright = 0, placedBright = 0;
      for (let at = 0; at < plant.length; at += 4) {
        const [a, b] = [plant, placed].map((pixels) => pixels[at]! + pixels[at + 1]! + pixels[at + 2]!) as [number, number];
        if (a || b) covered++;
        // A few steps of rounding between a thin instance's matrix and a placed mesh's are not another picture.
        if (Math.abs(a - b) > 12) differing++;
        bright += a;
        placedBright += b;
      }
      rows.push({ twoSided, mirrored, covered, differing, brightness: bright / covered / 3, placedBrightness: placedBright / covered / 3 });
    }
    return rows;
  } finally {
    engine.dispose();
    canvas.remove();
  }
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
