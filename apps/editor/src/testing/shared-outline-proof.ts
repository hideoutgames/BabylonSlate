/** Pixel qualification of the production coordinator; no fixture-owned renderer. */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { SharedOutlineOwner, beginEngineDrawCallFrame, readEngineDrawCalls, type SharedOutlineContribution } from "@haptic/render";
import { normalizeRenderingQuality } from "@haptic/core";
import { allowSceneScreenShadows, updateSceneRenderingSettings } from "@haptic/render/render-settings";
import { antiAliasingSettingsFor, SHARED_OUTLINE_TILES_SHADER } from "@haptic/render/editor-proofs";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { removeOutlineContribution, setOutlineContribution } from "@haptic/render/shared-outline-contributions";
import { managedRenderReservations } from "@haptic/render/managed-render-resources";

export interface SharedOutlineProofProgress {
  stage: string;
  state: "metadata" | "preparing" | "captured" | "retiring";
  data?: Record<string, unknown>;
  image?: string;
}

export interface SharedOutlineProofOptions {
  /**
   * The view's anti-aliasing, with every other effect off. With it the scene's depth is a texture the strict mask can
   * start from: a settings chain's for FXAA, the view's own multisampled pair's, resolved, for MSAA.
   */
  antiAliasing?: "fxaa" | "msaa4";
  /** The strict mask starts from the scene's depth, as a game's world view's does (`seedsFromSceneDepth`). */
  overSceneDepth?: boolean;
  /** The stroke searches at every pixel of its area, as if each block of the masks held a silhouette: what the marked blocks must not change. */
  everyBlockMarked?: boolean;
}

export async function runSharedOutlineProof(
  onProgress?: (progress: SharedOutlineProofProgress) => void | Promise<void>, options: SharedOutlineProofOptions = {}) {
  // Every outline task registers its shaders again: the replacement stays.
  if (options.everyBlockMarked) Object.defineProperty(ShaderStore.ShadersStore, `${SHARED_OUTLINE_TILES_SHADER}PixelShader`, {
    get: () => "void main(void) { gl_FragColor = vec4(1.0); }", set: () => {},
  });
  const canvas = document.createElement("canvas");
  const width = canvas.width = 240, height = canvas.height = 120;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, {
    preserveDrawingBuffer: true, stencil: true, disableWebGL2Support: false,
  });
  engine.setSize(width, height);
  const webGLVersion = engine.webGLVersion;
  await onProgress?.({ stage: "engine-created", state: "metadata", data: {
    webGLVersion, babylonVersion: Engine.Version,
    adapter: engine.getInfo(), width: canvas.width, height: canvas.height,
    viewport: { width: innerWidth, height: innerHeight }, devicePixelRatio,
    renderScale: 1 / engine.getHardwareScalingLevel(), userAgent: navigator.userAgent,
  } });
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0, 0, 0, 1);
  if (options.antiAliasing) {
    // Only a world view's Scene follows the tier's anti-aliasing.
    allowSceneScreenShadows(scene, () => false);
    const { method, quality } = antiAliasingSettingsFor(options.antiAliasing);
    updateSceneRenderingSettings(scene, { antiAliasing: { method }, quality: normalizeRenderingQuality({
      postprocessing: { resolutionScale: 1, antiAliasingQuality: quality, ambientOcclusion: false, reflections: false, volumetricLighting: false },
    }) });
  }
  const camera = new FreeCamera("Shared Outline Camera", new Vector3(0, 0, -5), scene);
  camera.setTarget(Vector3.Zero());
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoLeft = -3; camera.orthoRight = 3;
  camera.orthoTop = 1.5; camera.orthoBottom = -1.5;
  camera.minZ = 0.1; camera.maxZ = 20;
  scene.activeCamera = camera;
  const material = new StandardMaterial("Unlit Gray Receiver", scene);
  material.disableLighting = true;
  material.emissiveColor = new Color3(0.2, 0.2, 0.2);
  const source = MeshBuilder.CreateBox("Shared Source", { size: 0.8 }, scene);
  source.material = material;
  source.position.x = 100;
  const instances = [-1.5, 0, 1.5].map((x, index) => {
    const mesh = source.createInstance(`Actor ${index}`);
    mesh.position.x = x;
    return mesh;
  });
  const targets = instances.map((mesh, index) => ({ key: `actor-${index}`, meshes: [mesh] }));
  const owner = SharedOutlineOwner.forScene(scene);
  const view = owner.createView("shared-outline-proof");
  const renderer = new SceneRenderCoordinator(scene, { seedsFromSceneDepth: options.overSceneDepth === true });
  const detach = renderer.attachSharedOutline(view);
  const contributions: Record<string, SharedOutlineContribution> = {
    global: { kind: "global", targets: [targets[0]!], color: [1, 0, 0], width: 2, throughMeshes: false },
    component: { kind: "component", targets: [targets[1]!], color: [0, 0, 1], width: 2, throughMeshes: false },
    selection: { kind: "selection", targets: [targets[2]!], color: [0, 1, 0], width: 2, throughMeshes: true },
  };
  const objectIds = new WeakMap<object, number>();
  let nextObjectId = 1;
  const objectId = (object: object) => {
    let id = objectIds.get(object);
    if (id === undefined) { id = nextObjectId++; objectIds.set(object, id); }
    return id;
  };
  const snapshots: {
    name: string;
    image: string;
    lanes: { red: number; green: number; blue: number }[];
    redCoverage: number[];
    /** Pixels a red stroke covers in part (a fifth to four fifths), per lane. */
    partlyRed: number[];
    coveredPartialRed: number;
    coveredBoundaryRed: number;
    /** Pixels a red stroke covers in any part within 0.9 by 0.6 of the view's middle, in the default orthographic view. */
    middleRed: number;
    drawingBuffer: { width: number; height: number };
    draws: number;
    tasks: ReturnType<SceneRenderCoordinator["taskNames"]>;
    outline: ReturnType<SceneRenderCoordinator["sharedOutlineDiagnostics"]>;
    renderers: number[];
    textures: number[];
    objectRenderers: number;
    reservations: ReturnType<typeof managedRenderReservations>;
    owner: ReturnType<typeof owner.diagnostics>;
    view: ReturnType<typeof view.diagnostics>;
  }[] = [];
  const waitFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const capture = async (name: string) => {
    await onProgress?.({ stage: name, state: "preparing" });
    const prepared = await renderer.prepare();
    for (let frame = 0; frame < 3; frame++) {
      engine.beginFrame();
      try {
        beginEngineDrawCallFrame(engine);
        const result = renderer.render();
        if (!result.rendered || !result.readyForPresentation || result.path !== "frameGraph" || prepared.path !== result.path)
          throw new Error(`${name}: unprepared production presentation ${JSON.stringify({ prepared, result })}`);
      } finally { engine.endFrame(); }
      if (frame < 2) await waitFrame();
    }
    // The presented canvas is read through a 2D copy, in its channel and row order.
    const captureWidth = canvas.width, captureHeight = canvas.height;
    const copy = document.createElement("canvas"); copy.width = captureWidth; copy.height = captureHeight;
    const context = copy.getContext("2d")!;
    context.drawImage(canvas, 0, 0);
    const pixels = context.getImageData(0, 0, captureWidth, captureHeight).data;
    const lanes = Array.from({ length: 3 }, () => ({ red: 0, green: 0, blue: 0 }));
    const redCoverage = [0, 0, 0];
    const partlyRed = [0, 0, 0];
    let coveredPartialRed = 0;
    let coveredBoundaryRed = 0;
    let middleRed = 0;
    for (let y = 0; y < captureHeight; y++) for (let x = 0; x < captureWidth; x++) {
      const offset = (y * captureWidth + x) * 4;
      const r = pixels[offset]!, g = pixels[offset + 1]!, b = pixels[offset + 2]!;
      const lane = lanes[Math.min(2, Math.floor(x / (captureWidth / 3)))]!;
      const red = Math.max(0, r - Math.max(g, b)) / 255;
      redCoverage[Math.min(2, Math.floor(x / (captureWidth / 3)))]! += red;
      if (red > 0.2 && red < 0.8) partlyRed[Math.min(2, Math.floor(x / (captureWidth / 3)))]!++;
      if (red > 0.05 && Math.abs(x / captureWidth - 0.5) < 0.15 && Math.abs(y / captureHeight - 0.5) < 0.2) middleRed++;
      if (r > 200 && g < 40 && b < 40) {
        lane.red++;
        // Right half of the middle receiver, well inside the nearer occluder.
        if (x >= 127 / width * captureWidth && x <= 138 / width * captureWidth &&
          y >= 40 / height * captureHeight && y <= 80 / height * captureHeight) coveredPartialRed++;
        if (x >= 124 / width * captureWidth && x <= 126 / width * captureWidth &&
          y >= 48 / height * captureHeight && y <= 72 / height * captureHeight) coveredBoundaryRed++;
      }
      if (g > 200 && r < 40 && b < 40) lane.green++;
      if (b > 200 && r < 40 && g < 40) lane.blue++;
    }
    const snapshot = {
      name, image: copy.toDataURL("image/png"), lanes, redCoverage, partlyRed, coveredPartialRed, coveredBoundaryRed, middleRed,
      drawingBuffer: { width: captureWidth, height: captureHeight },
      draws: readEngineDrawCalls(engine), tasks: renderer.taskNames(),
      outline: renderer.sharedOutlineDiagnostics(),
      // The coordinator deliberately removes its graph from scene.frameGraphs.
      // Its real ObjectRenderers are recreated on a graph rebuild, unlike that empty list.
      renderers: scene.objectRenderers.map(objectId),
      textures: engine.getLoadedTexturesCache().map(objectId).sort((a, b) => a - b),
      objectRenderers: scene.objectRenderers.length,
      reservations: managedRenderReservations(engine),
      owner: owner.diagnostics(), view: view.diagnostics(),
    };
    snapshots.push(snapshot);
    const { image, ...data } = snapshot;
    await onProgress?.({ stage: name, state: "captured", data, image });
    return snapshot;
  };
  const mount = (key: string, contribution = contributions[key]!) => {
    setOutlineContribution(view, key, contribution);
    // This is the same cleanup a component/view host owns on disposal.
    return () => removeOutlineContribution(view, key);
  };
  const retireWithoutDrawing = async () => {
    await onProgress?.({ stage: "unpresented-retirement", state: "preparing" });
    const before = managedRenderReservations(engine);
    const unpresentedScene = new Scene(engine);
    const unpresentedCamera = new FreeCamera("Unpresented Camera", new Vector3(0, 0, -4), unpresentedScene);
    unpresentedCamera.setTarget(Vector3.Zero());
    unpresentedScene.activeCamera = unpresentedCamera;
    const mesh = MeshBuilder.CreateBox("Unpresented Receiver", { size: 1 }, unpresentedScene);
    const unpresentedOwner = SharedOutlineOwner.forScene(unpresentedScene);
    const unpresentedView = unpresentedOwner.createView("unpresented-outline-view");
    const unpresentedRenderer = new SceneRenderCoordinator(unpresentedScene);
    const unpresentedDetach = unpresentedRenderer.attachSharedOutline(unpresentedView);
    let deadline: number | undefined;
    try {
      setOutlineContribution(unpresentedView, "selection", {
        kind: "selection", targets: [{ key: "unpresented-actor", meshes: [mesh] }],
        color: [0, 1, 0], width: 2, throughMeshes: true,
      });
      const prepared = await unpresentedRenderer.prepare();
      const allocated = managedRenderReservations(engine);
      await onProgress?.({ stage: "unpresented-retirement", state: "retiring", data: { before, allocated, preparedPath: prepared.path } });
      unpresentedDetach();
      unpresentedView.dispose();
      await unpresentedRenderer.retire();
      const released = Promise.all([unpresentedRenderer.whenReleased(), unpresentedOwner.whenReleased()]);
      // No unpresentedRenderer.render() occurs. Existing Engine boundaries drain
      // deferred native frees without treating an unpresented scene as accepted.
      for (let frame = 0; frame < 3; frame++) {
        await waitFrame();
        engine.beginFrame(); engine.endFrame();
      }
      await Promise.race([released, new Promise<never>((_, reject) => {
        deadline = window.setTimeout(() => reject(new Error("Prepared but unpresented outline resources did not retire.")), 5_000);
      })]);
      // The light block's one-texel shadow atlas stand-in is the Scene's, made on its first lit compile and disposed with
      // it (shadow-atlas.ts `shadowAtlasTexture`), so retiring the renderer and outline leaves it: not theirs to release.
      const retainedRenderers = unpresentedScene.objectRenderers.filter((renderer) => renderer.name !== "hapticShadowAtlasPlaceholder").length;
      return { preparedPath: prepared.path, before, allocated, after: managedRenderReservations(engine), retainedRenderers };
    } finally {
      window.clearTimeout(deadline);
      unpresentedDetach(); unpresentedView.dispose(); unpresentedRenderer.dispose(); unpresentedScene.dispose();
    }
  };
  try {
    await capture("disabled-baseline");
    for (const key of ["global", "component", "selection"]) mount(key);
    await capture("three-disjoint-instances");
    for (let repeat = 0; repeat < 8; repeat++)
      for (const key of ["global", "component", "selection"]) mount(key);
    await capture("identical-requests");
    instances[0]!.rotation.z = 0.35;
    await capture("slanting-silhouette");
    instances[0]!.rotation.z = 0;
    await capture("upright-again");
    // The middle actor is 32 pixels wide, 40 pixels a unit: its silhouette lies on the borders of the 8-pixel blocks the
    // stroke looks at first, and a pixel to either side of them, for strokes that need a block's own pixels and wider ones.
    for (const strokeWidth of [2, 6]) {
      mount("component", { ...contributions.component!, width: strokeWidth });
      for (const off of [-1, 0, 1]) {
        instances[1]!.position.set(off / 40, 0.1 + off / 40, 0);
        await capture(`block-border-${off}-width-${strokeWidth}`);
      }
      // Half outside the view past a corner of it; then level with its left edge, the stroke there outside.
      instances[1]!.position.set(-3, -1.5, 0);
      await capture(`view-corner-width-${strokeWidth}`);
      instances[1]!.position.set(-2.6, 0.9, 0);
      await capture(`view-edge-width-${strokeWidth}`);
    }
    instances[1]!.position.set(0, 0, 0);
    mount("component");
    await capture("blocks-restored");
    mount("global", { ...contributions.global!, targets, distanceFade: { start: 6, end: 10 } });
    await capture("fade-near");
    camera.position.z = -8;
    await capture("fade-middle");
    camera.position.z = -9.5;
    await capture("fade-subpixel");
    camera.position.z = -11;
    await capture("fade-far");
    camera.position.z = -5;
    await capture("fade-return");
    mount("global", { ...contributions.global!, targets, width: 0.25, distanceFade: { start: 6, end: 10 } });
    await capture("fade-quarter-pixel-near");
    camera.position.z = -9.5;
    await capture("fade-quarter-pixel-shrinking");
    camera.position.z = -11;
    mount("global");
    await capture("fade-disabled-far");
    mount("global", { ...contributions.global!, distanceFade: { start: 6, end: 10 } });
    camera.mode = Camera.PERSPECTIVE_CAMERA;
    camera.position.z = -5;
    await capture("fade-perspective-near");
    camera.position.z = -11;
    await capture("fade-perspective-far");
    engine.useReverseDepthBuffer = true;
    camera.position.z = -5;
    camera.getProjectionMatrix(true);
    await capture("fade-reverse-depth-near");
    camera.position.z = -11;
    await capture("fade-reverse-depth-far");
    engine.useReverseDepthBuffer = false;
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.position.z = -5;
    camera.getProjectionMatrix(true);
    mount("global");
    mount("component", { ...contributions.component!, color: [1, 0, 0], width: 4 });
    await capture("live-component-color-and-width");
    mount("component");
    await capture("live-component-style-restored");
    mount("component", { ...contributions.component!, throughMeshes: true });
    await capture("all-visibility-groups");
    for (let cycle = 0; cycle < 3; cycle++) {
      engine.setSize(320, 160);
      await capture(`resize-${cycle}-larger`);
      engine.setSize(width, height);
      await capture(`resize-${cycle}-restored`);
    }
    mount("component");
    const siblingView = owner.createView("unpresented-sibling-view");
    setOutlineContribution(siblingView, "selection", { ...contributions.selection!, targets: [targets[0]!] });
    await capture("sibling-view-selection-isolated");
    siblingView.dispose();
    await capture("sibling-view-disposed");

    // One actor identity can span very different camera distances. Fade must
    // use the surface depth, not an actor/source center or per-ID distance.
    for (const instance of instances) instance.setEnabled(false);
    const thin = MeshBuilder.CreateBox("Thin Fade Distances", { size: 0.8 }, scene);
    thin.material = material;
    const matrices = new Float32Array(32);
    Matrix.Translation(-1.5, 0, 0).copyToArray(matrices, 0);
    Matrix.Translation(1.5, 0, 6).copyToArray(matrices, 16);
    thin.thinInstanceSetBuffer("matrix", matrices, 16);
    mount("global", { ...contributions.global!, targets: [{ key: "thin-fade", meshes: [thin] }], distanceFade: { start: 6, end: 10 } });
    await capture("fade-thin-near-and-far");
    thin.dispose();
    for (const instance of instances) instance.setEnabled(true);
    mount("global");

    const defaultMaterialMesh = MeshBuilder.CreateBox("No Assigned Material", { size: 0.35 }, scene);
    defaultMaterialMesh.position.set(0, 1.05, 0);
    // Null is a real ordinary-mesh authoring state; Babylon draws scene.defaultMaterial.
    defaultMaterialMesh.material = null;
    mount("default-material-selection", { ...contributions.selection!, targets: [{ key: "default-material-actor", meshes: [defaultMaterialMesh] }] });
    renderer.invalidate();
    await capture("no-assigned-material-selected");
    removeOutlineContribution(view, "default-material-selection");
    defaultMaterialMesh.dispose();
    renderer.invalidate();
    await capture("no-assigned-material-removed");

    for (const removed of ["component", "global", "selection"]) {
      removeOutlineContribution(view, removed);
      await capture(`remove-${removed}`);
      const dispose = mount(removed);
      await capture(`restore-${removed}`);
      dispose();
      await capture(`dispose-${removed}`);
      mount(removed);
    }

    // Registration order and membership order must not repurpose mesh-owned IDs.
    for (const key of ["global", "component", "selection"]) removeOutlineContribution(view, key);
    for (const key of ["selection", "component", "global"]) mount(key);
    await capture("consumer-order-reversed");
    const allGlobal: SharedOutlineContribution = { ...contributions.global!, targets: [...targets] };
    mount("global", allGlobal);
    await capture("overlap-with-global");
    mount("global", { ...allGlobal, targets: [...targets].reverse() });
    await capture("membership-order-reversed");
    mount("selection", { ...contributions.selection!, targets: [targets[1]!] });
    await capture("same-instance-selection-wins");
    removeOutlineContribution(view, "selection");
    await capture("same-instance-component-survives");
    removeOutlineContribution(view, "component");
    await capture("same-instance-global-revealed");

    // Geometry stays fixed when comparing strict and intentional through visibility.
    const occluders = [-1.5, 0.4, 1.5].map((x, index) => {
      const mesh = MeshBuilder.CreateBox(`Occluder ${index}`, { width: index === 1 ? 0.65 : 1.2, height: 1.2, depth: 0.2 }, scene);
      mesh.material = material;
      mesh.position.set(x, 0, -1);
      return mesh;
    });
    renderer.invalidate();
    await capture("strict-full-and-partial-occlusion");
    mount("component", { ...contributions.component!, targets: [targets[2]!], throughMeshes: true });
    await capture("through-component-keeps-global-strict");
    removeOutlineContribution(view, "component");
    await capture("through-component-removed");
    for (const mesh of occluders) mesh.dispose();
    renderer.invalidate();
    await capture("occluders-removed");
    // The box front is z=-0.4. This nearer plane is distinguishable in depth32,
    // but a broad normalized-depth epsilon can incorrectly paint onto its face.
    const closeOccluder = MeshBuilder.CreatePlane("Close Partial Occluder", { width: 0.65, height: 1.2 }, scene);
    closeOccluder.material = material;
    closeOccluder.position.set(0.4, 0, -0.4001);
    renderer.invalidate();
    await capture("close-partial-occluder");
    closeOccluder.dispose();
    renderer.invalidate();
    await capture("close-partial-occluder-removed");

    // Seen from above and at an angle, the floor's next pixels lie nearer than the foot of what stands there.
    for (const instance of instances) instance.setEnabled(false);
    const standing = MeshBuilder.CreateBox("Standing", { size: 1 }, scene);
    const floor = MeshBuilder.CreateGround("Floor", { width: 12, height: 12 }, scene);
    standing.material = floor.material = material;
    standing.rotation.y = 0.5;
    floor.position.y = -0.5;
    camera.mode = Camera.PERSPECTIVE_CAMERA;
    camera.position.set(0, 2, -4);
    camera.setTarget(Vector3.Zero());
    mount("global", { ...contributions.global!, targets: [{ key: "standing", meshes: [standing] }] });
    renderer.invalidate();
    await capture("standing-on-a-floor");
    floor.dispose();
    renderer.invalidate();
    await capture("standing-on-nothing");
    standing.dispose();
    for (const instance of instances) instance.setEnabled(true);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.position.set(0, 0, -5);
    camera.setTarget(Vector3.Zero());
    camera.getProjectionMatrix(true);
    mount("global", allGlobal);
    renderer.invalidate();
    await capture("standing-removed");

    // One shape made of parts at several depths: steps in depth inside it, at many slants, and no silhouette there.
    for (const instance of instances) instance.setEnabled(false);
    const back = MeshBuilder.CreateBox("Back", { width: 3, height: 2.4, depth: 0.2 }, scene);
    const parts = [back, ...Array.from({ length: 7 }, (_, index) => {
      const bar = MeshBuilder.CreateBox(`Bar ${index}`, { width: 1.6, height: 0.09, depth: 0.1 }, scene);
      bar.position.set(0, (index - 3) * 0.17, -0.6);
      bar.rotation.set(0.6, 0.5, 0.08 + index * 0.05);
      return bar;
    })];
    for (const part of parts) part.material = material;
    mount("global", { ...contributions.global!, targets: [{ key: "parts", meshes: parts }] });
    renderer.invalidate();
    await capture("parts-of-one-shape");
    for (const part of parts) part.dispose();
    for (const instance of instances) instance.setEnabled(true);
    mount("global", allGlobal);
    renderer.invalidate();
    await capture("parts-removed");

    // Forty-eight independent colors use the same visibility-group pass budget.
    mount("component", { ...contributions.component!, throughMeshes: true });
    mount("selection");
    await capture("style-count-baseline");
    const many = Array.from({ length: 48 }, (_, index) => {
      const mesh = source.createInstance(`Style Actor ${index}`);
      mesh.scaling.setAll(0.18);
      mesh.position.set((index % 12 - 5.5) * 0.44, Math.floor(index / 12) * 0.28 - 0.42, -0.7);
      mount(`style-${index}`, {
        kind: "component", targets: [{ key: `style-actor-${index}`, meshes: [mesh] }],
        color: [(index % 5) / 4, (index % 7) / 6, (index % 11) / 10],
        width: 1 + (index % 3), throughMeshes: false,
      });
      return mesh;
    });
    renderer.invalidate();
    await capture("forty-eight-independent-styles");
    for (let index = 0; index < many.length; index++) removeOutlineContribution(view, `style-${index}`);
    for (const mesh of many) mesh.dispose();
    for (const key of ["global", "component", "selection"]) removeOutlineContribution(view, key);

    // Populate CPU identities with empty geometry, then draw three exact IDs.
    // Different colors distinguish 2048/2049 aliasing in a half-float mask;
    // 65535 checks the high byte and the reserved zero/background distinction.
    const desiredIds = [2048, 2049, 65_535];
    const firstId = owner.diagnostics().identityCount + 1;
    const highTargets = Array.from({ length: 65_536 - firstId }, (_, index) => {
      const id = firstId + index;
      const lane = desiredIds.indexOf(id);
      return { key: `precision-${String(index).padStart(5, "0")}`, meshes: lane < 0 ? [] : [instances[lane]!] };
    });
    const highTargetFor = (id: number) => highTargets[id - firstId]!;
    mount("high-id-global", { ...contributions.global!, targets: highTargets });
    mount("component", { ...contributions.component!, targets: [highTargetFor(2049)] });
    mount("selection", { ...contributions.selection!, targets: [highTargetFor(65_535)] });
    renderer.invalidate();
    await capture("high-identity-colors");
    const highIdentities = desiredIds.map((id) => owner.identityForKey(highTargetFor(id).key));
    removeOutlineContribution(view, "component");
    await capture("high-identity-component-removed");
    for (const key of ["high-id-global", "component", "selection"]) removeOutlineContribution(view, key);
    renderer.invalidate();
    await capture("all-disabled-retired");
    await capture("all-disabled-steady");
    // The context goes and comes back with nothing changed: every identity is as the lost buffers held it.
    for (const key of ["global", "component", "selection"]) mount(key);
    const settle = async () => {
      const deadline = performance.now() + 30_000;
      for (;;) {
        await renderer.prepare();
        engine.beginFrame();
        const result = renderer.render();
        engine.endFrame();
        if (result.rendered && result.readyForPresentation) return;
        if (performance.now() > deadline) throw new Error(`The view did not settle: ${JSON.stringify(result)}`);
        await waitFrame();
      }
    };
    await settle();
    await capture("before-context-loss");
    const loss = engine._gl.getExtension("WEBGL_lose_context");
    if (!loss) throw new Error("This browser cannot lose a context on request");
    const lost = new Promise<void>((resolve) => engine.onContextLostObservable.addOnce(() => resolve()));
    const restored = new Promise<void>((resolve) => engine.onContextRestoredObservable.addOnce(() => resolve()));
    loss.loseContext();
    await lost;
    // The browser allows a restore only once the loss has been dispatched.
    await waitFrame();
    loss.restoreContext();
    await restored;
    await settle();
    await capture("context-restored");
    const unpresentedRetirement = await retireWithoutDrawing();
    return {
      webGLVersion,
      babylonVersion: Engine.Version, adapter: engine.getInfo(),
      width: canvas.width, height: canvas.height, viewport: { width: innerWidth, height: innerHeight },
      devicePixelRatio, renderScale: 1 / engine.getHardwareScalingLevel(),
      userAgent: navigator.userAgent,
      warmup: "Three production coordinator draws after ready preparation per state",
      highIdentities,
      unpresentedRetirement,
      snapshots,
    };
  } finally {
    detach();
    await renderer.retire();
    view.dispose();
    scene.dispose(); engine.dispose(); canvas.remove();
  }
}
