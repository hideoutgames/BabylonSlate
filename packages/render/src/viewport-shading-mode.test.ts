import { describe, expect, it, vi } from "vitest";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Scene } from "@babylonjs/core/scene";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
} from "@haptic/core";
import {
  createDefaultMaterialDocument,
  lowerMaterialDocument,
} from "@haptic/shader-graph";
import { HapticLightingBlock } from "./haptic-lighting-block";
import { hapticLightBuffer } from "./haptic-lights";
import { compileMaterialPlan } from "./material-compiler";
import { createTestEngine } from "./test-support/test-engine";
import { CAMERA_BOUNDS_MESH_NAME, GRID_MESH_NAME } from "./editor-grid";
import { EditorSceneSync } from "./editor-scene-sync";
import { installPreviewEnvironment } from "./preview-environment";
import { syncSceneLighting } from "./scene-lighting";
import { applySceneToBabylonScene } from "./scene-loader";
import { isSkyboxMesh } from "./skybox";
import { mockCubeTextureIO } from "./texture-test-fixtures";
import {
  isViewportShadingTarget,
  ViewportShadingOverlay,
} from "./viewport-shading-mode";

function compiledPbr(scene: Scene) {
  // NullEngine cannot upload the BRDF lookup; retain real shader compilation.
  scene.environmentBRDFTexture ??= RawTexture.CreateRGBATexture(
    new Uint8Array([255, 255, 255, 255]),
    1,
    1,
    scene,
  );
  vi.spyOn(scene.environmentBRDFTexture, "isReady").mockReturnValue(true);
  const lowered = lowerMaterialDocument(createDefaultMaterialDocument());
  if (!lowered.ok) throw new Error("Fixture material did not lower");
  const compiled = compileMaterialPlan(lowered.plan, {
    scene,
    name: "surface",
  });
  if (!compiled.ok) throw new Error("Fixture material did not compile");
  compiled.material.allowShaderHotSwapping = false;
  return compiled.material;
}

/** The light block's counts (sun, point, spot, rect) and fill presence, as the next frame draws them. */
function blockLights(scene: Scene): number[] {
  syncSceneLighting(scene);
  const buffer = hapticLightBuffer(scene) as unknown as { _bufferData: Float32Array; _uniformLocations: Record<string, number> };
  const read = (name: string, length: number) => [...buffer._bufferData.subarray(buffer._uniformLocations[name]!, buffer._uniformLocations[name]! + length)];
  return [...read("hapticCounts", 4), read("hapticFillDirection", 4)[3]!];
}

async function shaderDefines(scene: Scene, mesh: Mesh): Promise<string> {
  scene.incrementRenderId();
  const material = mesh.material ?? scene.defaultMaterial;
  await vi.waitFor(() =>
    expect(material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true),
  );
  return mesh.subMeshes[0]!.effect!.defines;
}

describe("isViewportShadingTarget", () => {
  it("keeps actor meshes and skips editor chrome", () => {
    const { engine, scene } = createTestEngine();
    const actor = MeshBuilder.CreateBox("box", { size: 1 }, scene);
    const billboard = MeshBuilder.CreatePlane("icon", { size: 1 }, scene);
    billboard.metadata = { editorBillboard: "camera" };
    const volume = MeshBuilder.CreateBox("volume", { size: 1 }, scene);
    volume.metadata = { editorVolume: true };
    const collider = MeshBuilder.CreateBox("collider", { size: 1 }, scene);
    collider.metadata = { editorColliderVisual: true };
    const origin = MeshBuilder.CreateBox("origin", { size: 1 }, scene);
    origin.metadata = { editorActorOrigin: true };
    const placeholder = new Mesh("model-root", scene);
    placeholder.metadata = { editorModelPlaceholder: true };
    const grid = MeshBuilder.CreateGround(
      GRID_MESH_NAME,
      { width: 1, height: 1 },
      scene,
    );
    const bounds = MeshBuilder.CreateGround(
      CAMERA_BOUNDS_MESH_NAME,
      { width: 1, height: 1 },
      scene,
    );
    const frustum = MeshBuilder.CreateBox(
      "debugFrustum:cam:0",
      { size: 1 },
      scene,
    );

    expect(isViewportShadingTarget(actor)).toBe(true);
    expect(isViewportShadingTarget(billboard)).toBe(false);
    expect(isViewportShadingTarget(volume)).toBe(false);
    expect(isViewportShadingTarget(collider)).toBe(false);
    expect(isViewportShadingTarget(origin)).toBe(false);
    expect(isViewportShadingTarget(placeholder)).toBe(false);
    expect(isViewportShadingTarget(grid)).toBe(false);
    expect(isViewportShadingTarget(bounds)).toBe(false);
    expect(isViewportShadingTarget(frustum)).toBe(false);
    engine.dispose();
  });
});

describe("ViewportShadingOverlay", () => {
  it.each([
    { sky: "cubemap", host: "scene" }, { sky: "atmosphere", host: "scene" }, { sky: "atmosphere", host: "preview" },
  ] as const)(
    "preserves the $sky sky's shader in a $host across viewport modes",
    async ({ sky: kind, host }) => {
      const { engine, scene } = createTestEngine();
      try {
        mockCubeTextureIO(engine);
        const overlay = new ViewportShadingOverlay(scene);
        // Preview environments may arrive after the viewport enters Unlit.
        if (host === "preview") overlay.setMode("unlit");
        const content = createDefaultScene();
        for (const component of content.actors.flatMap((actor) => actor.components))
          if (component.classId === "SkyboxComponent") component.properties.sky = kind;
        if (host === "scene") applySceneToBabylonScene(scene, content);
        else installPreviewEnvironment(scene);
        const sky = scene.meshes.find(isSkyboxMesh) as Mesh;
        const material = sky.material!;
        const surface = MeshBuilder.CreateBox("subject", {}, scene);
        surface.material = compiledPbr(scene);
        material.freeze();

        for (const mode of ["unlit", "wireframe", "pbr"] as const) {
          overlay.setMode(mode);
          overlay.apply();
          const defines = await shaderDefines(scene, sky);
          expect(defines).not.toContain("#define UNLIT");
          if (kind === "cubemap") {
            expect(defines).toContain("#define REFLECTIONMAP_SKYBOX");
            expect((material as PBRMaterial).disableLighting).toBe(true);
          }
          expect(sky.material).toBe(material);
          expect(material.wireframe).toBe(false);
          expect(material.isFrozen).toBe(true);
          // A graph surface draws Unlit and Wireframe through its light block, with the Scene's lights off.
          const surfaceDefines = await shaderDefines(scene, surface);
          if (mode !== "pbr") expect(surfaceDefines).toContain("#define HAPTIC_UNLIT");
          else expect(surfaceDefines).not.toContain("#define HAPTIC_UNLIT");
          expect(scene.lightsEnabled).toBe(mode === "pbr");
          expect(surface.material.wireframe).toBe(mode === "wireframe");
        }
      } finally {
        engine.dispose();
      }
    },
  );

  it.each(["pbr", "unlit"] as const)(
    "finishes an asynchronous %s shader switch on a frozen surface",
    async (nextMode) => {
      const { engine, scene } = createTestEngine();
      try {
        new HemisphericLight("key", Vector3.Up(), scene);
        const mesh = MeshBuilder.CreateBox("actor", {}, scene);
        const material = compiledPbr(scene);
        material.allowShaderHotSwapping = true;
        mesh.material = material;
        const overlay = new ViewportShadingOverlay(scene);
        overlay.setMode(nextMode === "pbr" ? "unlit" : "pbr");
        material.freeze();
        await shaderDefines(scene, mesh);

        // NullEngine has no parallel GPU compiler. Delay only effect readiness
        // while retaining the real material, shader generation and draw cache.
        let ready = false;
        const delayed = new WeakSet<Effect>();
        const createEffect = engine.createEffect.bind(engine);
        vi.spyOn(engine, "createEffect").mockImplementation((...args) => {
          const effect = createEffect(...args);
          if (!delayed.has(effect)) {
            delayed.add(effect);
            const isReady = effect.isReady.bind(effect);
            vi.spyOn(effect, "isReady").mockImplementation(() => ready && isReady());
          }
          return effect;
        });
        scene.blockMaterialDirtyMechanism = true;
        overlay.setMode(nextMode);
        scene.incrementRenderId();
        material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!);
        ready = true;

        const defines = await shaderDefines(scene, mesh);
        expect(defines.includes("#define HAPTIC_UNLIT")).toBe(nextMode === "unlit");
        expect(material.isFrozen).toBe(true);
        expect(material.allowShaderHotSwapping).toBe(true);
        expect(scene.blockMaterialDirtyMechanism).toBe(true);
      } finally {
        engine.dispose();
      }
    },
  );

  it("restores lighting for a frozen surface first compiled in Unlit", async () => {
    const { engine, scene } = createTestEngine();
    try {
      new HemisphericLight("key", Vector3.Up(), scene);
      const overlay = new ViewportShadingOverlay(scene);
      overlay.setMode("unlit");
      const mesh = MeshBuilder.CreateBox("actor", {}, scene);
      const material = compiledPbr(scene);
      mesh.material = material;
      material.freeze();
      scene.blockMaterialDirtyMechanism = true;
      overlay.apply();
      expect(await shaderDefines(scene, mesh)).toContain("#define HAPTIC_UNLIT");
      expect(blockLights(scene)).toEqual([0, 0, 0, 0, 0]);
      overlay.setMode("pbr");
      expect(await shaderDefines(scene, mesh)).not.toContain("#define HAPTIC_UNLIT");
      // The block lights it again: the fill is back in its records.
      expect(blockLights(scene)).toEqual([0, 0, 0, 0, 1]);
      expect(material.isFrozen).toBe(true);
    } finally {
      engine.dispose();
    }
  });

  it.each(["compiled", "native"] as const)(
    "refreshes the frozen %s PBR shader through Unlit and Wireframe and restores shading",
    async (kind) => {
      const { engine, scene } = createTestEngine();
      try {
        // No light-policy transition can mask a missing overlay invalidation.
        scene.lightsEnabled = false;
        const mesh = MeshBuilder.CreateBox("actor", {}, scene);
        const material =
          kind === "compiled"
            ? compiledPbr(scene)
            : new PBRMaterial("native", scene);
        material.allowShaderHotSwapping = false;
        mesh.material = material;
        material.freeze();
        // A graph's light block draws Unlit by its own define; Babylon's PBR material by its own.
        const unlit = kind === "compiled" ? "#define HAPTIC_UNLIT" : "#define UNLIT";
        expect(await shaderDefines(scene, mesh)).not.toContain(unlit);
        const overlay = new ViewportShadingOverlay(scene);
        scene.blockMaterialDirtyMechanism = true;
        overlay.setMode("unlit");
        expect(await shaderDefines(scene, mesh)).toContain(unlit);
        expect(material.isFrozen).toBe(true);
        expect(scene.blockMaterialDirtyMechanism).toBe(true);
        overlay.apply();
        expect(await shaderDefines(scene, mesh)).toContain(unlit);
        overlay.setMode("wireframe");
        expect(await shaderDefines(scene, mesh)).toContain(unlit);
        expect(material.wireframe).toBe(true);
        overlay.setMode("pbr");
        expect(await shaderDefines(scene, mesh)).not.toContain(unlit);
        expect(material.wireframe).toBe(false);
        expect(material.isFrozen).toBe(true);
        expect(mesh.material).toBe(material);
        expect(scene.lightsEnabled).toBe(false);
      } finally {
        engine.dispose();
      }
    },
  );

  it("applies Unlit to newly assigned surface graphs and preserves authored unlit blocks", async () => {
    const { engine, scene } = createTestEngine();
    try {
      const overlay = new ViewportShadingOverlay(scene);
      overlay.setMode("unlit");
      const mesh = MeshBuilder.CreateBox("late-model", {}, scene);
      const authored = compiledPbr(scene);
      const block = authored.attachedBlocks.find(
        (candidate): candidate is HapticLightingBlock =>
          candidate instanceof HapticLightingBlock,
      )!;
      block.unlit = true;
      mesh.material = authored;
      overlay.apply();
      expect(await shaderDefines(scene, mesh)).toContain("#define HAPTIC_UNLIT");
      overlay.setMode("pbr");
      expect(await shaderDefines(scene, mesh)).toContain("#define HAPTIC_UNLIT");
      overlay.setMode("unlit");
      const replacement = compiledPbr(scene);
      mesh.material = replacement;
      overlay.apply();
      expect(await shaderDefines(scene, mesh)).toContain("#define HAPTIC_UNLIT");
      overlay.setMode("pbr");
      expect(await shaderDefines(scene, mesh)).not.toContain("#define HAPTIC_UNLIT");
      expect(mesh.material).toBe(replacement);
      expect(block.unlit).toBe(true);
    } finally {
      engine.dispose();
    }
  });

  it("sets wireframe on actor materials and leaves helper chrome alone", () => {
    const { engine, scene } = createTestEngine();
    const mesh = MeshBuilder.CreateBox("actor", { size: 1 }, scene);
    mesh.material = new StandardMaterial("actor-mat", scene);
    const helper = MeshBuilder.CreateBox("helper", { size: 1 }, scene);
    helper.material = new StandardMaterial("helper-mat", scene);
    helper.metadata = { editorBillboard: "default" };
    const overlay = new ViewportShadingOverlay(scene);
    overlay.setMode("wireframe");
    expect(mesh.material.wireframe).toBe(true);
    // Unlit, so the wires show the Material's color where the scene has no light.
    expect((mesh.material as StandardMaterial).disableLighting).toBe(true);
    expect(helper.material.wireframe).toBe(false);
    expect((helper.material as StandardMaterial).disableLighting).toBe(false);
    overlay.setMode("pbr");
    expect((mesh.material as StandardMaterial).disableLighting).toBe(false);
    engine.dispose();
  });

  it("sets unlit flags and lightsEnabled, then restores authored lighting on PBR", () => {
    const { engine, scene } = createTestEngine();
    scene.lightsEnabled = true;
    const standard = new StandardMaterial("std", scene);
    const pbr = new PBRMaterial("pbr", scene);
    pbr.unlit = false;
    const alreadyUnlit = new PBRMaterial("sky", scene);
    alreadyUnlit.unlit = true;
    const stdMesh = MeshBuilder.CreateBox("std-mesh", { size: 1 }, scene);
    stdMesh.material = standard;
    const pbrMesh = MeshBuilder.CreateBox("pbr-mesh", { size: 1 }, scene);
    pbrMesh.material = pbr;
    const sky = MeshBuilder.CreateBox("sky", { size: 1 }, scene);
    sky.material = alreadyUnlit;
    const overlay = new ViewportShadingOverlay(scene);
    overlay.setMode("unlit");
    expect(scene.lightsEnabled).toBe(false);
    expect(standard.disableLighting).toBe(true);
    expect(pbr.unlit).toBe(true);
    expect(alreadyUnlit.unlit).toBe(true);
    overlay.setMode("pbr");
    expect(scene.lightsEnabled).toBe(true);
    expect(standard.disableLighting).toBe(false);
    expect(pbr.unlit).toBe(false);
    expect(alreadyUnlit.unlit).toBe(true);
    engine.dispose();
  });

  it("keeps Unlit albedo flags without an engine hemispheric fill", () => {
    const { engine, scene } = createTestEngine();
    scene.lightsEnabled = true;
    expect(scene.getLightByName("light")).toBeNull();
    const pbr = new PBRMaterial("pbr", scene);
    pbr.unlit = false;
    const alreadyUnlit = new PBRMaterial("sky", scene);
    alreadyUnlit.unlit = true;
    const pbrMesh = MeshBuilder.CreateBox("pbr-mesh", { size: 1 }, scene);
    pbrMesh.material = pbr;
    const sky = MeshBuilder.CreateBox("sky", { size: 1 }, scene);
    sky.material = alreadyUnlit;
    const overlay = new ViewportShadingOverlay(scene);
    overlay.setMode("unlit");
    expect(scene.lightsEnabled).toBe(false);
    expect(pbr.unlit).toBe(true);
    expect(alreadyUnlit.unlit).toBe(true);
    overlay.setMode("pbr");
    expect(scene.lightsEnabled).toBe(true);
    expect(pbr.unlit).toBe(false);
    expect(alreadyUnlit.unlit).toBe(true);
    engine.dispose();
  });

  it("restores an authored points-cloud fill when returning to PBR", () => {
    const { engine, scene } = createTestEngine();
    const mesh = MeshBuilder.CreateBox("actor", { size: 1 }, scene);
    mesh.material = new StandardMaterial("actor-mat", scene);
    mesh.material.pointsCloud = true;
    const overlay = new ViewportShadingOverlay(scene);
    overlay.setMode("wireframe");
    expect(mesh.material.wireframe).toBe(true);
    expect(mesh.material.pointsCloud).toBe(false);
    overlay.setMode("pbr");
    expect(mesh.material.wireframe).toBe(false);
    expect(mesh.material.pointsCloud).toBe(true);
    engine.dispose();
  });

  it("re-applies the current mode after EditorSceneSync creates a mesh", () => {
    const { engine, scene } = createTestEngine();
    const overlay = new ViewportShadingOverlay(scene);
    overlay.setMode("wireframe");
    const sync = new EditorSceneSync(scene, undefined, {
      onAfterApply: () => overlay.apply(),
    });
    sync.apply({
      ...createDefaultScene(),
      actors: [
        createActor("box", "Box", {
          components: [createMeshComponent("mesh", "box")],
        }),
      ],
    });
    const visual = sync.visualMeshesForActor("box")[0];
    const material = visual?.material ?? scene.defaultMaterial;
    expect(material.wireframe).toBe(true);
    engine.dispose();
  });
});
