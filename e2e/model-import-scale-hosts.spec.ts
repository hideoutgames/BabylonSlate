import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { importModel } from "../packages/assets/src/importers/model";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { modelHeaderSummary, normalizeModelPayload, withModelImportScale } from "../packages/assets/src/model-payload";
import { boxMesh, sceneGlb } from "../packages/assets/src/test-support/collision-glb";
import { createActor, createMeshComponent, identitySerializedTransform, PRIMITIVE_MESH_DIMENSIONS } from "../packages/core/src/index";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/index";
import { expectAlike, inEveryHost, onEvent, projectFiles, type TestGame } from "./four-hosts";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openMainScene } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const guid = (index: number) => `51000000-0000-4000-8000-00000000000${index}`;
const ROCK = guid(1), RULER = guid(2), BLUE = guid(3), SPEAKER = guid(4);

/** Unlit: blue, or green above 60 cm of the component's own height and red below it. */
function material(ruler: boolean) {
  const document = createDefaultMaterialDocument("Pane"), position = { x: 0, y: 0 };
  document.shadingModel = "unlit";
  document.edges = [];
  const output = document.nodes.find(({ id }) => id === "output")!.properties;
  output["default:baseColor"] = [0, 0, 0];
  output["default:emissive"] = [0, 0, 1];
  if (!ruler) return document;
  const add = (id: string, type: string, properties: Record<string, unknown> = {}) => document.nodes.push({ id, type, position, properties });
  const wire = (source: string, out: string, target: string, input: string) => document.edges.push({ id: `${source}-${target}-${input}`, sourceNodeId: source, sourcePinId: out, targetNodeId: target, targetPinId: input });
  add("local", "input.vertexPosition");
  add("axes", "vector.split");
  add("high", "math.step", { "default:edge": [60] });
  add("red", "const.vec3", { value: [1, 0, 0] });
  add("green", "const.vec3", { value: [0, 1, 0] });
  add("color", "math.mix");
  wire("red", "out", "color", "a"); wire("green", "out", "color", "b");
  wire("local", "position", "axes", "value"); wire("axes", "y", "high", "value"); wire("high", "out", "color", "alpha"); wire("color", "out", "output", "emissive");
  return document;
}

/** A cube of one unit imported at 100, a metre, and then given `importScale`; a blue cube of 2 m beside it, and the cube again behind the camera. */
function game(importScale: number): TestGame {
  const actor = (id: string, position: [number, number, number], scale = 1, properties: Record<string, unknown> = {}) => {
    const component = createMeshComponent(id, "box");
    Object.assign(component.properties, properties);
    return createActor(id, id, { components: [component], transform: { ...identitySerializedTransform(), position, scale: [scale, scale, scale] } });
  };
  return {
    classes: { Speaker: { guid: SPEAKER, graph: onEvent("flow.event.beginPlay", `
      await ctx.delay(1);
      const cast = (x, z) => { const hit = ctx.lineTrace({ x, y: 80, z: z - 500 }, { x, y: 80, z: z + 500 }, undefined, { drawDebug: false }); return hit && hit.hit !== false ? Math.round(hit.distance) : "missed"; };
      say("simple", cast(-150, 0)); say("complex", cast(0, -3000));`) } },
    actors: [
      actor("rock", [-150, 0, 0], 1, { assetGuid: ROCK, collisionMode: "simple" }),
      actor("blue", [150, 0, 0], 200 / PRIMITIVE_MESH_DIMENSIONS.size, { materialGuid: BLUE }),
      actor("behind", [0, 0, -3000], 1, { assetGuid: ROCK, collisionMode: "complex" }),
      createActor("speaker", "Speaker", { classId: "Speaker", components: [] }),
    ],
    scene: (scene) => {
      const camera = scene.actors.find(({ id }) => id === scene.settings.defaultCameraActorId)!;
      camera.transform = { ...identitySerializedTransform(), position: [0, 0, -700] };
    },
    files: async (versions: ReturnType<typeof createDefaultMigrationRegistry>) => {
      const files: Record<string, Uint8Array> = {};
      for (const [name, id, ruler] of [["Ruler", RULER, true], ["Blue", BLUE, false]] as const) files[`assets/${name}.hasset`] = await encodeAssetDocument({ guid: id, type: "Material", name, version: versions.currentVersion("Material"), payload: material(ruler) as unknown as Record<string, unknown> });
      const imported = (await importModel(sceneGlb([{ name: "Rock", material: 0, mesh: boxMesh([0.5, 0.5, 0.5]) }], { materials: [{ name: "Stone" }] }), { fileName: "Rock.glb", existingGuids: new Set() })).find(({ type }) => type === "Model")!;
      const model = normalizeModelPayload(imported.payload);
      const payload = withModelImportScale({ ...model, materialSlots: model.materialSlots.map((slot) => ({ ...slot, materialGuid: RULER })) }, importScale) as unknown as Record<string, unknown>;
      files["assets/Rock.hasset"] = await encodeAssetDocument({ guid: ROCK, type: "Model", name: "Rock", version: 1, payload }, { dependencies: [RULER], headerMeta: modelHeaderSummary(payload), extraChunks: imported.chunks });
      return files;
    },
  };
}

/** How many pixels of a picture are red, green and blue. */
const colors = (base64: string) => `(async () => {
  const image = await createImageBitmap(new Blob([Uint8Array.from(atob("${base64}"), (char) => char.charCodeAt(0))], { type: "image/png" }));
  const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height), count = [0, 0, 0];
  for (let at = 0; at < data.length; at += 4) for (const channel of [0, 1, 2]) if ([0, 1, 2].every((other) => other === channel ? data[at + other] > 200 : data[at + other] < 60)) count[channel] += 1;
  return count;
})()`;

test("a Model at another Import Scale is drawn, blocks traces and answers its Material in that size in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const found = await inEveryHost(page, game(200), async (host) => {
    await expect(host.said("simple")).toBeVisible({ timeout: 60_000 });
    const shares = async () => {
      const [red, green, blue] = await page.evaluate<[number, number, number]>(colors((await host.canvas.screenshot()).toString("base64")));
      // As large as the 2 m cube on the other side, and green where the Model is more than 60 cm up: the top fifth of it.
      return { size: Math.round((red + green) / blue * 20) / 20, high: Math.round(green / (red + green) * 20) / 20 };
    };
    await expect.poll(shares, { timeout: 30_000 }).toEqual({ size: 1, high: 0.2 });
    return { ...await shares(), simple: await host.said("simple").last().textContent(), complex: await host.said("complex").last().textContent() };
  });
  expect(found.Play).toMatchObject({ simple: "simple: 400", complex: "complex: 400" });
  expectAlike(found);
});

test("Import Scale changed in a Model shows in the Scene that is open once it is saved, and Undo takes it back", async ({ page }) => {
  test.setTimeout(120_000);
  await openMinimalTestProject(page, await projectFiles(game(100), false));
  await openMainScene(page);
  const canvas = page.getByTestId("viewport-canvas");
  await page.getByTestId("tree-row-actor:rock").click();
  await canvas.hover();
  await canvas.focus();
  await page.keyboard.press("f");
  const counts = async () => page.evaluate<[number, number, number]>(colors((await canvas.screenshot()).toString("base64")));
  const isHigh = async () => { const [red, green] = await counts(); return red > 200 ? green > 20 : null; };
  await expect.poll(isHigh, { timeout: 30_000 }).toBe(false);
  for (const change of ["200", "undo"]) {
    await openAssetFromBrowser(page, "assets/Rock.hasset");
    const field = page.getByTestId("property-importScale");
    await expect(field).toHaveValue(change === "undo" ? "200" : "100");
    if (change === "undo") await page.getByTestId("undo-document").click();
    else { await field.fill(change); await field.press("Enter"); }
    await expect(field).toHaveValue(change === "undo" ? "100" : "200");
    await expect(page.getByTestId("model-preview-size")).toHaveText(change === "undo" ? "Width 100, Height 100, Depth 100 cm" : "Width 200, Height 200, Depth 200 cm");
    await page.keyboard.press("ControlOrMeta+s");
    await openMainScene(page);
    await expect.poll(isHigh, { timeout: 30_000 }).toBe(change === "200");
  }
});
