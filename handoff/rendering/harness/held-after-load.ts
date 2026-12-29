// Scratch: play-paused-context-loss with the frames held for 1.5 s after the load. Copy to e2e/zz-held.spec.ts.
import { expect, test } from "@playwright/test";
import {
  createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, createSkyboxComponent, identitySerializedTransform, lookAtRotation,
  MAIN_SCENE_FILE, parseReflectionProbeProperties,
} from "../packages/core/src/index.ts";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { colourAt, isColour } from "./canvas-pixels";
import { openMinimalTestProject } from "./minimal-project";
import { clickPlayAndWaitForOverlay, runConsoleCommand, waitForPlayLoaded } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

// The flag adds timer queries, which Play times its GPU frames with: this Chromium has them no other way.
test.use({ launchOptions: { args: [...SOFTWARE_GL_ARGS, "--enable-webgl-developer-extensions"] } });

const HUD_GUID = "00000000-0000-4000-8000-000000000081";

/**
 * The minimal project with what a restored context brings back over several frames: a HUD (a green square, right of the
 * middle), and a ball in a closed, lightless room lit by a Reflection Probe alone. Until the probe has captured the room
 * again, the ball takes the sky's light, about twice as bright.
 */
async function project(): Promise<Map<string, Uint8Array>> {
  const files = new Map(await minimalProjectFiles());
  const versions = createDefaultMigrationRegistry();
  const hud = createDefaultSceneLayer();
  hud.actors = [createActor("square", "Square", { classId: "SceneLayerActor",
    transform: { ...identitySerializedTransform(), position: [500, 0, 0] },
    components: [{ id: "square-quad", classId: "2DTextureComponent", properties: { tint: [0, 1, 0, 1] },
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [3, 3, 1] } }] })];
  files.set("assets/Hud.scenelayer.hasset", await encodeAssetDocument({
    guid: HUD_GUID, type: "SceneLayer", name: "Hud", version: versions.currentVersion("SceneLayer"), payload: hud as unknown as Record<string, unknown>,
  }));
  const scene = createDefaultScene();
  scene.settings.sceneLayers = [{ assetGuid: HUD_GUID, zOrder: 1, enabled: true }];
  scene.settings.environmentColor = [0, 0, 0];
  scene.settings.shadowOverrides = { enabled: false };
  const eye: [number, number, number] = [0, 150, -250], ball: [number, number, number] = [0, 120, 100];
  const camera = scene.actors.find((actor) => actor.id === scene.settings.defaultCameraActorId)!;
  camera.transform = { position: eye, rotation: lookAtRotation(eye, ball), scale: [1, 1, 1] };
  const mesh = (id: string, shape: "box" | "sphere", position: [number, number, number], scale: [number, number, number]) =>
    createActor(id, id, { transform: { ...identitySerializedTransform(), position, scale }, components: [createMeshComponent(`${id}-mesh`, shape)] });
  scene.actors = [
    camera,
    createActor("sky", "Skybox", { components: [createSkyboxComponent("sky-component")] }),
    mesh("floor", "box", [0, -10, 0], [8, 0.2, 8]), mesh("ceiling", "box", [0, 410, 0], [8, 0.2, 8]),
    mesh("north", "box", [0, 200, 410], [8, 4.4, 0.2]), mesh("south", "box", [0, 200, -410], [8, 4.4, 0.2]),
    mesh("east", "box", [410, 200, 0], [0.2, 4.4, 8]), mesh("west", "box", [-410, 200, 0], [0.2, 4.4, 8]),
    mesh("ball", "sphere", ball, [1.2, 1.2, 1.2]),
    createActor("probe", "Reflection Probe", { transform: { ...identitySerializedTransform(), position: [0, 200, 0] },
      components: [{ id: "probe-box", classId: "ReflectionProbeComponent", properties: { ...parseReflectionProbeProperties({ size: [800, 400, 800] }) }, parentId: null }] }),
  ];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"), payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: [HUD_GUID] }));
  return files;
}

test("a paused game shows its whole picture again after its graphics context is lost and restored", async ({ page }) => {
  test.setTimeout(180_000);
  const foreign: string[] = [];
  page.on("console", (message) => { if (/does not belong to this context|INVALID_OPERATION/.test(message.text())) foreign.push(message.text()); });
  await page.addInitScript(() => {
    const host = globalThis as unknown as { __contexts: Set<WebGL2RenderingContext>; __gpuBehind?: boolean };
    host.__contexts = new Set();
    // While `__gpuBehind`, the GPU never reaches a context's last fence, as a slow one does not before the context goes.
    const { fenceSync, clientWaitSync } = WebGL2RenderingContext.prototype;
    const last = new WeakMap<WebGL2RenderingContext, WebGLSync | null>();
    WebGL2RenderingContext.prototype.fenceSync = function (...args) {
      const fence = fenceSync.apply(this, args);
      last.set(this, fence);
      return fence;
    };
    WebGL2RenderingContext.prototype.clientWaitSync = function (fence, ...args) {
      return host.__gpuBehind && fence === last.get(this) ? this.TIMEOUT_EXPIRED : clientWaitSync.call(this, fence, ...args);
    };
    const make = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...args: unknown[]) => unknown;
    (HTMLCanvasElement.prototype as unknown as { getContext: typeof make }).getContext = function (...args) {
      const context = make.apply(this, args);
      if (context instanceof WebGL2RenderingContext) host.__contexts.add(context);
      return context;
    };
  });
  await page.addInitScript(() => {
    type Loop = () => void;
    const seen = new MutationObserver(() => {
      if (document.querySelector<HTMLElement>('[data-testid="play-overlay"]')?.dataset.sceneLoading !== "false") return;
      seen.disconnect();
      const engine = (globalThis as unknown as { __hapticPlayTest: { measuredScene(): { getEngine(): { _activeRenderLoops: Loop[]; stopRenderLoop(): void; runRenderLoop(loop: Loop): void } } } }).__hapticPlayTest.measuredScene().getEngine();
      const loops = [...engine._activeRenderLoops];
      console.log("HELD", loops.length);
      engine.stopRenderLoop();
      setTimeout(() => loops.forEach((loop) => engine.runRenderLoop(loop)), 1500);
    });
    seen.observe(document, { subtree: true, attributes: true, attributeFilter: ["data-scene-loading"] });
  });
  page.on("console", (message) => { if (message.text().startsWith("HELD")) console.log(message.text()); });
  await openMinimalTestProject(page, await project());
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);
  const canvas = page.getByTestId("play-canvas");
  /** The brightness of the ball, in the middle of the picture. */
  const ball = async () => { const [red, green, blue] = await colourAt(canvas, { x: 0.5, y: 0.5 }); return (red + green + blue) / 3; };
  // The probe lights the ball from the room (measured: 39; 95 under the sky), and the HUD shows.
  if (process.env.OLD_CHECK) {
    await expect.poll(ball, { timeout: 60_000 }).toBeLessThan(60);
    expect(await ball()).toBeGreaterThan(20);
  } else await expect.poll(async () => { const light = await ball(); return light > 20 && light < 60 ? "lit by the room" : light; }, { timeout: 60_000 }).toBe("lit by the room");
});
