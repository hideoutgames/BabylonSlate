import { CascadedShadowGenerator } from "@babylonjs/core/Lights/Shadows/cascadedShadowGenerator";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Effect } from "@babylonjs/core/Materials/effect";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { Scene } from "@babylonjs/core/scene";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { normalizeShadowSettings, UNITS_PER_METRE } from "@haptic/core";
import { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import { afterEach, expect, it, vi } from "vitest";
import { setTileBasedGpu } from "./device-profile";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { sceneShadowController } from "./shadow-controller";
import { ShadowMapRefresh } from "./shadow-map-refresh";
import { captureShadowDiagnostics } from "./shadow-diagnostics";
import { shadowAtlasTexture, type AtlasCascadedShadowGenerator, type AtlasShadowGenerator } from "./shadow-atlas";
import { shadowCascadeReach } from "./shadow-filter";
import { sceneRenderingSettings, updateSceneRenderingSettings } from "./render-settings";
import { createColliderVisualMesh } from "./collider-visual";
import { markSmoothNormalShadowCaster, SMOOTH_CASTER_NORMAL_BIAS_TEXELS } from "./shadow-bias";

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

async function fixture(kind: "point" | "spot" | "sun" = "point", shadows: Parameters<typeof normalizeShadowSettings>[0] = {}) {
  const engine = new NullEngine();
  engines.push(engine);
  // A shipped Engine's texture limit holds a point light's six tiles in the atlas, and it draws cascades: the sun's
  // atlas map is one.
  Object.assign(engine.getCaps(), { maxTexturesImageUnits: 16, maxTextureSize: 4096 });
  engine._features.supportCSM = true;
  engine._features.supportShadowSamplers = true;
  // The installed NullEngine omits the WebGL MRT hooks. Complete only those GPU
  // boundaries; all maps, tasks and refresh gates run.
  vi.spyOn(engine, "buildTextureLayout").mockImplementation(
    (enabled, backbuffer) =>
      backbuffer
        ? [0x0405]
        : enabled.map((value, index) => (value ? 0x8ce0 + index : 0)),
  );
  vi.spyOn(engine, "bindAttachments").mockImplementation(() => {});
  vi.spyOn(engine, "restoreSingleAttachment").mockImplementation(() => {});
  vi.spyOn(engine, "restoreSingleAttachmentForRenderTarget").mockImplementation(
    () => {},
  );
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 2, -7), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  updateSceneRenderingSettings(scene, {
    shadows: normalizeShadowSettings({
      cascades: 1,
      localMapSize: 256,
      mapSize: 256,
      maxLocalLights: 1,
      ...shadows,
    }),
  });
  const mesh = MeshBuilder.CreateBox("caster", {}, scene);
  const material = new StandardMaterial("opaque", scene);
  mesh.material = material;
  const light =
    kind === "point"
      ? new PointLight("point", new Vector3(0, 3, -2), scene)
      : kind === "spot"
        ? new SpotLight(
            "spot",
            new Vector3(0, 3, -2),
            new Vector3(0, -1, 0.5),
            Math.PI / 2,
            1,
            scene,
          )
        : new DirectionalLight("sun", new Vector3(0.4, -1, 0.6), scene);
  const controller = sceneShadowController(scene);
  controller.register(light, true);
  controller.sync();
  const generator = controller.generator(light)!;
  const map = generator.getShadowMap()!;
  const texture = map.getInternalTexture()!;
  await material.forceCompilationAsync(mesh);
  await generator.forceCompilationAsync();
  let faces = 0;
  const bind = engine.bindFramebuffer.bind(engine);
  const framebuffer = vi
    .spyOn(engine, "bindFramebuffer")
    .mockImplementation((target, ...args) => {
      if (target === map.renderTarget) faces++;
      bind(target, ...args);
    });
  const graph = new ForwardSceneFrameGraph(scene);
  const render = () => {
    const previous = faces;
    expect(graph.render(camera, false)).toEqual({ path: "frameGraph", drewOutput: true });
    return faces - previous;
  };
  return {
    engine,
    scene,
    camera,
    mesh,
    light,
    controller,
    generator,
    map,
    texture,
    graph,
    render,
    framebuffer,
    faces: () => faces,
  };
}

it.each(["point", "spot", "sun"] as const)(
  "borrows the admitted %s map without preparation draws, duplicate rendering or ownership transfer",
  async (kind) => {
    const {
      scene,
      camera,
      mesh,
      light,
      controller,
      generator,
      map,
      texture,
      graph,
      render,
      faces,
    } = await fixture(kind);
    const collider = createColliderVisualMesh(scene, "collider-guide", {
      kind: "capsule", radius: 0.5, halfHeight: 1,
    });
    controller.setParticipation(collider, { castShadows: true });
    controller.sync();
    const references = texture._references;
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    // Preparation may make the light block's shared stand-ins; drawing makes nothing.
    const textures = scene.textures.length;
    expect(faces()).toBe(0);
    const count = kind === "point" ? 6 : 1;
    expect(render()).toBe(count);
    // Every map, the sun's cascades too, draws once per change of what it holds.
    expect(render()).toBe(0);
    collider.position.x = 2;
    collider.setEnabled(false);
    expect(render()).toBe(0);
    collider.setEnabled(true);
    expect(render()).toBe(0);
    mesh.position.x = 0.4;
    expect(render()).toBe(count);
    light.position.x += 0.5;
    expect(render()).toBe(count);
    expect(controller.generator(light)).toBe(generator);
    expect(generator.getShadowMap()).toBe(map);
    expect(map.getInternalTexture()).toBe(texture);
    expect(texture._references).toBe(references);
    expect(scene.textures).toHaveLength(textures);
    expect(light.getShadowGenerators()?.size).toBe(1);
    graph.dispose();
    expect(texture._references).toBe(references);
    expect(scene.textures).toContain(map);
    expect(controller.generator(light)).toBe(generator);
    map.resetRefreshCounter();
    const previous = faces();
    scene.render(false);
    expect(faces() - previous).toBe(count);
  },
);

it.each(["point", "spot"] as const)(
  "walks %s casters once per graph frame and refreshes edits made after any earlier hook",
  async (kind) => {
    const { scene, camera, mesh, graph, render } = await fixture(kind);
    const count = kind === "point" ? 6 : 1;
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(render()).toBe(count);
    const walk = vi.spyOn(ShadowMapRefresh.prototype, "syncCasters");
    expect(render()).toBe(0);
    expect(walk).toHaveBeenCalledTimes(1);
    // Babylon recomputes world matrices after the target observable, so a move
    // made by a hook that follows the controller's own must still redraw the map.
    scene.onBeforeRenderObservable.addOnce(() => {
      mesh.position.x += 0.4;
    });
    expect(render()).toBe(count);
    scene.onBeforeRenderTargetsRenderObservable.addOnce(() => {
      mesh.position.x += 0.4;
    });
    expect(render()).toBe(count);
    scene.onBeforeRenderTargetsRenderObservable.addOnce(() => {
      mesh.isVisible = false;
    });
    expect(render()).toBe(count);
    expect(render()).toBe(0);
    graph.dispose();
  },
);

/** The world texel and automatic depth bias the sun's first cascade needs for the projection it holds. */
function cascadeBias(generator: CascadedShadowGenerator, authoredDepthBias: number) {
  const m = generator.getCascadeProjectionMatrix(0)!.m;
  const worldTexelSize = Math.max(2 / Math.abs(m[0]!), 2 / Math.abs(m[5]!)) / 256;
  const depth = 2 / Math.abs(m[10]!);
  // PCF's quarter-texel raster correction over the depth interval, scaled for depth-clamped hardware depth.
  return { worldTexelSize, bias: Math.max(authoredDepthBias, Math.min(0.05, (0.25 * worldTexelSize) / depth / 1.5)) };
}

it("lists each of a map's layers, frame after frame, into that layer's own list", async () => {
  // The break: one list shared by every face (or emptied before each query) gives up its storage and grows it again
  // for every layer of every frame.
  const { camera, mesh, map, graph, render } = await fixture("point");
  // Whose page is drawn whole, every face, when a caster moves.
  setTileBasedGpu(mesh.getEngine(), true);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(render()).toBe(6);
  // Each face's list as the face's own render asked for it (a face's planes are set only while it renders).
  const list = map.getCustomRenderList!;
  type Listed = { layer: number; list: AbstractMesh[]; held: AbstractMesh[] };
  const frames: Listed[][] = [];
  map.getCustomRenderList = (layer, ...rest) => {
    const listed = list(layer, ...rest)!;
    frames.at(-1)!.push({ layer, list: listed, held: listed.slice() });
    return listed;
  };
  for (const x of [0.4, 0.8]) {
    frames.push([]);
    mesh.position.x = x;
    expect(render()).toBe(6);
  }
  const [first, second] = frames as [Listed[], Listed[]];
  expect(first.map((entry) => entry.layer)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(second.map((entry) => entry.layer)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(new Set(first.map((entry) => entry.list)).size).toBe(6);
  second.forEach((entry, face) => expect(entry.list).toBe(first[face]!.list));
  // Each face lists what its own planes hold: the box, off to one side of the light, in some faces and not in others.
  const holding = second.filter((entry) => entry.held.includes(mesh)).length;
  expect(holding).toBeGreaterThan(0);
  expect(holding).toBeLessThan(6);
  graph.dispose();
});

it("draws no map layer with shadow passes off, and binds each without its casters with casters off", async () => {
  const { camera, mesh, controller, map, graph, render } = await fixture("spot");
  const listed = () => map.getCustomRenderList!(0, [], 0)!.slice();
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(render()).toBe(1);
  expect(render()).toBe(0);
  expect(listed()).toEqual([mesh]);
  // Passes off: the map keeps the depth it holds. Switching makes every map due, and it stays due until passes run.
  expect(controller.setDebug("passes", false)).toBe(true);
  expect(controller.setDebug("passes", false)).toBe(false);
  expect(render()).toBe(0);
  expect(render()).toBe(0);
  expect(controller.setDebug("passes", true)).toBe(true);
  expect(render()).toBe(1);
  expect(render()).toBe(0);
  // Casters off: the layer is bound and cleared once more, and lists nothing.
  expect(controller.setDebug("casters", false)).toBe(true);
  expect(render()).toBe(1);
  expect(listed()).toEqual([]);
  expect(controller.setDebug("casters", true)).toBe(true);
  expect(render()).toBe(1);
  expect(listed()).toEqual([mesh]);
  graph.dispose();
});

it.each([
  ["spot", "localpasses", "sunpasses"],
  ["point", "localpasses", "sunpasses"],
  ["sun", "sunpasses", "localpasses"],
] as const)("keeps a drawn %s map with %s off, and draws it with %s off", async (kind, own, other) => {
  const { camera, mesh, controller, graph, render } = await fixture(kind);
  const count = kind === "point" ? 6 : 1;
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(render()).toBe(count);
  // The other kind's passes off: this map is due again (every map is, on a switch) and draws.
  expect(controller.setDebug(other, false)).toBe(true);
  expect(render()).toBe(count);
  expect(controller.setDebug(other, true)).toBe(true);
  expect(render()).toBe(count);
  // Its own kind's passes off: it keeps the depth it holds, even with a caster moved, and stays due.
  expect(controller.setDebug(own, false)).toBe(true);
  mesh.position.x += 0.4;
  expect(render()).toBe(0);
  expect(render()).toBe(0);
  expect(controller.setDebug(own, true)).toBe(true);
  expect(render()).toBe(count);
  expect(render()).toBe(0);
  graph.dispose();
});

it("binds current directional projection bias before the managed caster draw without replacing resources", async () => {
  const { scene, camera, light, controller, generator, map, texture, graph, render } =
    await fixture("sun");
  expect(generator).toBeInstanceOf(CascadedShadowGenerator);
  const sun = generator as CascadedShadowGenerator;
  // A short view keeps the cascade's texels fine enough for a bias below the guard's ceiling.
  camera.maxZ = 10;
  const authored = structuredClone(sceneRenderingSettings(scene).shadows);
  const uniforms: Array<[number, number]> = [];
  const setFloat3 = Effect.prototype.setFloat3;
  vi.spyOn(Effect.prototype, "setFloat3").mockImplementation(function (this: Effect, name, x, y, z) {
    if (name === "biasAndScaleSM") uniforms.push([x, y]);
    return setFloat3.call(this, name, x, y, z);
  });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  uniforms.length = 0;
  expect(render()).toBe(1);
  expect(uniforms.length).toBeGreaterThan(0);
  const first = cascadeBias(sun, authored.depthBias);
  // The automatic bias, not the authored floor or the guard's ceiling, is what this draw needs.
  expect(first.bias).toBeGreaterThan(authored.depthBias);
  expect(first.bias).toBeLessThan(0.05);
  for (const [bias, normalBias] of uniforms) {
    expect(bias).toBeCloseTo(first.bias, 8);
    // The default 5 mm.
    expect(normalBias).toBe(0.5);
  }
  const previousDraw = captureShadowDiagnostics(scene).lights[0].generator!.lastDrawBias;
  expect(previousDraw).toHaveLength(1);
  expect(previousDraw[0].worldTexelSize).toBeCloseTo(first.worldTexelSize, 8);
  // A wider view refits the cascade over more of the world.
  camera.fov *= 1.5;
  scene.incrementRenderId();
  expect(map.isReadyForRendering()).toBe(true);
  // Native readiness never changes the map's texels; it must not replace the
  // provenance of the previous real draw.
  expect(captureShadowDiagnostics(scene).lights[0].generator!.lastDrawBias).toEqual(previousDraw);
  uniforms.length = 0;
  expect(render()).toBe(1);
  expect(uniforms.length).toBeGreaterThan(0);
  const second = cascadeBias(sun, authored.depthBias);
  expect(second.worldTexelSize).toBeGreaterThan(first.worldTexelSize);
  for (const [bias] of uniforms) expect(bias).toBeCloseTo(second.bias, 8);
  expect(controller.effectiveBias(light)[0].worldTexelSize).toBeCloseTo(second.worldTexelSize, 8);
  expect(controller.effectiveBias(light)[0].renderId).toBeGreaterThan(previousDraw[0].renderId);
  expect(controller.generator(light)).toBe(generator);
  expect(generator.getShadowMap()).toBe(map);
  expect(map.getInternalTexture()).toBe(texture);
  expect(sceneRenderingSettings(scene).shadows).toEqual(authored);
  graph.dispose();
});

it("insets smooth-normal casters by world texels while other casters keep the authored normal bias", async () => {
  const { scene, camera, mesh, light, controller, generator, graph, render } = await fixture("sun");
  const terrain = MeshBuilder.CreateGround("terrain", { width: 4, height: 4, subdivisions: 4 }, scene);
  terrain.material = mesh.material;
  markSmoothNormalShadowCaster(terrain);
  controller.sync();
  await generator.forceCompilationAsync();
  let normalBias = Number.NaN;
  let caster: unknown = null;
  const drawn = new Map<unknown, number>();
  const setFloat3 = Effect.prototype.setFloat3;
  vi.spyOn(Effect.prototype, "setFloat3").mockImplementation(function (this: Effect, name, x, y, z) {
    if (name === "biasAndScaleSM") normalBias = y;
    return setFloat3.call(this, name, x, y, z);
  });
  generator.onBeforeShadowMapRenderMeshObservable.add((rendered) => { caster = rendered; });
  generator.onAfterShadowMapRenderObservable.add(() => { drawn.set(caster, normalBias); });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  render();
  const { worldTexelSize } = cascadeBias(generator as CascadedShadowGenerator, 0);
  // Three world texels exceed the authored normal bias, so the inset is the smooth caster's own.
  expect(SMOOTH_CASTER_NORMAL_BIAS_TEXELS * worldTexelSize).toBeGreaterThan(0.5);
  expect(controller.effectiveBias(light)[0].worldTexelSize).toBeCloseTo(worldTexelSize, 8);
  expect(drawn.get(terrain)).toBeCloseTo(SMOOTH_CASTER_NORMAL_BIAS_TEXELS * worldTexelSize, 8);
  expect(drawn.get(mesh)).toBe(0.5);
  graph.dispose();
});

it("insets smooth-normal casters in each cascade by as many of its texels as its own filter reads out to", async () => {
  const { scene, camera, mesh, controller, generator, map, graph, render } =
    await fixture("sun", { cascades: 3, distance: 25_000, filterQuality: "medium" });
  const sun = generator as AtlasCascadedShadowGenerator;
  camera.position.y = 200;
  camera.minZ = 10;
  camera.maxZ = 100_000;
  // Ground under the whole shadow distance, so that every cascade draws it.
  const terrain = MeshBuilder.CreateGround("terrain", { width: 60_000, height: 60_000 }, scene);
  terrain.material = mesh.material;
  markSmoothNormalShadowCaster(terrain);
  controller.sync();
  await generator.forceCompilationAsync();
  let layer = -1, normalBias = Number.NaN, caster: unknown = null;
  const drawn: number[] = [];
  const setFloat3 = Effect.prototype.setFloat3;
  vi.spyOn(Effect.prototype, "setFloat3").mockImplementation(function (this: Effect, name, x, y, z) {
    if (name === "biasAndScaleSM") normalBias = y;
    return setFloat3.call(this, name, x, y, z);
  });
  map.onBeforeRenderObservable.add((index) => { layer = index; });
  generator.onBeforeShadowMapRenderMeshObservable.add((rendered) => { caster = rendered; });
  generator.onAfterShadowMapRenderObservable.add(() => { if (caster === terrain) drawn[layer] = normalBias; });
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  drawn.length = 0;
  render();
  expect(drawn).toHaveLength(3);
  const texels = sun.cascadeDensity.map(({ texelsPerMetre }, index) => drawn[index]! * texelsPerMetre / UNITS_PER_METRE);
  texels.forEach((inset, index) => expect(inset).toBeCloseTo(shadowCascadeReach(sun, index), 4));
  // The middle cascade's filter widens to the 10.5 texels its taps cover at most: half of them and one more. The last never widens.
  expect(texels[1]).toBeCloseTo(6.25, 4);
  expect(texels[2]).toBeCloseTo(4, 4);
  graph.dispose();
});

it.each(["point", "spot"] as const)(
  "keeps %s bias authored and refreshes a cached map exactly once after bias edits",
  async (kind) => {
    const { scene, camera, light, controller, generator, map, texture, graph, render } =
      await fixture(kind);
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    const count = kind === "point" ? 6 : 1;
    expect(render()).toBe(count);
    expect(render()).toBe(0);
    updateSceneRenderingSettings(scene, {
      ...sceneRenderingSettings(scene).project,
      shadows: {
        ...sceneRenderingSettings(scene).shadows,
        autoBias: true,
        depthBias: 0.002,
        normalBias: 0.015,
      },
    });
    expect(render()).toBe(count);
    expect(generator.bias).toBe(0.002);
    expect(generator.normalBias).toBe(0.015);
    expect(controller.effectiveBias(light)).toHaveLength(count);
    expect(controller.effectiveBias(light).every((entry) => entry.mode === "local-authored"))
      .toBe(true);
    expect(render()).toBe(0);
    expect(render()).toBe(0);
    expect(controller.generator(light)).toBe(generator);
    expect(generator.getShadowMap()).toBe(map);
    expect(map.getInternalTexture()).toBe(texture);
    expect(sceneRenderingSettings(scene).shadows).toMatchObject({
      autoBias: true, depthBias: 0.002, normalBias: 0.015,
    });
    graph.dispose();
  },
);

it("waits for camera-pass materials as well as graph-pass effects without consuming the first shadow draw", async () => {
  const { scene, engine, camera, mesh, graph, faces, render } =
    await fixture("spot");
  // A material can be ready in the task's own pass while its camera variant is
  // still compiling. Keep the real Babylon readiness path for every other pass.
  const material = mesh.material!;
  const isReady = material.isReadyForSubMesh.bind(material);
  let cameraReady = false;
  let cameraProbed = false;
  mesh.position.x = 100; // Offscreen candidates must still become ready.
  vi.spyOn(material, "isReadyForSubMesh").mockImplementation((...args) => {
    if (engine.currentRenderPassId === camera.renderPassId) {
      cameraProbed = true;
      if (!cameraReady) return false;
    }
    return isReady(...args);
  });
  let prepared = false;
  const preparing = graph.prepare(camera).then((result) => {
    prepared = true;
    return result;
  });
  await vi.waitFor(() => expect(cameraProbed).toBe(true));
  expect(prepared).toBe(false);
  expect(faces()).toBe(0);
  expect(scene.activeCamera).toBe(camera);
  cameraReady = true;
  expect(await preparing).toEqual({ path: "frameGraph" });
  expect(faces()).toBe(0);
  mesh.position.x = 0;
  expect(render()).toBe(1);
  expect(render()).toBe(0);
});

it("keeps settled material readiness when an enabled light has no admitted shadow map", async () => {
  const { scene, camera, mesh, graph, render } = await fixture("spot");
  const unshadowed = new PointLight("unshadowed contribution", new Vector3(0, 1, -1), scene);
  expect(unshadowed.shadowEnabled).toBe(true);
  expect(unshadowed.getShadowGenerator()).toBeNull();
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  render();
  const dirty = vi.spyOn(mesh, "_markSubMeshesAsLightDirty");
  render(); render();
  expect(unshadowed.shadowEnabled).toBe(true);
  expect(unshadowed.getShadowGenerator()).toBeNull();
  expect(dirty).not.toHaveBeenCalled();
});

it("rechecks admission after scene callbacks so revoked maps are never rendered or rebound", async () => {
  const {
    scene,
    camera,
    light,
    controller,
    generator,
    map,
    graph,
    render,
    faces,
  } = await fixture();
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  scene.onBeforeRenderObservable.addOnce(() => {
    controller.register(light, false);
    controller.sync();
  });
  // Revocation remains safe inside the draw, but that candidate must not
  // replace the last coherent viewport image.
  expect(graph.render(camera, false)).toEqual({ path: "frameGraph", drewOutput: true, rendered: false });
  expect(faces()).toBe(0);
  expect(controller.generator(light)).toBeNull();
  expect(light.getShadowGenerator()).not.toBe(generator);
  expect(scene.textures).not.toContain(map);
  // A changed shadow set needs no preparation: the next frame binds the maps as they are now, without the revoked one.
  expect(graph.render(camera)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(faces()).toBe(0);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(render()).toBe(0);
  // With its last tile gone the atlas goes too; the light block samples its one-texel stand-in.
  expect(
    scene.textures.filter((texture) => texture.isRenderTarget),
  ).toEqual([shadowAtlasTexture(scene)]);
  expect(shadowAtlasTexture(scene).getSize().width).toBe(1);
  graph.dispose();
});

it("retains binding observers on settled frames and refreshes them for camera and admission changes", async () => {
  const { scene, camera, light, controller, graph, render } =
    await fixture("spot");
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  render();
  const renderer = scene.objectRenderers.find(
    (renderer) => renderer.name === "Forward objects",
  )!;
  const before = renderer.onBeforeRenderObservable.observers.slice();
  const after = renderer.onAfterRenderObservable.observers.slice();
  render();
  render();
  expect(renderer.onBeforeRenderObservable.observers).toEqual(before);
  expect(renderer.onAfterRenderObservable.observers).toEqual(after);
  const second = new FreeCamera("second", new Vector3(1, 2, -7), scene);
  second.setTarget(Vector3.Zero());
  expect(graph.render(second, false)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(renderer.onBeforeRenderObservable.observers).not.toEqual(before);
  const changedCamera = renderer.onBeforeRenderObservable.observers.slice();
  scene.onBeforeRenderObservable.addOnce(() => {
    controller.register(light, false);
    controller.sync();
  });
  expect(graph.render(second, false)).toEqual({ path: "frameGraph", drewOutput: true, rendered: false });
  expect(renderer.onBeforeRenderObservable.observers).not.toEqual(
    changedCamera,
  );
  expect(light.getShadowGenerator()).toBeNull();
  expect(await graph.prepare(second)).toEqual({ path: "frameGraph" });
  expect(graph.render(second, false)).toEqual({ path: "frameGraph", drewOutput: true });
  graph.dispose();
});

it("prepares replacement shadow maps without retiring the live object pass", async () => {
  const { scene, camera, light, controller, graph, render, framebuffer } = await fixture("spot");
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  render();
  const renderer = scene.objectRenderers.find((entry) => entry.name === "Forward objects")!;
  const pass = renderer.renderPassId;
  for (const enabled of [false, true, false, true]) {
    controller.register(light, enabled);
    controller.sync();
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(scene.objectRenderers).toContain(renderer);
    expect(renderer.renderPassId).toBe(pass);
    const target = controller.generator(light)?.getShadowMap()?.renderTarget;
    framebuffer.mockClear();
    render();
    expect(framebuffer.mock.calls.filter(([bound]) => target && bound === target)).toHaveLength(enabled ? 1 : 0);
  }
});

it("moves the admitted map to a compatible camera handoff within one presented frame", async () => {
  const { engine, scene, camera, mesh, light, controller, map, graph } = await fixture("spot");
  const incoming = new SpotLight("incoming", new Vector3(40, 3, -2), Vector3.Down(), Math.PI / 2, 1, scene);
  incoming.range = light.range = 100;
  controller.register(incoming, true); controller.sync();
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const previous = controller.generator(light)!;
  const bytes = controller.metrics().bytes;
  const effect = mesh.subMeshes[0]!.effect;
  const allocate = vi.spyOn(engine, "createRenderTargetTexture");
  const dirty = vi.spyOn(mesh.material!, "markDirty");
  const lightDirty = vi.spyOn(mesh, "_markSubMeshesAsLightDirty");
  vi.spyOn(performance, "now").mockReturnValue(performance.now() + 500);
  camera.position.x = 40;
  // No held frame, preparation or receiver shader change.
  expect(graph.render(camera, false)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(controller.generator(incoming)).toBe(previous);
  expect(controller.generator(light)).toBeNull();
  expect(scene.lights.filter((light) => light.getShadowGenerator())).toEqual([incoming]);
  expect(controller.metrics().bytes).toBe(bytes);
  // The moved map keeps its atlas tile: no target is made or released.
  expect(scene.textures.filter((texture) => texture.isRenderTarget)).toEqual([shadowAtlasTexture(scene), map]);
  expect(allocate).not.toHaveBeenCalled();
  expect(dirty).not.toHaveBeenCalled();
  expect(lightDirty).not.toHaveBeenCalled();
  expect(mesh.subMeshes[0]!.effect).toBe(effect);
  // The map redrew for its new light before the object pass sampled it.
  expect(previous.getDarkness()).toBe(0);
  graph.dispose();
});

it("uses normal preparation when a point-light handoff changes cube layout", async () => {
  const { scene, camera, light, controller, graph } = await fixture("point");
  const incoming = new PointLight("directed point", new Vector3(40, 3, -2), scene);
  incoming.direction = Vector3.Down();
  incoming.range = light.range = 100;
  controller.register(incoming, true); controller.sync();
  await graph.prepare(camera);
  const now = performance.now();
  vi.spyOn(performance, "now").mockReturnValue(now + 500);
  camera.position.x = 40;
  controller.sync();
  expect(controller.diagnostics([incoming])[0]!.status).toBe("active");
  expect(controller.generator(light)).toBeNull();
  // A directed point light draws one face: one atlas tile, not the six its predecessor holds.
  expect((controller.generator(incoming) as AtlasShadowGenerator).tiles).toHaveLength(1);
  expect((controller.generator(incoming) as AtlasShadowGenerator).tiles[0]!.size).toBe(256);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
});

it("prepares and presents a shadowed first frame without dirtying a Material", async () => {
  const { scene, camera, mesh, graph } = await fixture("spot");
  const dirty = vi.spyOn(mesh.material!, "markDirty");
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera, false)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(dirty).not.toHaveBeenCalled();
  expect(scene.activeCamera).toBe(camera);
  graph.dispose();
});

it("skips a later borrowed map revoked by an earlier shadow draw", async () => {
  const { engine, scene, camera, controller, map, graph } =
    await fixture("spot");
  updateSceneRenderingSettings(scene, {
    shadows: normalizeShadowSettings({
      cascades: 1,
      localMapSize: 256,
      maxLocalLights: 2,
    }),
  });
  const second = new SpotLight(
    "second",
    new Vector3(1, 3, -2),
    new Vector3(0, -1, 0.5),
    Math.PI / 2,
    1,
    scene,
  );
  controller.register(second, true);
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const secondGenerator = controller.generator(second)!;
  const secondMap = secondGenerator.getShadowMap()!;
  // Both maps are tiles of the one atlas framebuffer: count each map's own binds.
  let revoked = false;
  let secondBinds = 0;
  const bindFirst = map._bindFrameBuffer.bind(map);
  vi.spyOn(map, "_bindFrameBuffer").mockImplementation((...args) => {
    bindFirst(...args);
    if (revoked) return;
    revoked = true;
    controller.register(second, false);
    controller.sync();
  });
  const bindSecond = secondMap._bindFrameBuffer.bind(secondMap);
  vi.spyOn(secondMap, "_bindFrameBuffer").mockImplementation((...args) => {
    secondBinds++;
    bindSecond(...args);
  });
  expect(graph.render(camera, false)).toEqual({ path: "frameGraph", drewOutput: true, rendered: false });
  expect(revoked).toBe(true);
  expect(secondBinds).toBe(0);
  expect(scene.textures).not.toContain(secondMap);
  expect(second.getShadowGenerator()).not.toBe(secondGenerator);
  expect(engine._currentRenderTarget).toBeNull();
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  expect(graph.render(camera, false)).toEqual({ path: "frameGraph", drewOutput: true });
  expect(secondBinds).toBe(0);
  graph.dispose();
});

it("warms the current shadow-enabled receiver layout before drawing a reused graph", async () => {
  const { scene, engine, camera, mesh, light, map, graph, faces, render } = await fixture("sun");
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  render();
  const renderer = scene.objectRenderers.find((entry) => entry.name === "Forward objects")!;
  const material = mesh.material!;
  const ready = material.isReadyForSubMesh.bind(material);
  const observed: boolean[] = [];
  vi.spyOn(material, "isReadyForSubMesh").mockImplementation((...args) => {
    if (engine.currentRenderPassId === renderer.renderPassId) observed.push(light.shadowEnabled);
    return ready(...args);
  });
  for (const enabled of [false, true]) {
    light.shadowEnabled = enabled;
    observed.length = 0;
    const before = faces();
    expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
    expect(observed.length).toBeGreaterThan(0);
    expect(observed.every((value) => value === enabled)).toBe(true);
    expect(light.shadowEnabled).toBe(enabled);
    expect(faces()).toBe(before);
    expect(scene.objectRenderers).toContain(renderer);
    expect(light.getShadowGenerator()!.getShadowMap()).toBe(map);
    // A moved caster redraws the cached cascades only while the light casts shadows.
    mesh.position.x += 0.1;
    expect(render()).toBe(enabled ? 1 : 0);
  }
  graph.dispose();
});

it("keeps admitted maps alive when the graph build fails", async () => {
  const { scene, camera, light, controller, generator, map, graph } =
    await fixture("spot");
  vi.spyOn(
    FrameGraphObjectRendererTask.prototype,
    "record",
  ).mockImplementationOnce(() => {
    throw new Error("object build failed");
  });
  await expect(graph.prepare(camera)).rejects.toThrow("object build failed");
  expect(controller.generator(light)).toBe(generator);
  expect(scene.textures).toContain(map);
  graph.invalidate();
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  graph.dispose();
  expect(scene.textures).toContain(map);
});

it("restores the borrowed target and scene state when a shadow draw fails, leaving a sibling scene usable", async () => {
  const { engine, scene, camera, map, graph, framebuffer } =
    await fixture("spot");
  expect(await graph.prepare(camera)).toEqual({ path: "frameGraph" });
  const sibling = new Scene(engine);
  sibling.activeCamera = new FreeCamera("sibling", Vector3.Zero(), sibling);
  const bind = framebuffer.getMockImplementation()!;
  framebuffer.mockImplementation((target, ...args) => {
    bind(target, ...args);
    if (target === map.renderTarget)
      throw new Error("shadow framebuffer failed");
  });
  expect(() => graph.render(camera)).toThrow("shadow framebuffer failed");
  expect(engine._currentRenderTarget).toBeNull();
  expect(scene._intermediateRendering).toBe(false);
  expect(scene.activeCamera).toBe(camera);
  expect(scene.frameGraph).toBeNull();
  expect(map._disableEngineStages).toBe(false);
  expect(() => sibling.render()).not.toThrow();
  graph.dispose();
  expect(scene.textures).toContain(map);
});
