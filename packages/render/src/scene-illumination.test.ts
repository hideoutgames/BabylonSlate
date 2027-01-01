import { setSceneRenderSettings } from "./scene-render-mode";
import { normalizeShadowSettings } from "@haptic/core";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { RectAreaLight } from "@babylonjs/core/Lights/rectAreaLight";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createActor,
  createDefaultScene,
  type SerializedScene,
  type SerializedTransform,
} from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { AREA_LIGHT_LOOKUP_BYTES } from "./area-light-resources";
import { managedRenderReservations } from "./managed-render-resources";
import { AtlasCascadedShadowGenerator, AtlasShadowGenerator } from "./shadow-atlas";
import { Occluder2DGroup } from "./light-2d-group";
import { syncSceneLighting } from "./scene-lighting";
import { setupDefaultViewport } from "./viewport";
import {
  AUTHORED_CAMERA_PREFIX,
  AUTHORED_LIGHT_PREFIX,
  DEFAULT_HEMISPHERIC_FILL_INTENSITY,
  HEMISPHERIC_FILL_LIGHT_CLASS_ID,
  applyAuthoredCameraLens,
  applyAuthoredCameraProperties,
  applySceneEnvironment,
  cameraRenderAspect,
  refreshAuthoredCameraLenses,
  setSceneCameraLensExtent,
  syncAuthoredCamerasFromMeshes,
  syncAuthoredIllumination,
} from "./scene-illumination";

const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
  [];

function createHandle() {
  const handle = createTestEngine();
  handles.push(handle);
  return handle;
}

/**
 * What the shipped Engine gives the shadow atlas: textures large enough for a sun's cascades beside local
 * maps, and cascades with hardware depth comparison (the sun's atlas map is cascaded).
 */
function shippedShadowEngine(scene: Scene): void {
  const engine = scene.getEngine();
  engine.getCaps().maxTextureSize = 4096;
  engine._features.supportCSM = true;
  engine._features.supportShadowSamplers = true;
}

function sceneWith(
  actors: SerializedScene["actors"],
  settings: Partial<SerializedScene["settings"]> = {},
  viewportMode: SerializedScene["viewportMode"] = "3d",
): SerializedScene {
  const base = createDefaultScene();
  return {
    ...base,
    viewportMode,
    settings: { ...base.settings, ...settings },
    actors,
  };
}

function lightActor(
  id: string,
  properties: Record<string, unknown>,
  rotation: [number, number, number, number] = [0, 0, 0, 1],
) {
  return createActor(id, id, {
    transform: {
      position: [1, 2, 3],
      rotation,
      scale: [1, 1, 1],
    },
    components: [
      {
        id: `${id}-light`,
        classId: "LightComponent",
        properties,
      },
    ],
  });
}

function fillActor(
  id: string,
  properties: Record<string, unknown>,
  rotation: [number, number, number, number] = [0, 0, 0, 1],
) {
  return createActor(id, id, {
    transform: {
      position: [1, 2, 3],
      rotation,
      scale: [1, 1, 1],
    },
    components: [
      {
        id: `${id}-fill`,
        classId: HEMISPHERIC_FILL_LIGHT_CLASS_ID,
        properties,
      },
    ],
  });
}

function cameraActor(
  id: string,
  properties: Record<string, unknown>,
  rotation: [number, number, number, number] = [0, 0, 0, 1],
) {
  return createActor(id, id, {
    transform: {
      position: [0, 2, -6],
      rotation,
      scale: [1, 1, 1],
    },
    components: [
      {
        id: `${id}-camera`,
        classId: "CameraComponent",
        properties,
      },
    ],
  });
}

afterEach(() => {
  while (handles.length > 0) {
    const handle = handles.pop();
    handle?.scene.dispose();
    handle?.engine.dispose();
  }
});

it("keeps multiple rectangular emitters on a mesh actor through edits, attachments and deletion", () => {
  const { scene } = createHandle();
  const parent = createActor("parent", "Parent", { transform: { position: [3, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 3, 1] } });
  const actor = createActor("panel", "Panel", {
    parentId: "parent",
    transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [
      { id: "mesh", classId: "MeshComponent", properties: { meshKind: "box" } },
      { id: "area1", classId: "AreaRectLightComponent", properties: { width: 2 } },
      { id: "area2", classId: "AreaRectLightComponent", properties: { intensity: 3 } },
    ],
  });
  syncAuthoredIllumination(scene, sceneWith([parent, actor]));
  const light = scene.getLightByName("authoredAreaLight:panel:area1") as RectAreaLight;
  expect(light).toBeInstanceOf(RectAreaLight);
  expect(light.parent!.getWorldMatrix().getTranslation().x).toBe(5);
  expect(scene.lights.filter((entry) => entry instanceof RectAreaLight)).toHaveLength(2);
  actor.components[1]!.properties.width = 4;
  syncAuthoredIllumination(scene, sceneWith([parent, actor]));
  expect(scene.getLightByName(light.name)).toBe(light);
  expect(light.width).toBe(4);
  actor.components.splice(1, 1);
  syncAuthoredIllumination(scene, sceneWith([parent, actor]));
  expect(scene.getLightByName(light.name)).toBeNull();
  syncAuthoredIllumination(scene, sceneWith([]));
  expect(scene.lights.filter((entry) => entry instanceof RectAreaLight)).toHaveLength(0);
  expect(scene.transformNodes.filter((node) => node.name.startsWith("authoredAreaLight:"))).toHaveLength(0);
  // Only the light block's lookup tables remain, bound for a rect light arriving later.
  expect(scene._ltcTextures).toBeDefined();
  expect(managedRenderReservations(scene.getEngine()).categoryBytes.areaLight).toBe(AREA_LIGHT_LOOKUP_BYTES);
});



describe("syncAuthoredIllumination", () => {
  it("updates an existing light in place instead of disposing the set", () => {
    const { scene } = createHandle();
    const first = sceneWith([
      lightActor("lamp", {
        lightKind: "point",
        intensity: 1,
        color: [1, 1, 1],
      }),
    ]);
    syncAuthoredIllumination(scene, first, { stealActiveCamera: false });
    const before = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}lamp`);
    expect(before).toBeInstanceOf(PointLight);
    syncAuthoredIllumination(
      scene,
      sceneWith([
        lightActor("lamp", {
          lightKind: "point",
          intensity: 4,
          color: [1, 0, 0],
        }),
      ]),
      { stealActiveCamera: false },
    );
    const after = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}lamp`);
    expect(after).toBe(before);
    expect(after!.intensity).toBeCloseTo(4);
    expect(after!.diffuse.r).toBeCloseTo(1);
    expect(after!.diffuse.g).toBeCloseTo(0);
  });

  it("disposes only the authored light whose actor left the document", () => {
    const { scene } = createHandle();
    syncAuthoredIllumination(
      scene,
      sceneWith([
        lightActor("keep", { lightKind: "point", intensity: 1 }),
        lightActor("drop", { lightKind: "point", intensity: 1 }),
      ]),
      { stealActiveCamera: false },
    );
    const keep = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}keep`);
    syncAuthoredIllumination(
      scene,
      sceneWith([lightActor("keep", { lightKind: "point", intensity: 2 })]),
      { stealActiveCamera: false },
    );
    expect(scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}keep`)).toBe(keep);
    expect(scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}drop`)).toBeNull();
  });

  it("hands the sun to the next enabled authored directional light after a full sync", () => {
    const { scene } = createHandle();
    const sync = (first: boolean, second: boolean) =>
      syncAuthoredIllumination(
        scene,
        sceneWith([
          lightActor("a", { lightKind: "directional", enabled: first }),
          lightActor("b", { lightKind: "directional", enabled: second }),
          lightActor("lamp", { lightKind: "point" }),
        ]),
        { stealActiveCamera: false },
      );
    const sun = (id: string) =>
      scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}${id}`)!;
    sync(true, true);
    expect([sun("a").isEnabled(), sun("b").isEnabled()]).toEqual([true, false]);
    sync(false, true);
    expect([sun("a").isEnabled(), sun("b").isEnabled()]).toEqual([false, true]);
    sync(true, true);
    expect([sun("a").isEnabled(), sun("b").isEnabled()]).toEqual([true, false]);
    sync(false, false);
    expect([sun("a").isEnabled(), sun("b").isEnabled()]).toEqual([false, false]);
    expect(sun("lamp").isEnabled()).toBe(true);
  });

  it.each([
    { name: "directional light", actorOf: (id: string) => lightActor(id, { lightKind: "directional" }) },
    { name: "fill light", actorOf: (id: string) => fillActor(id, {}) },
  ])("keeps the first $name of the document lit when its deletion is undone or another is inserted above it", ({ actorOf }) => {
    const { scene } = createHandle();
    const lit = (...ids: string[]) => {
      syncAuthoredIllumination(scene, sceneWith(ids.map(actorOf)), { stealActiveCamera: false });
      syncSceneLighting(scene);
      return ids.filter((id) => scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}${id}`)!.isEnabled());
    };
    expect(lit("day", "night")).toEqual(["day"]);
    expect(lit("night")).toEqual(["night"]);
    expect(lit("day", "night")).toEqual(["day"]);
    expect(lit("dawn", "day", "night")).toEqual(["dawn"]);
  });

  it("aims directional and spot lights along quaternion times Babylon forward", () => {
    const { scene } = createHandle();
    const half = Math.PI / 4;
    const rotX90: [number, number, number, number] = [
      Math.sin(half),
      0,
      0,
      Math.cos(half),
    ];
    const expected = Vector3.Forward().applyRotationQuaternion(
      new Quaternion(...rotX90),
    );
    syncAuthoredIllumination(
      scene,
      sceneWith([
        lightActor("sun", { lightKind: "directional", intensity: 1 }, rotX90),
        lightActor(
          "spot",
          { lightKind: "spot", intensity: 1, outerAngle: 40, innerAngle: 20 },
          rotX90,
        ),
      ]),
      { stealActiveCamera: false },
    );
    const sun = scene.getLightByName(
      `${AUTHORED_LIGHT_PREFIX}sun`,
    ) as DirectionalLight;
    const spot = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}spot`) as SpotLight;
    expect(sun.direction.x).toBeCloseTo(expected.x, 5);
    expect(sun.direction.y).toBeCloseTo(expected.y, 5);
    expect(sun.direction.z).toBeCloseTo(expected.z, 5);
    expect(spot.direction.x).toBeCloseTo(expected.x, 5);
    expect(spot.innerAngle).toBeCloseTo((20 * Math.PI) / 180, 5);
    expect(spot.angle).toBeCloseTo((40 * Math.PI) / 180, 5);
  });

  it("creates a detached UniversalCamera using explicit projectionMode", () => {
    const { scene } = createHandle();
    syncAuthoredIllumination(
      scene,
      sceneWith([
        cameraActor("rig", {
          projectionMode: "orthographic",
          orthographicSize: 0,
          fieldOfView: 50,
          nearClip: 0.2,
          farClip: 500,
        }),
      ]),
      { stealActiveCamera: false },
    );
    const camera = scene.getCameraByName(
      `${AUTHORED_CAMERA_PREFIX}rig`,
    ) as UniversalCamera;
    expect(camera).toBeInstanceOf(UniversalCamera);
    expect(camera.getClassName()).toBe("UniversalCamera");
    expect(camera.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
    expect(camera.minZ).toBeCloseTo(0.2);
    expect(camera.maxZ).toBeCloseTo(500);
    expect(camera.inputs.attachedToElement).toBeFalsy();
  });

  it("updates authored cameras from live actor meshes before a document apply", () => {
    const { scene } = createHandle();
    const actor = cameraActor("rig", { projectionMode: "perspective" });
    const data = sceneWith([actor]);
    syncAuthoredIllumination(scene, data, { stealActiveCamera: false });
    const mesh = MeshBuilder.CreateBox("origin", { size: 0.1 }, scene);
    mesh.position.set(5, 1, -4);
    mesh.rotationQuaternion = Quaternion.Identity();
    mesh.computeWorldMatrix(true);
    syncAuthoredCamerasFromMeshes(scene, data, (id) =>
      id === "rig" ? mesh : null,
    );
    const camera = scene.getCameraByName(
      `${AUTHORED_CAMERA_PREFIX}rig`,
    ) as UniversalCamera;
    expect(camera.position.x).toBeCloseTo(5);
    expect(camera.position.y).toBeCloseTo(1);
    expect(camera.position.z).toBeCloseTo(-4);
    // Attached actor meshes carry parent-local TRS; the camera follows the world pose.
    const parent = MeshBuilder.CreateBox("parent", { size: 0.1 }, scene);
    parent.position.x = 2;
    mesh.parent = parent;
    syncAuthoredCamerasFromMeshes(scene, data, (id) =>
      id === "rig" ? mesh : null,
    );
    expect(camera.position.x).toBeCloseTo(7);
    expect(camera.position.z).toBeCloseTo(-4);
  });

  it("uses the live render aspect for orthographic extents, not 16:9", () => {
    const { scene, engine } = createHandle();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(800);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(600);
    const camera = new UniversalCamera("lens", Vector3.Zero(), scene);
    applyAuthoredCameraProperties(camera, {
      projectionMode: "orthographic",
      orthographicSize: 5,
    });
    expect(camera.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
    expect(camera.orthoTop).toBeCloseTo(5);
    expect(camera.orthoLeft).toBeCloseTo(-5 * (4 / 3));
    expect(camera.orthoRight).toBeCloseTo(5 * (4 / 3));
  });

  it("keeps an authored perspective lens on an Engine with no render size, as while its context is lost", () => {
    const { scene, engine } = createHandle();
    // A zero height makes Babylon's projection cache never synchronized: every read recomputes and notifies again.
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(0);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(0);
    const camera = new UniversalCamera("lost", Vector3.Zero(), scene);
    applyAuthoredCameraLens(camera, { projectionMode: "perspective", fieldOfView: 60 }, 16 / 9);
    expect(() => camera.getProjectionMatrix()).not.toThrow();
    // The authored aspect still applies: the horizontal scale is the vertical one over 16 / 9.
    const m = camera.getProjectionMatrix().m;
    expect(m[0]).toBeCloseTo(m[5]! / (16 / 9));
  });

  it("switches a live camera from perspective to a non-degenerate ortho box", () => {
    const { scene } = createHandle();
    const camera = new UniversalCamera("switch", Vector3.Zero(), scene);
    applyAuthoredCameraLens(
      camera,
      { projectionMode: "perspective", fieldOfView: 60 },
      16 / 9,
    );
    scene.activeCamera = camera;
    applyAuthoredCameraLens(
      camera,
      { projectionMode: "orthographic", orthographicSize: 5 },
      4 / 3,
    );
    expect(camera.mode).toBe(Camera.ORTHOGRAPHIC_CAMERA);
    expect(camera.orthoTop).toBeGreaterThan(0);
    expect(camera.orthoLeft).toBeCloseTo(-5 * (4 / 3));
    expect(camera.orthoRight).toBeCloseTo(5 * (4 / 3));
    const matrix = camera.getProjectionMatrix(true).m;
    expect(matrix.every((value) => Number.isFinite(value))).toBe(true);
    expect(scene.activeCamera).toBe(camera);
  });

  it("widens a Scene's authored lenses by its lens extent without compounding, and returns to them", () => {
    const { scene, engine } = createHandle();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(342);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(192);
    const ortho = new UniversalCamera(`${AUTHORED_CAMERA_PREFIX}ortho`, Vector3.Zero(), scene);
    applyAuthoredCameraProperties(ortho, { projectionMode: "orthographic", orthographicSize: 5 });
    const perspective = new UniversalCamera(`${AUTHORED_CAMERA_PREFIX}perspective`, Vector3.Zero(), scene);
    applyAuthoredCameraProperties(perspective, { projectionMode: "perspective", fieldOfView: 60 });
    const extent = 192 / 180;
    setSceneCameraLensExtent(scene, extent);
    // The design height keeps its scale; the extra rows show more of the scene.
    expect(ortho.orthoTop).toBeCloseTo(5 * extent);
    expect(ortho.orthoRight).toBeCloseTo(5 * extent * (342 / 192));
    expect(Math.tan(perspective.fov / 2)).toBeCloseTo(Math.tan(Math.PI / 6) * extent);
    refreshAuthoredCameraLenses(scene);
    refreshAuthoredCameraLenses(scene);
    expect(ortho.orthoTop).toBeCloseTo(5 * extent);
    // A lens set elsewhere since is the one a refresh keeps.
    perspective.fov = Math.PI / 4;
    setSceneCameraLensExtent(scene, 1);
    expect(ortho.orthoTop).toBeCloseTo(5);
    expect(perspective.fov).toBeCloseTo(Math.PI / 4);
  });

  it("refreshes Play-style authoredCamera cameras that are not in the illumination map", () => {
    const { scene, engine } = createHandle();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(1920);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(1080);
    const camera = new UniversalCamera(
      `${AUTHORED_CAMERA_PREFIX}7`,
      Vector3.Zero(),
      scene,
    );
    applyAuthoredCameraLens(
      camera,
      { projectionMode: "orthographic", orthographicSize: 5 },
      16 / 9,
    );
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(800);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(600);
    refreshAuthoredCameraLenses(scene);
    expect(camera.orthoLeft).toBeCloseTo(-5 * (4 / 3));
    expect(camera.orthoRight).toBeCloseTo(5 * (4 / 3));
  });

  it("refreshes authored ortho extents when the render aspect changes", () => {
    const { scene, engine } = createHandle();
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(1920);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(1080);
    syncAuthoredIllumination(
      scene,
      sceneWith([
        cameraActor("rig", {
          projectionMode: "orthographic",
          orthographicSize: 5,
        }),
      ]),
      { stealActiveCamera: false },
    );
    const camera = scene.getCameraByName(
      `${AUTHORED_CAMERA_PREFIX}rig`,
    ) as UniversalCamera;
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(800);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(600);
    refreshAuthoredCameraLenses(scene);
    expect(camera.orthoLeft).toBeCloseTo(-5 * (4 / 3));
    expect(camera.orthoRight).toBeCloseTo(5 * (4 / 3));
  });

  it("falls back to 16:9 when the canvas has no size so ortho extents stay finite", () => {
    expect(cameraRenderAspect(0, 0)).toBeCloseTo(16 / 9);
    const { scene } = createHandle();
    const camera = new UniversalCamera("empty", Vector3.Zero(), scene);
    applyAuthoredCameraLens(
      camera,
      { projectionMode: "orthographic", orthographicSize: 5 },
      cameraRenderAspect(0, 0),
    );
    expect(Number.isFinite(camera.orthoLeft)).toBe(true);
    expect(camera.orthoLeft).toBeCloseTo(-5 * (16 / 9));
  });

  it("aims the UniversalCamera along actor rotation and zeroes Euler", () => {
    const { scene } = createHandle();
    const yaw: [number, number, number, number] = [
      0,
      Math.SQRT1_2,
      0,
      Math.SQRT1_2,
    ];
    syncAuthoredIllumination(
      scene,
      sceneWith([cameraActor("rig", { projectionMode: "perspective" }, yaw)]),
      { stealActiveCamera: false },
    );
    const camera = scene.getCameraByName(
      `${AUTHORED_CAMERA_PREFIX}rig`,
    ) as UniversalCamera;
    const expected = Vector3.Forward().applyRotationQuaternion(
      new Quaternion(...yaw),
    );
    const forward = camera.getDirection(Vector3.Forward());
    expect(forward.x).toBeCloseTo(expected.x, 5);
    expect(forward.y).toBeCloseTo(expected.y, 5);
    expect(forward.z).toBeCloseTo(expected.z, 5);
    expect(camera.rotation.x).toBeCloseTo(0);
    expect(camera.rotation.y).toBeCloseTo(0);
    expect(camera.rotation.z).toBeCloseTo(0);
  });

  it("does not steal the first camera when stealActiveCamera is false", () => {
    const { scene } = createHandle();
    setupDefaultViewport(scene);
    const orbit = scene.activeCamera;
    syncAuthoredIllumination(
      scene,
      sceneWith([cameraActor("rig", { projectionMode: "perspective" })]),
      { stealActiveCamera: false },
    );
    expect(scene.activeCamera).toBe(orbit);
  });

  it("steals only the named Default Camera when stealActiveCamera is true", () => {
    const { scene } = createHandle();
    setupDefaultViewport(scene);
    const orbit = scene.activeCamera;
    const data = sceneWith(
      [
        cameraActor("first", { projectionMode: "perspective" }),
        cameraActor("named", { projectionMode: "perspective" }),
      ],
      { defaultCameraActorId: "named" },
    );
    syncAuthoredIllumination(scene, data, { stealActiveCamera: true });
    expect(scene.activeCamera?.name).toBe(`${AUTHORED_CAMERA_PREFIX}named`);
    expect(scene.activeCamera).not.toBe(orbit);
  });

  it("preserves component identity for multiple lights and cameras on one actor", () => {
    const { scene } = createHandle();
    setupDefaultViewport(scene);
    const data = sceneWith([createActor("rig", "Rig", { components: [
      { id: "point", classId: "LightComponent", properties: { lightKind: "point", intensity: 2 } },
      { id: "fill", classId: HEMISPHERIC_FILL_LIGHT_CLASS_ID, properties: { intensity: 0.3 } },
      { id: "wide", classId: "CameraComponent", properties: { fieldOfView: 80 } },
      { id: "detail", classId: "CameraComponent", properties: { fieldOfView: 35 }, transform: { position: [5, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } },
    ] })], { defaultCameraActorId: "rig" });
    syncAuthoredIllumination(scene, data, { stealActiveCamera: true });
    expect(scene.lights.filter(light => light.name.startsWith(AUTHORED_LIGHT_PREFIX))).toHaveLength(2);
    // The Default Camera actor is looked through its first Camera component.
    const wide = scene.activeCamera!;
    expect(wide.fov).toBeCloseTo(80 * Math.PI / 180);
    data.actors[0]!.components.reverse();
    syncAuthoredIllumination(scene, data, { stealActiveCamera: true });
    const selected = scene.activeCamera!;
    expect(selected).not.toBe(wide);
    expect(scene.cameras).toContain(wide);
    expect(selected.fov).toBeCloseTo(35 * Math.PI / 180);
    expect(selected.position.asArray()).toEqual([5, 0, 0]);
    const pivot = MeshBuilder.CreateBox("pivot", {}, scene);
    pivot.position.x = 10;
    syncAuthoredCamerasFromMeshes(scene, data, () => pivot);
    expect(selected.position.asArray()).toEqual([15, 0, 0]);
  });

  it("keeps the existing active camera when Default Camera is missing or stale", () => {
    const { scene } = createHandle();
    setupDefaultViewport(scene);
    const orbit = scene.activeCamera;
    syncAuthoredIllumination(
      scene,
      sceneWith([cameraActor("rig", { projectionMode: "perspective" })], { defaultCameraActorId: "gone" }),
      { stealActiveCamera: true },
    );
    expect(scene.activeCamera).toBe(orbit);
  });

  it("applies linear fog and environmentColor as clearColor", () => {
    const { scene } = createHandle();
    syncAuthoredIllumination(
      scene,
      sceneWith([], {
        environmentColor: [0.1, 0.2, 0.3],
        fogEnabled: true,
        fogMode: "linear",
        fogColor: [0.4, 0.5, 0.6],
        fogStart: 2,
        fogEnd: 40,
      }),
      { stealActiveCamera: false },
    );
    expect(scene.clearColor.r).toBeCloseTo(0.1);
    expect(scene.clearColor.g).toBeCloseTo(0.2);
    expect(scene.clearColor.b).toBeCloseTo(0.3);
    expect(scene.fogEnabled).toBe(true);
    expect(scene.fogMode).toBe(Scene.FOGMODE_LINEAR);
    expect(scene.fogStart).toBeCloseTo(2);
    expect(scene.fogEnd).toBeCloseTo(40);
    expect(scene.fogColor.r).toBeCloseTo(0.4);
  });

  it.each([
    ["exponential", Scene.FOGMODE_EXP],
    ["exponentialSquared", Scene.FOGMODE_EXP2],
  ] as const)("applies Babylon %s fog and live density changes", (fogMode, babylonMode) => {
    const { scene } = createHandle();
    const data = sceneWith([], {
      fogEnabled: true,
      fogMode,
      fogDensity: 0.025,
      fogColor: [0.3, 0.4, 0.5],
    });
    syncAuthoredIllumination(scene, data, { stealActiveCamera: false });
    expect(scene.fogMode).toBe(babylonMode);
    expect(scene.fogDensity).toBe(0.025);
    expect(scene.fogColor.asArray()).toEqual([0.3, 0.4, 0.5]);

    data.settings.fogDensity = 0;
    syncAuthoredIllumination(scene, data, { stealActiveCamera: false });
    expect(scene.fogDensity).toBe(0);
  });

  it("disables fog and restores the selected falloff without rebuilding the scene", () => {
    const { scene } = createHandle();
    const data = sceneWith([], {
      fogEnabled: true,
      fogMode: "exponentialSquared",
      fogDensity: 0.04,
      fogStart: 4,
      fogEnd: 60,
    });
    syncAuthoredIllumination(scene, data, { stealActiveCamera: false });
    data.settings.fogEnabled = false;
    syncAuthoredIllumination(scene, data, { stealActiveCamera: false });
    expect(scene.fogEnabled).toBe(false);
    expect(scene.fogMode).toBe(Scene.FOGMODE_NONE);

    data.settings.fogEnabled = true;
    syncAuthoredIllumination(scene, data, { stealActiveCamera: false });
    expect(scene.fogEnabled).toBe(true);
    expect(scene.fogMode).toBe(Scene.FOGMODE_EXP2);
    expect(scene.fogDensity).toBe(0.04);

    data.settings.fogMode = "linear";
    syncAuthoredIllumination(scene, data, { stealActiveCamera: false });
    expect(scene.fogMode).toBe(Scene.FOGMODE_LINEAR);
    expect(scene.fogStart).toBe(4);
    expect(scene.fogEnd).toBe(60);
  });

  it("repairs invalid live fog values before sending them to Babylon", () => {
    const { scene } = createHandle();
    syncAuthoredIllumination(
      scene,
      sceneWith([], {
        fogEnabled: true,
        fogDensity: Number.NaN,
        fogStart: 5000,
        fogEnd: 2000,
      }),
      { stealActiveCamera: false },
    );
    // The default density, 0.01 per metre, and an End 1 cm past Start.
    expect(scene.fogDensity).toBe(0.0001);
    expect(scene.fogStart).toBe(5000);
    expect(scene.fogEnd).toBe(5001);
  });

  it("applies environmentColor as clearColor in a 2D scene too", () => {
    const { scene } = createHandle();
    syncAuthoredIllumination(
      scene,
      sceneWith([], { environmentColor: [1, 0, 0] }, "2d"),
      { stealActiveCamera: false },
    );
    expect([scene.clearColor.r, scene.clearColor.g, scene.clearColor.b]).toEqual([1, 0, 0]);
  });

  it("allocates directional and local shadow lights independently", () => {
    const { scene } = createHandle();
    shippedShadowEngine(scene);
    const diagnostics: string[] = [];
    syncAuthoredIllumination(
      scene,
      sceneWith([
        lightActor("fill", { lightKind: "point", intensity: 1, castShadows: false }),
        lightActor("key", {
          lightKind: "directional",
          intensity: 1,
          castShadows: true,
        }),
        lightActor("bounce", {
          lightKind: "spot",
          intensity: 1,
          castShadows: true,
        }),
      ]),
      {
        stealActiveCamera: false,
        onDiagnostic: (message) => diagnostics.push(message),
      },
    );
    const key = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}key`);
    const bounce = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}bounce`);
    // Both are tiles of the Scene's shadow atlas: the sun's cascades and the spot light's map.
    expect(key?.getShadowGenerator()).toBeInstanceOf(AtlasCascadedShadowGenerator);
    expect(
      (key!.getShadowGenerator() as ShadowGenerator).getShadowMap()?.getSize()
        .width,
    ).toBe(2048);
    expect(bounce?.getShadowGenerator()).toBeInstanceOf(AtlasShadowGenerator);
    expect(diagnostics).toEqual([]);
  });

  it("keeps game meshes on the shadow map and excludes helpers", () => {
    const { scene } = createHandle();
    shippedShadowEngine(scene);
    const cube = MeshBuilder.CreateBox("cube", { size: 1.5 }, scene);
    const ground = MeshBuilder.CreateGround("ground", { width: 10, height: 10 }, scene);
    const origin = MeshBuilder.CreateSphere("editorActor:sun", { diameter: 75 }, scene);
    origin.metadata = { editorActorOrigin: true, editorPickProxy: true };
    origin.receiveShadows = true;
    const billboard = MeshBuilder.CreatePlane(
      "editorActor:sun|component-sun",
      { size: 0.5 },
      scene,
    );
    billboard.metadata = { editorBillboard: "directional_light" };
    billboard.receiveShadows = true;
    const playHelper = MeshBuilder.CreateBox("actor-3", { size: 0.25 }, scene);
    playHelper.metadata = { playHelperVisual: true };
    playHelper.receiveShadows = true;
    const playOrigin = MeshBuilder.CreateBox("actor-4", { size: 0.25 }, scene);
    playOrigin.metadata = { playActorOrigin: true };
    const playDebug = MeshBuilder.CreateBox("playConsoleViz:col", { size: 0.25 }, scene);
    playDebug.metadata = { playDebugOverlay: true };
    const sky = MeshBuilder.CreateBox("skybox", { size: 10 }, scene);
    sky.metadata = { skybox: true };
    const debugShaft = MeshBuilder.CreateDashedLines(
      "debugLight:sun:shaft",
      { points: [Vector3.Zero(), new Vector3(0, 1, 0)], dashNb: 8 },
      scene,
    );
    debugShaft.receiveShadows = true;
    const gizmoLine = MeshBuilder.CreateLines(
      "gizmo-line",
      { points: [Vector3.Zero(), new Vector3(1, 0, 0)] },
      scene,
    );
    const nav = MeshBuilder.CreateBox("navmeshDebug", { size: 1 }, scene);
    const grid = MeshBuilder.CreateGround("__editor-grid__", { width: 1, height: 1 }, scene);
    syncAuthoredIllumination(
      scene,
      sceneWith([
        lightActor("key", {
          lightKind: "directional",
          intensity: 1,
          castShadows: true,
        }),
      ]),
      { stealActiveCamera: false },
    );
    const key = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}key`);
    const list =
      (key!.getShadowGenerator() as ShadowGenerator).getShadowMap()?.renderList ?? [];
    const names = new Set(list.map((mesh) => mesh.name));
    expect(names.has("cube")).toBe(true);
    expect(names.has("ground")).toBe(true);
    expect(cube.receiveShadows).toBe(true);
    expect(ground.receiveShadows).toBe(true);
    for (const mesh of [
      origin,
      billboard,
      playHelper,
      playOrigin,
      playDebug,
      sky,
      debugShaft,
      gizmoLine,
      nav,
      grid,
    ]) {
      expect(names.has(mesh.name), mesh.name).toBe(false);
      expect(mesh.receiveShadows, mesh.name).toBe(false);
    }
  });

  it("uses PCF, bias, frustum falloff, and fixed cascade depth bounds on directional shadows", () => {
    const { scene } = createHandle();
    shippedShadowEngine(scene);
    const data = sceneWith([
        lightActor("key", {
          lightKind: "directional",
          intensity: 1,
          castShadows: true,
        }),
      ]);
    syncAuthoredIllumination(scene, data, { stealActiveCamera: false });
    const key = scene.getLightByName(
      `${AUTHORED_LIGHT_PREFIX}key`,
    ) as DirectionalLight;
    const generator = key.getShadowGenerator() as AtlasCascadedShadowGenerator;
    expect(generator).toBeInstanceOf(AtlasCascadedShadowGenerator);
    expect(generator.usePercentageCloserFiltering).toBe(true);
    expect(generator.filteringQuality).toBe(ShadowGenerator.QUALITY_MEDIUM);
    expect(generator.bias).toBeCloseTo(0.0001);
    expect(generator.normalBias).toBeCloseTo(0.5);
    expect(generator.frustumEdgeFalloff).toBe(0);
    // The cascades fit the camera's frustum within the shadow distance, not the casters' depth range or a custom
    // projection (the single-map fallback's).
    expect(generator.autoCalcDepthBounds).toBe(false);
    expect(generator.stabilizeCascades).toBe(true);
    expect(key.customProjectionMatrixBuilder).toBeUndefined();
    for (const [filterQuality, expected] of [
      ["low", ShadowGenerator.QUALITY_LOW],
      ["high", ShadowGenerator.QUALITY_HIGH],
    ] as const) {
      setSceneRenderSettings(scene, {
        shadows: normalizeShadowSettings({ filterQuality }),
      });
      syncAuthoredIllumination(scene, data, { stealActiveCamera: false });
      expect((key.getShadowGenerator() as ShadowGenerator).filteringQuality).toBe(expected);
    }
  });

  it("disables the shadow map when authored shadows are off", () => {
    const { scene } = createHandle();
    shippedShadowEngine(scene);
    const data = sceneWith([
      lightActor("key", {
        lightKind: "directional",
        intensity: 1,
        castShadows: true,
      }),
    ]);
    syncAuthoredIllumination(scene, data, {
      stealActiveCamera: false,
    });
    const key = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}key`);
    expect(key?.getShadowGenerator()).toBeTruthy();
    setSceneRenderSettings(scene, { shadows: normalizeShadowSettings({ enabled: false }) });
    syncAuthoredIllumination(scene, data, {
      stealActiveCamera: false,
    });
    expect(key?.getShadowGenerator()).toBeNull();
  });

  it("creates a hemispheric fill from HemisphericFillLightComponent with +Y direction", () => {
    const { scene } = createHandle();
    setupDefaultViewport(scene);
    expect(scene.getLightByName("light")).toBeNull();
    syncAuthoredIllumination(
      scene,
      sceneWith([
        fillActor("fill", {
          intensity: DEFAULT_HEMISPHERIC_FILL_INTENSITY,
          color: [1, 0.5, 0.25],
          groundColor: [0.1, 0.2, 0.3],
        }),
      ]),
      { stealActiveCamera: false },
    );
    const light = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}fill`);
    expect(light).toBeInstanceOf(HemisphericLight);
    expect(light!.intensity).toBeCloseTo(DEFAULT_HEMISPHERIC_FILL_INTENSITY);
    expect(light!.diffuse.r).toBeCloseTo(1);
    expect(light!.diffuse.g).toBeCloseTo(0.5);
    expect(light!.diffuse.b).toBeCloseTo(0.25);
    const hemi = light as HemisphericLight;
    expect(hemi.groundColor.r).toBeCloseTo(0.1);
    expect(hemi.groundColor.g).toBeCloseTo(0.2);
    expect(hemi.groundColor.b).toBeCloseTo(0.3);
    expect(hemi.direction.x).toBeCloseTo(0);
    expect(hemi.direction.y).toBeCloseTo(1);
    expect(hemi.direction.z).toBeCloseTo(0);
  });

  it("disposes the hemispheric fill when the actor leaves", () => {
    const { scene } = createHandle();
    syncAuthoredIllumination(scene, sceneWith([fillActor("fill", {})]), {
      stealActiveCamera: false,
    });
    expect(scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}fill`)).toBeTruthy();
    syncAuthoredIllumination(scene, sceneWith([]), { stealActiveCamera: false });
    expect(scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}fill`)).toBeNull();
  });

  it("honors HemisphericFillLightComponent enabled", () => {
    const { scene } = createHandle();
    syncAuthoredIllumination(
      scene,
      sceneWith([fillActor("fill", { enabled: false, intensity: 0.9 })]),
      { stealActiveCamera: false },
    );
    expect(
      scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}fill`)!.isEnabled(),
    ).toBe(false);
  });

  it("does not give hemispheric fill a shadow map", () => {
    const { scene } = createHandle();
    shippedShadowEngine(scene);
    syncAuthoredIllumination(
      scene,
      sceneWith([
        fillActor("fill", { intensity: 0.9, castShadows: true }),
        lightActor("key", {
          lightKind: "directional",
          intensity: 1,
          castShadows: true,
        }),
      ]),
      { stealActiveCamera: false },
    );
    const fill = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}fill`);
    const key = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}key`);
    expect(fill?.getShadowGenerator()).toBeFalsy();
    expect(key?.getShadowGenerator()).toBeTruthy();
  });

  it("does not plant an unnamed hemispheric fill when authored lights exist", () => {
    const { scene } = createHandle();
    setupDefaultViewport(scene);
    expect(scene.getLightByName("light")).toBeNull();
    syncAuthoredIllumination(
      scene,
      sceneWith([lightActor("lamp", { lightKind: "point", intensity: 1 })]),
      { stealActiveCamera: false },
    );
    expect(scene.getLightByName("light")).toBeNull();
    expect(scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}lamp`)).toBeTruthy();
  });

  it("honors LightComponent enabled", () => {
    const { scene } = createHandle();
    syncAuthoredIllumination(
      scene,
      sceneWith([
        lightActor("lamp", {
          lightKind: "point",
          intensity: 1,
          enabled: false,
        }),
      ]),
      { stealActiveCamera: false },
    );
    expect(
      scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}lamp`)!.isEnabled(),
    ).toBe(false);
  });

  it("turns a hidden actor's lights off, as Play does", () => {
    const { scene } = createHandle();
    const lamp = lightActor("lamp", { lightKind: "point", intensity: 1 });
    lamp.components.push({ id: "panel", classId: "AreaRectLightComponent", properties: {} });
    const lit = () => scene.lights.filter((light) => light.isEnabled()).map((light) => light.name).sort();
    const shown = [`${AUTHORED_LIGHT_PREFIX}lamp`, "authoredAreaLight:lamp:panel"].sort();
    syncAuthoredIllumination(scene, sceneWith([lamp]), { stealActiveCamera: false });
    expect(lit()).toEqual(shown);
    syncAuthoredIllumination(scene, sceneWith([{ ...lamp, visible: false }]), { stealActiveCamera: false });
    expect(lit()).toEqual([]);
    syncAuthoredIllumination(scene, sceneWith([lamp]), { stealActiveCamera: false });
    expect(lit()).toEqual(shown);
  });

  it("places a light at actor transform composed with the component local", () => {
    const { scene } = createHandle();
    syncAuthoredIllumination(
      scene,
      sceneWith([
        createActor("lamp", "Lamp", {
          transform: {
            position: [1, 2, 3],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          components: [
            {
              id: "lamp-light",
              classId: "LightComponent",
              properties: { lightKind: "point", intensity: 1 },
              transform: {
                position: [2, 0, 0],
                rotation: [0, 0, 0, 1],
                scale: [1, 1, 1],
              },
            },
          ],
        }),
      ]),
      { stealActiveCamera: false },
    );
    const light = scene.getLightByName(
      `${AUTHORED_LIGHT_PREFIX}lamp`,
    ) as PointLight;
    expect(light).toBeInstanceOf(PointLight);
    expect(light.position.x).toBeCloseTo(3);
    expect(light.position.y).toBeCloseTo(2);
    expect(light.position.z).toBeCloseTo(3);
  });

  it("places lights and cameras on attached actors at the parent-resolved world pose", () => {
    const { scene } = createHandle();
    const child = (id: string, parentId: string, classId: string, properties: Record<string, unknown> = {}) =>
      createActor(id, id, {
        parentId,
        transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
        components: [{ id: `${id}-component`, classId, properties }],
      });
    // A quarter turn about +Y maps the child's local +X offset to -Z and +Z to +X.
    const quarterTurn: [number, number, number, number] = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
    const diagnostics: string[] = [];
    syncAuthoredIllumination(
      scene,
      sceneWith([
        createActor("parent", "Parent", { transform: { position: [3, 0, 0], rotation: quarterTurn, scale: [1, 1, 1] } }),
        child("lamp", "parent", "LightComponent", { lightKind: "spot" }),
        child("rig", "parent", "CameraComponent"),
        child("orphan", "missing", "LightComponent", { lightKind: "point" }),
        child("orphan2D", "missing", "Light2DComponent"),
      ]),
      { stealActiveCamera: false, onDiagnostic: (message) => diagnostics.push(message) },
    );
    const lamp = scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}lamp`) as SpotLight;
    expect(lamp).toBeInstanceOf(SpotLight);
    expect(Vector3.Distance(lamp.position, new Vector3(3, 0, -1))).toBeCloseTo(0);
    expect(Vector3.Distance(lamp.direction, new Vector3(1, 0, 0))).toBeCloseTo(0);
    const rig = scene.getCameraByName(`${AUTHORED_CAMERA_PREFIX}rig`) as UniversalCamera;
    expect(Vector3.Distance(rig.position, new Vector3(3, 0, -1))).toBeCloseTo(0);
    expect(Vector3.Distance(rig.getDirection(Vector3.Forward()), new Vector3(1, 0, 0))).toBeCloseTo(0);
    // An unresolved attachment keeps its local pose and reports why.
    expect((scene.getLightByName(`${AUTHORED_LIGHT_PREFIX}orphan`) as PointLight).position.x).toBeCloseTo(1);
    // A 2D Light on one is reported too, and the sync goes on.
    expect(diagnostics).toEqual([
      expect.stringMatching(/^Light orphan: .*Missing actor attachment/),
      expect.stringMatching(/^2D Light orphan2D: .*Missing actor attachment/),
    ]);
  });

  it("moves a 2D shadow caster with the components of another kind above it", () => {
    const { scene } = createHandle();
    const update = vi.spyOn(Occluder2DGroup.prototype, "update");
    const place = (x: number) => ({ position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }) as SerializedTransform;
    const lit = (x: number) => sceneWith([
      createActor("lamp", "Lamp", { components: [{ id: "light", classId: "Light2DComponent", properties: {} }] }),
      createActor("crate", "Crate", { components: [
        { id: "arm", classId: "MeshComponent", properties: {}, transform: place(x) },
        { id: "box", classId: "ColliderComponent", parentId: "arm", properties: { shape: { kind: "box2d", halfExtents: { x: 10, y: 10 } } }, transform: place(0) },
      ] }),
    ], { physicsWorld: "2d" }, "2d");
    try {
      for (const x of [0, 0, 50]) {
        const sceneData = lit(x);
        applySceneEnvironment(scene, sceneData);
        syncAuthoredIllumination(scene, sceneData, { stealActiveCamera: false });
      }
      // Built again only once the Mesh above the Collider had moved.
      const left = update.mock.calls.map(([shapes]) => Math.min(...shapes[0]!.points.filter((_, index) => index % 2 === 0)));
      expect(left).toEqual([-10, 40]);
    } finally {
      update.mockRestore();
    }
  });

  it("holds no 2D shadow caster of an actor hidden in the editor", () => {
    const { scene } = createHandle();
    const dispose = vi.spyOn(Occluder2DGroup.prototype, "dispose"), update = vi.spyOn(Occluder2DGroup.prototype, "update");
    const lit = (visible: boolean) => sceneWith([
      createActor("lamp", "Lamp", { components: [{ id: "light", classId: "Light2DComponent", properties: {} }] }),
      { ...createActor("crate", "Crate", { components: [{ id: "box", classId: "ColliderComponent", properties: { shape: { kind: "box2d", halfExtents: { x: 10, y: 10 } } } }] }), visible },
    ], { physicsWorld: "2d" }, "2d");
    try {
      const casters = [false, true, false].map((visible) => {
        const sceneData = lit(visible);
        applySceneEnvironment(scene, sceneData);
        syncAuthoredIllumination(scene, sceneData, { stealActiveCamera: false });
        return update.mock.calls.length - dispose.mock.calls.length;
      });
      expect(casters).toEqual([0, 1, 0]);
    } finally {
      dispose.mockRestore(); update.mockRestore();
    }
  });
});
