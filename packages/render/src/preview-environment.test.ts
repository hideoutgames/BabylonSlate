import { mockCubeTextureIO } from "./texture-test-fixtures";
import { enableHeadlessCubeTargets } from "./shadow-test-fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestEngine } from "./test-support/test-engine";
import { createMaterialPreviewScene } from "./material-preview";
import { createModelPreviewScene } from "./model-preview";
import {
  PREVIEW_SKYBOX_MESH_NAME,
  installPreviewEnvironment,
} from "./preview-environment";
import { atmosphereSkyOf } from "./atmosphere-sky";
import { isSkyboxMesh, skyboxLightingCube } from "./skybox";
import { RENDERING_GROUP } from "./sorting";

describe("installPreviewEnvironment", () => {
  const handles: Array<{ engine: { dispose: () => void } }> = [];

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()?.engine.dispose();
    }
  });

  it("installs the engine default skybox on a material preview scene", () => {
    const handle = createTestEngine();
    mockCubeTextureIO(handle.engine);
    handles.push(handle);
    const host = createMaterialPreviewScene(handle.engine);
    expect(host.scene.getMeshByName(PREVIEW_SKYBOX_MESH_NAME)).toBeNull();

    installPreviewEnvironment(host.scene);

    const skybox = host.scene.getMeshByName(PREVIEW_SKYBOX_MESH_NAME);
    expect(skybox).toBeTruthy();
    expect(isSkyboxMesh(skybox!)).toBe(true);
    expect(skybox!.isPickable).toBe(false);
    expect(skybox!.renderingGroupId).toBe(RENDERING_GROUP.background);
    expect(atmosphereSkyOf(skybox!)).not.toBeNull();
    host.dispose();
  });

  it("lights the preview from its sky, so metals reflect it", async () => {
    const handle = createTestEngine();
    mockCubeTextureIO(handle.engine);
    handles.push(handle);
    const host = createMaterialPreviewScene(handle.engine);

    handle.engine.getCaps().textureHalfFloatRender = true;
    enableHeadlessCubeTargets(handle.engine);
    vi.spyOn(handle.engine, "updateTextureWrappingMode").mockImplementation(() => {});
    const mips = vi.spyOn(handle.engine, "generateMipMapsForCubemap").mockImplementation(() => {});

    const skybox = installPreviewEnvironment(host.scene);

    await vi.waitFor(() => {
      host.scene.render();
      const lit = skyboxLightingCube(skybox).cube?.getInternalTexture();
      expect(lit).toBeTruthy();
      expect(host.scene.environmentTexture?.getInternalTexture()).toBe(lit);
      // Rough surfaces read the sky's smaller mips, which nothing makes unasked for a cube drawn face by face.
      expect(mips).toHaveBeenCalledWith(lit);
    });
    host.dispose();
  });

  it("uploads the sky's pictures once for every preview scene on the same engine", () => {
    const handle = createTestEngine();
    mockCubeTextureIO(handle.engine);
    handles.push(handle);
    const first = createMaterialPreviewScene(handle.engine);
    const second = createModelPreviewScene(handle.engine);
    const uploads = vi.spyOn(handle.engine, "createCubeTexture");

    installPreviewEnvironment(first.scene);
    const secondSkybox = installPreviewEnvironment(second.scene);
    expect(uploads).toHaveBeenCalledTimes(1);

    first.dispose();
    // The shared pictures outlive one preview's disposal.
    expect(atmosphereSkyOf(secondSkybox)!.look).toBe(true);
    second.dispose();
  });

  it("leaves thumbnail-style transparent hosts without a skybox by default", () => {
    const handle = createTestEngine();
    mockCubeTextureIO(handle.engine);
    handles.push(handle);
    // model-thumbnail builds this host; it never installs the environment.
    const host = createModelPreviewScene(handle.engine, { transparent: true });
    expect(host.scene.meshes.some((mesh) => isSkyboxMesh(mesh))).toBe(false);
    host.dispose();
  });
});
