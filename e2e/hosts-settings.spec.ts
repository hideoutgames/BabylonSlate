import { createHash } from "node:crypto";
import { expect, test, type Locator } from "@playwright/test";
import { createActor, createMeshComponent, type SerializedActor } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";

const shot = (canvas: Locator) => canvas.screenshot({ style: "*:not(canvas):not(iframe):not(:has(canvas, iframe)) { visibility: hidden !important; transition: none !important; }" });
const prop = (id: string, kind: string, position: [number, number, number], components: SerializedActor["components"] = []) =>
  createActor(id, id, { classId: "Actor", transform: { position, rotation: [0.1, 0.3, 0, 0.94], scale: [1, 1, 1] }, components: [createMeshComponent(`${id}-mesh`, kind), ...components] });

/** Drops the ball through 60 physics steps, counts what the settings decide, and stands still from then on. */
const MEASURE = `
const ball = ctx.getAllActorsOfClass("Actor").find((actor) => actor.getVariable("name") === "ball");
let steps = 0;
globalThis.__step = () => { steps++; if (steps === 60) { say("fell", Math.round((ctx.getActorWorldLocation(ball).y - 900) * 10) / 10); ctx.destroyActor(ball); } };
while (steps < 60) await ctx.delayOneTick();
const real = ctx.getRealTimeSeconds(), game = ctx.getGameTimeSeconds(), from = steps;
for (let i = 0; i < 90; i++) await ctx.delayOneTick();
// A slow machine may tick less often than the frame cap, never more.
say("rates", Math.round((steps - from) / (ctx.getGameTimeSeconds() - game) / 10) * 10 + " steps a second of game time, frame cap kept " + (90 / (ctx.getRealTimeSeconds() - real) < 33));
const camera = ctx.getActorWorldLocation(ctx.getAllActorsOfClass("Actor").find((actor) => actor.getVariable("name") === "cube"));
const view = ctx.projectWorldToScreen(camera).screenPosition;
say("done", Math.round(view.x) + " " + Math.round(view.y));`;

test("a game whose project and Scene settings are not the defaults looks and runs the same in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const found = await inEveryHost(page, {
    classes: {
      Meter: { guid: "30000000-0000-4000-8000-000000000001", graph: onEvent("flow.event.beginPlay", MEASURE) },
      Stepper: { guid: "30000000-0000-4000-8000-000000000002", graph: onEvent("flow.event.physicsTick", "globalThis.__step?.();") },
    },
    actors: [
      createActor("meter", "meter", { classId: "Meter" }), createActor("stepper", "stepper", { classId: "Stepper" }),
      createActor("sun", "sun", { classId: "Actor", transform: { position: [0, 500, 0], rotation: [0.4, 0.2, 0, 0.89], scale: [1, 1, 1] }, components: [{ id: "sun-light", classId: "LightComponent", properties: { lightKind: "directional", intensity: 2, color: [1, 0.8, 0.5] } }] }),
      prop("cube", "box", [-150, 80, 0]), prop("globe", "sphere", [150, 90, 200]), prop("floor", "ground", [0, 0, 0]),
      prop("ball", "sphere", [0, 900, 600], [{ id: "ball-body", classId: "RigidBodyComponent", properties: { motionType: "dynamic" } }, { id: "ball-shape", classId: "ColliderComponent", properties: { shape: { kind: "sphere", radius: 20 } } }]),
    ],
    settings: (settings) => {
      settings.playFrameCap = 30;
      Object.assign(settings.physics, { physicsRate: 120, maxPhysicsStepsPerFrame: 6 });
      settings.render = { ...settings.render, mode: "cel", customResolution: true, width: 800, height: 450, blackBars: true, upscaling: "pixelated",
        environmentLighting: { ...settings.render.environmentLighting!, intensity: 0.3 }, effects: { ...settings.render.effects!, contrast: 1.7 }, antiAliasing: { method: "fxaa" } };
    },
    scene: (scene) => {
      Object.assign(scene.settings, { environmentColor: [0.3, 0.1, 0.4], fogEnabled: true, fogMode: "exponential", fogColor: [0.2, 0.6, 0.3], fogMatchesSky: false, fogDensity: 0.0006,
        gravity: [0, -400, 0], effectsOverrides: { exposure: 1.4 }, shadowOverrides: { enabled: true } });
    },
  }, async ({ canvas, said }) => {
    await expect(said("done")).toBeVisible({ timeout: 60_000 });
    const looks: string[] = [];
    for (const [width, height] of [[1280, 720], [900, 900]] as const) {
      await canvas.page().setViewportSize({ width, height });
      let last = "";
      await expect.poll(async () => { const now = createHash("sha1").update(await shot(canvas)).digest("hex"), same = now === last; last = now; return same; }, { timeout: 30_000 }).toBe(true);
      looks.push(`${width}x${height} ${last}`);
    }
    await canvas.page().setViewportSize({ width: 1280, height: 720 });
    return [await said("fell").innerText(), await said("rates").innerText(), await said("done").innerText(), ...looks];
  });
  expect(found.Play.slice(0, 2)).toEqual(["fell: -48.4", "rates: 120 steps a second of game time, frame cap kept true"]);
  expectAlike(found);
});
