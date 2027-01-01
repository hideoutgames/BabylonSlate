import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createActor, createMeshComponent, identitySerializedTransform } from "../packages/core/src/index";
import { encodeRgbaPng } from "../packages/render/src/png-encode";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/index";
import { expectAlike, inEveryHost, onEvent, projectFiles, type TestGame } from "./four-hosts";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, openMainScene } from "./open-test-project";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const guid = (index: number) => `50000000-0000-4000-8000-00000000000${index}`;
const TURNED = guid(1), PLAIN = guid(2), PANE = guid(3), SPEAKER = guid(4);

/** Unlit: the numbers of the one normal map on the left of its surface and those of the other on the right. */
function pane() {
  const document = createDefaultMaterialDocument("Pane"), position = { x: 0, y: 0 };
  document.shadingModel = "unlit";
  const add = (id: string, type: string, properties: Record<string, unknown> = {}) => document.nodes.push({ id, type, position, properties });
  const wire = (source: string, out: string, target: string, input: string) => document.edges.push({ id: `${source}-${target}-${input}`, sourceNodeId: source, sourcePinId: out, targetNodeId: target, targetPinId: input });
  document.edges = [];
  document.nodes.find(({ id }) => id === "output")!.properties["default:baseColor"] = [0, 0, 0];
  add("turned", "texture.sample", { textureGuid: TURNED, colorSpace: "data" });
  add("plain", "texture.sample", { textureGuid: PLAIN, colorSpace: "data" });
  add("uv", "input.uv");
  add("side", "vector.split");
  add("right", "math.step", { "default:edge": [0.5] });
  add("both", "math.mix");
  wire("uv", "uv", "side", "value"); wire("side", "x", "right", "value");
  wire("turned", "rgb", "both", "a"); wire("plain", "rgb", "both", "b"); wire("right", "out", "both", "alpha");
  wire("both", "out", "output", "emissive");
  return document;
}

/** A pane in front of the camera with two normal maps of one image, black: a green of 0, which turned round is the most there is. */
function game(flipped: readonly string[]): TestGame {
  const component = createMeshComponent("pane", "box");
  component.properties.materialGuid = PANE;
  return {
    classes: { Speaker: { guid: SPEAKER, graph: onEvent("flow.event.beginPlay", "await ctx.delayOneTick(); say(\"plays\", \"yes\");") } },
    actors: [createActor("speaker", "Speaker", { classId: "Speaker", components: [component] })],
    scene: (scene) => {
      const camera = scene.actors.find(({ id }) => id === scene.settings.defaultCameraActorId)!;
      camera.transform = { ...identitySerializedTransform(), position: [0, 0, -150] };
    },
    files: async (versions: ReturnType<typeof createDefaultMigrationRegistry>) => {
      const files: Record<string, Uint8Array> = { "assets/Pane.hasset": await encodeAssetDocument({ guid: PANE, type: "Material", name: "Pane", version: versions.currentVersion("Material"), payload: pane() as unknown as Record<string, unknown> }, { dependencies: [TURNED, PLAIN] }) };
      for (const [name, id] of [["Turned", TURNED], ["Plain", PLAIN]] as const) {
        const payload = { width: 1, height: 1, usage: "normal", ...(flipped.includes(id) ? { flipGreenChannel: true } : {}) };
        files[`assets/${name}.hasset`] = await encodeAssetDocument({ guid: id, type: "Texture", name, version: 1, payload }, { headerPayload: payload, extraChunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: encodeRgbaPng(1, 1, new Uint8Array([0, 0, 0, 255])) }] });
      }
      return files;
    },
  };
}

/** Of a picture, the share of its left and of its right half that is green. */
const green = (base64: string) => `(async () => {
  const image = await createImageBitmap(new Blob([Uint8Array.from(atob("${base64}"), (char) => char.charCodeAt(0))], { type: "image/png" }));
  const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height), count = [0, 0];
  for (let at = 0; at < data.length; at += 4) if (data[at + 1] > 200 && data[at] < 80 && data[at + 2] < 80) count[(at / 4) % image.width < image.width / 2 ? 0 : 1] += 1;
  return count.map((pixels) => pixels * 8 / data.length);
})()`;

test("a normal map with Flip Green Channel is read with its green turned round in Play, a Preview Build and both packages, and another of the same image as it is", async ({ page }) => {
  test.setTimeout(300_000);
  const found = await inEveryHost(page, game([TURNED]), async (host) => {
    await expect(host.said("plays")).toBeVisible({ timeout: 60_000 });
    const sides = async () => (await page.evaluate<number[]>(green((await host.canvas.screenshot()).toString("base64")))).map((share) => share > 0.5);
    await expect.poll(sides, { timeout: 30_000 }).toEqual([true, false]);
    return sides();
  });
  expectAlike(found);
});

test("turning Flip Green Channel on and off in a Texture changes the Scene that is open", async ({ page }) => {
  test.setTimeout(120_000);
  await openMinimalTestProject(page, await projectFiles(game([]), false));
  await openMainScene(page);
  const canvas = page.getByTestId("viewport-canvas");
  await page.getByTestId("tree-row-actor:speaker").click();
  await canvas.hover();
  await canvas.focus();
  await page.keyboard.press("f");
  const shown = async () => Math.max(...await page.evaluate<number[]>(green((await canvas.screenshot()).toString("base64")))) > 0.02;
  expect(await shown()).toBe(false);
  for (const on of [true, false]) {
    await openAssetFromBrowser(page, "assets/Turned.hasset");
    const row = page.getByTestId("property-flipGreenChannel");
    await expect(row).toHaveAttribute("aria-checked", String(!on));
    await row.click();
    await page.keyboard.press("ControlOrMeta+s");
    await openMainScene(page);
    await expect.poll(shown, { timeout: 30_000 }).toBe(on);
  }
});
