import { afterEach, describe, expect, it, vi } from "vitest";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { normalizeShadowSettings } from "@haptic/core";
import { sceneRenderingSettings, updateSceneRenderingSettings } from "./render-settings";
import type { AtlasCascadedShadowGenerator } from "./shadow-atlas";
import { borrowSunMaps, CascadeReach, projectionOf, receiverFloor } from "./shadow-caster-reach";
import { sceneShadowController } from "./shadow-controller";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

/** A floor at height 0 under a sun map of four cascades over 150 m, its camera at eye height looking along +Z. */
function sunlit(direction = new Vector3(0.4, -0.7, 0.58)) {
  const engine = new NullEngine({ renderWidth: 1600, renderHeight: 900, textureSize: 256, deterministicLockstep: false, lockstepMaxSteps: 1 });
  engines.push(engine);
  Object.assign(engine.getCaps(), { maxTexturesImageUnits: 16, maxTextureSize: 4096, textureHalfFloatRender: true });
  engine._features.supportCSM = true;
  engine._features.supportShadowSamplers = true;
  const scene = new Scene(engine);
  const camera = new UniversalCamera("camera", new Vector3(0, 170, 0), scene);
  camera.fov = 0.8;
  camera.minZ = 10;
  camera.maxZ = 100_000;
  scene.activeCamera = camera;
  updateSceneRenderingSettings(scene, { shadows: normalizeShadowSettings({ profile: "medium" }) });
  const floor = MeshBuilder.CreateGround("floor", { width: 40_000, height: 40_000 }, scene);
  const sun = new DirectionalLight("sun", direction.normalizeToNew(), scene);
  const controller = sceneShadowController(scene);
  controller.register(sun, true);
  // As the frame graph's shadows task does: after the frame's world matrices, before the maps draw.
  scene.onAfterActiveMeshesEvaluationObservable.add(() => controller.refreshShadowMaps());
  const draw = () => { controller.sync(); scene.render(); };
  draw();
  const generator = controller.generator(sun) as AtlasCascadedShadowGenerator;
  /** The casters `cascade` lists. */
  const listed = (cascade: number) => (generator.getShadowMap()!.getCustomRenderList!(cascade, null, 0) ?? []).map((mesh) => mesh.name);
  return { scene, camera, sun, floor, controller, generator, draw, listed };
}

/** Whether the segment from `from` along `step` (unit) up to `far` meets the box. */
function meets(from: number[], step: number[], box: number[], far: number): boolean {
  let enter = 0, leave = far;
  for (let axis = 0; axis < 3; axis++) {
    const a = (box[axis]! - from[axis]!) / step[axis]!, b = (box[axis + 3]! - from[axis]!) / step[axis]!;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  return enter <= leave;
}

describe("Which cascades a caster's shadow can show in", () => {
  it("never leaves out a caster that blocks the sun from a point the cascade is read at, and leaves out most that block none", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
    const between = (low: number, high: number) => low + (high - low) * random();
    let blockers = 0, left = 0, idle = 0;
    for (const direction of [new Vector3(0.4, -0.7, 0.58), new Vector3(-0.3, -0.5, -0.8), new Vector3(0.95, -0.2, 0.1), new Vector3(0.01, -1, 0.02)]) {
      const { camera, generator, sun } = sunlit(direction);
      const reach = new CascadeReach();
      for (let turn = 0; turn < 6; turn++) {
        camera.rotation.set(between(-0.5, 0.5), between(-3, 3), 0);
        camera.getViewMatrix(true);
        expect(reach.fit(generator, camera, 0, projectionOf(camera))).toBe(true);
        const forward = camera.getDirection(Vector3.Forward()), right = camera.getDirection(Vector3.Right()), up = camera.getDirection(Vector3.Up());
        const tanY = Math.tan(camera.fov / 2), tanX = tanY * 1600 / 900;
        const back = sun.direction.scale(-1).asArray();
        const { ends } = generator.cascadeSplits;
        for (let count = 0; count < 40; count++) {
          const size = between(20, 600), x = between(-4_000, 4_000), z = between(-4_000, 4_000), y = between(0, 800);
          const box = [x, y, z, x + size, y + size * between(0.2, 3), z + size];
          for (let cascade = 0; cascade < 4; cascade++) {
            const reaches = reach.reaches(cascade, box[0]!, box[1]!, box[2]!, box[3]!, box[4]!, box[5]!);
            let blocks = false;
            for (let sample = 0; sample < 1_200 && !blocks; sample++) {
              // A point of the slice at or above the floor, where a surface or the air could be shaded.
              const depth = between(cascade ? ends[cascade - 1]! * 0.97 : 10, ends[cascade]!);
              const point = camera.position.add(forward.scale(depth)).add(right.scale(depth * tanX * between(-1, 1))).add(up.scale(depth * tanY * between(-1, 1)));
              if (point.y < 0) continue;
              blocks = meets(point.asArray(), back, box, 1e6);
            }
            if (blocks) blockers++;
            if (blocks && !reaches) left++;
            if (!blocks && !reaches) idle++;
          }
        }
      }
    }
    expect(left).toBe(0);
    expect(blockers).toBeGreaterThan(200);
    // Of 3 840 caster and cascade pairs, most shadow nothing the view shows.
    expect(idle).toBeGreaterThan(2_300);
  }, 30_000);

  it("holds for a perspective view without Contact Hardening alone", () => {
    const { camera, generator } = sunlit();
    const reach = new CascadeReach();
    expect(reach.fit(generator, null, 0, projectionOf(camera))).toBe(false);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    expect(reach.fit(generator, camera, 0, projectionOf(camera))).toBe(false);
    camera.mode = Camera.PERSPECTIVE_CAMERA;
    expect(reach.fit(generator, camera, 0, projectionOf(camera))).toBe(true);
    generator.useContactHardeningShadow = true;
    expect(reach.fit(generator, camera, 0, projectionOf(camera))).toBe(false);
    // Refused, it leaves nothing out.
    expect(reach.reaches(3, 0, 0, -9_000, 10, 10, -8_990)).toBe(true);
  });
});

describe("The sun's caster lists", () => {
  it("hold a caster in the cascades its shadow shows in, and in all of them while another camera reads the maps", () => {
    const { scene, draw, listed } = sunlit();
    // 4 m ahead: its shadow falls a few metres on. Behind the camera: the sun carries its shadow forward, under the view.
    const near = MeshBuilder.CreateBox("near", { size: 200 }, scene);
    near.position.set(0, 100, 400);
    const behind = MeshBuilder.CreateBox("behind", { size: 200 }, scene);
    behind.position.set(0, 100, -3_000);
    draw();
    expect([0, 1, 2, 3].map((cascade) => listed(cascade).includes("near"))).toEqual([true, true, false, false]);
    expect([0, 1, 2, 3].map((cascade) => listed(cascade).includes("behind"))).toEqual([false, false, false, false]);
    expect([0, 1, 2, 3].map((cascade) => listed(cascade).includes("floor"))).toEqual([true, true, true, true]);
    const probe = {};
    borrowSunMaps(scene, probe, true);
    draw();
    expect([2, 3].map((cascade) => listed(cascade).includes("near"))).toEqual([true, true]);
    borrowSunMaps(scene, probe, false);
    draw();
    expect(listed(3)).not.toContain("near");
  });

  // The break: Babylon gives the camera the shape of the bound target, so a list asked in the square atlas's pass cut the
  // view's sides off, and trees near them lost their shadows.
  it("hold a caster near the side of a wide view while the square shadow atlas is bound", () => {
    const { scene, draw, listed, generator } = sunlit();
    const side = MeshBuilder.CreateBox("side", { size: 100 }, scene);
    // 12 m ahead and 8 m aside: outside a square view, inside a 16:9 one. Its shadow falls away from the view's middle.
    side.position.set(800, 50, 1_200);
    draw();
    expect(listed(1)).toContain("side");
    const engine = scene.getEngine();
    engine.bindFramebuffer(generator.getShadowMap()!.renderTarget!);
    expect(engine.getAspectRatio(scene.activeCamera!)).toBe(1);
    expect(listed(1)).toContain("side");
  });

  it("carry a shadow on to a receiver that lies lower than every caster", () => {
    // Falling less steeply than the view's lower edge, the shadow stays in sight on its way down.
    const { scene, draw, floor, listed, controller } = sunlit(new Vector3(0.1, -0.3, 0.95));
    controller.setParticipation(floor, { castShadows: false, receiveShadows: true });
    const near = MeshBuilder.CreateBox("near", { size: 200 }, scene);
    near.position.set(0, 100, 400);
    draw();
    expect(listed(2)).not.toContain("near");
    // Twenty metres down, the shadow lands far enough on for the third cascade.
    floor.position.y = -2_000;
    draw();
    expect(listed(2)).toContain("near");
  });

  it("redraw only the cascades a near caster's shadow shows in when it moves", async () => {
    const { scene, draw, generator } = sunlit();
    const near = MeshBuilder.CreateBox("near", { size: 200 }, scene);
    near.position.set(0, 100, 400);
    const refreshed = vi.spyOn(generator, "refreshCascades");
    // Once every depth program is ready, a still view redraws nothing.
    const cascades = () => {
      refreshed.mockClear();
      draw();
      return refreshed.mock.calls.reduce((all, [mask]) => all | mask, 0);
    };
    await vi.waitFor(() => expect(cascades()).toBe(0));
    near.position.x = 10;
    expect(cascades()).toBe(0b0011);
  });

  it("keep every caster of the shadow's whole way while fog is lit below the lowest receiver", () => {
    const { scene, draw, listed } = sunlit();
    const near = MeshBuilder.CreateBox("near", { size: 200 }, scene);
    near.position.set(0, 100, 400);
    draw();
    expect(listed(2)).not.toContain("near");
    const { effects } = sceneRenderingSettings(scene);
    updateSceneRenderingSettings(scene, { effects: { ...effects, volumetricLighting: { ...effects.volumetricLighting, enabled: true } } });
    draw();
    expect(listed(2)).toContain("near");
  });
});

describe("The height no receiver lies below", () => {
  it("holds while the lowest receiver bobs above it, and moves when one sinks below or all have risen well clear", () => {
    const held = receiverFloor(0);
    expect(held).toBe(-100);
    expect([-60, 0, 390].map((lowest) => receiverFloor(lowest, held))).toEqual([held, held, held]);
    expect(receiverFloor(-101, held)).toBe(-201);
    expect(receiverFloor(1_000, held)).toBe(900);
    // Nothing receives: nothing is known.
    expect(receiverFloor(Infinity, held)).toBe(-Infinity);
  });
});
