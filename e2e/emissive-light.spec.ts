import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createMeshComponent, type ProjectSettings, type SerializedActor } from "../packages/core/src/index";
import { createDefaultMaterialDocument, DEFAULT_MATERIAL_EMIT_LIGHT, type MaterialEmitLight } from "../packages/shader-graph/src/index";
import { expectAlike, type GameHost, inEveryHost, inPlay, onEvent, type TestGame } from "./four-hosts";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const LAMP = "40000000-0000-4000-8000-000000000001";

/** A box of `size` at a place, in metres. */
function box(id: string, position: [number, number, number], size: [number, number, number], materialGuid: string | null = null): SerializedActor {
  const mesh = createMeshComponent(`${id}-mesh`, "box");
  mesh.properties.materialGuid = materialGuid;
  return createActor(id, id, { transform: { position: position.map((value) => value * 100) as [number, number, number], rotation: [0, 0, 0, 1], scale: size }, components: [mesh] });
}

/** A floor and a wall behind it in the dark, and a lamp on the left whose Material gives off green light. */
function darkRoom(light: Partial<MaterialEmitLight> | null, { script = "say(\"ready\", \"yes\");", settings }: { script?: string; settings?: (settings: ProjectSettings) => void } = {}): TestGame {
  return {
    classes: { Lights: { guid: "30000000-0000-4000-8000-000000000001", graph: onEvent("flow.event.beginPlay", script) } },
    actors: [
      createActor("lights", "Lights", { classId: "Lights" }),
      box("floor", [0, -1, 6], [20, 0.5, 12]), box("lamp", [-3, 0, 5], [0.8, 0.8, 0.8], LAMP),
    ],
    scene: (scene) => {
      const camera = scene.actors.find(({ id }) => id === scene.settings.defaultCameraActorId)!;
      camera.transform = { position: [0, 250, -300], rotation: [Math.sin(0.2), 0, 0, Math.cos(0.2)], scale: [1, 1, 1] };
    },
    settings,
    files: async (versions) => {
      const document = createDefaultMaterialDocument("Lamp");
      const output = document.nodes.find(({ type }) => type === "output.surface")!.id;
      document.nodes.push({ id: "glow", type: "param.color", position: { x: -300, y: 300 }, properties: { name: "Glow", value: [0, 1, 0, 1] } });
      document.edges.push({ id: "glow", sourceNodeId: "glow", sourcePinId: "rgb", targetNodeId: output, targetPinId: "emissive" });
      if (light) document.emitLight = { ...DEFAULT_MATERIAL_EMIT_LIGHT, enabled: true, intensity: 4, ...light };
      return { "assets/Lamp.material.hasset": await encodeAssetDocument({ guid: LAMP, type: "Material", name: "Lamp", version: versions.currentVersion("Material"), payload: document as unknown as Record<string, unknown> }) };
    },
  };
}

/** The picture's mean red, green and blue at two places on the floor: beside the lamp, and as far from it as the other side is. */
async function floor({ page, canvas, said, name }: GameHost): Promise<{ near: number[]; far: number[] }> {
  await expect(said("ready")).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1_000);
  const taken = await canvas.screenshot(), picture = taken.toString("base64");
  await test.info().attach(name, { body: taken, contentType: "image/png" });
  if (process.env.EMISSIVE_PICTURES) writeFileSync(`${process.env.EMISSIVE_PICTURES}/${test.info().title.slice(0, 24)}-${name}-${Date.now()}.png`.replaceAll(" ", "_"), taken);
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const draw = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    draw.drawImage(image, 0, 0);
    const mean = (x: number, y: number) => {
      const { data: pixels } = draw.getImageData(Math.round(image.width * x) - 6, Math.round(image.height * y) - 6, 12, 12), sum = [0, 0, 0];
      for (let at = 0; at < pixels.length; at++) if (at % 4 < 3) sum[at % 4]! += pixels[at]! / 144;
      return sum.map(Math.round);
    };
    return { near: mean(0.3, 0.54), far: mean(0.8, 0.55) };
  }, picture);
}

test("a glowing object lights the floor beside it alike in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const found = await inEveryHost(page, darkRoom({}), floor);
  const { near, far } = found.Play;
  expect(near[1]).toBeGreaterThan(60);
  expect(near[1]! - near[0]!).toBeGreaterThan(40);
  expect(far[1]).toBeLessThan(10);
  expectAlike(found);
});

test("without Emit Light the same object glows and lights nothing", async ({ page }) => {
  test.setTimeout(120_000);
  const { near } = await inPlay(page, darkRoom(null), floor);
  expect(Math.max(...near)).toBeLessThan(10);
});

test("the light takes CEL's bands", async ({ page }) => {
  test.setTimeout(120_000);
  const { near, far } = await inPlay(page, darkRoom({}, { settings: (settings) => { settings.render.mode = "cel"; } }), floor);
  expect(near[1]! - near[0]!).toBeGreaterThan(40);
  expect(far[1]! - far[0]!).toBeLessThan(10);
});

test("the light follows the parameter its color comes from, and goes with the quality level", async ({ page }) => {
  test.setTimeout(180_000);
  const recolored = await inPlay(page, darkRoom({}, { script: `
await ctx.delay(1);
for (const actor of ctx.getAllActorsOfClass("Actor")) {
  const mesh = ctx.getComponentById(actor, "lamp-mesh");
  if (mesh) ctx.setMaterialColorParameter(ctx.$getVariableFrom(mesh, "materialObject"), "Glow", { x: 1, y: 0, z: 0, w: 1 });
}
say("ready", "yes");` }), floor);
  expect(recolored.near[0]! - recolored.near[1]!).toBeGreaterThan(40);
  const low = await inPlay(page, darkRoom({}, { script: "await ctx.executeConsoleCommandAsync(\"quality lighting low\");\nsay(\"ready\", \"yes\");" }), floor);
  expect(Math.max(...low.near)).toBeLessThan(10);
});
