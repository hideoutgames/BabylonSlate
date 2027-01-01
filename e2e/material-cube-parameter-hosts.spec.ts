import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { collectAssetDependencyMetadata } from "../packages/assets/src/asset-dependencies";
import { encodeHasset } from "../packages/assets/src/hasset";
import { importByExtension } from "../packages/assets/src/importers/index";
import { createActor, createMeshComponent, identitySerializedTransform } from "../packages/core/src/index";
import { encodeRgbaPng } from "../packages/render/src/png-encode";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/index";
import { buildFloatDdsCubeFixture } from "../packages/test-kit/src/environment-fixtures";
import { expectAlike, inEveryHost, onEvent, type GameHost } from "./four-hosts";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const guid = (index: number) => `40000000-0000-4000-8000-00000000000${index}`;
const DAY = guid(1), NIGHT = guid(2), WOOD = guid(3), STEEL = guid(4), GLASS = guid(5), SETTER = guid(6);

/** Unlit: the cube of its parameter Sky on the left of its surface, and the picture of its parameter Map on the right. */
function glass() {
  const document = createDefaultMaterialDocument("Glass"), position = { x: 0, y: 0 };
  document.shadingModel = "unlit";
  const add = (id: string, type: string, properties: Record<string, unknown> = {}) => document.nodes.push({ id, type, position, properties });
  const wire = (source: string, out: string, target: string, input: string) => document.edges.push({ id: `${source}-${target}-${input}`, sourceNodeId: source, sourcePinId: out, targetNodeId: target, targetPinId: input });
  document.edges = document.edges.filter(({ targetPinId }) => targetPinId !== "emissive" && targetPinId !== "baseColor");
  document.nodes.find(({ id }) => id === "output")!.properties["default:baseColor"] = [0, 0, 0];
  add("sky", "param.textureCube", { name: "Sky", textureGuid: DAY });
  add("reflected", "texture.sampleCube", { "default:direction": [0, 1, 0] });
  add("map", "param.texture", { name: "Map", textureGuid: WOOD });
  add("read", "texture.sample");
  add("uv", "input.uv");
  add("side", "vector.split");
  add("right", "math.step", { "default:edge": [0.5] });
  add("both", "math.mix");
  wire("sky", "out", "reflected", "texture"); wire("map", "out", "read", "texture");
  wire("uv", "uv", "side", "value"); wire("side", "x", "right", "value");
  wire("reflected", "rgb", "both", "a"); wire("read", "rgb", "both", "b"); wire("right", "out", "both", "alpha");
  wire("both", "out", "output", "emissive");
  return document;
}

/** What one node of a script after another sets, and what the parameters are then. */
const SET = `
const material = ctx.$getVariableFrom(ctx.getComponentById(ctx.self, "pane"), "materialObject");
const values = () => ["Sky", "Map"].map((name) => { const { found, value } = ctx.getMaterialTextureParameter(material, name); return found ? value.slice(-1) : "none"; }).join(" ");
const set = async (name, texture) => { try { await ctx.setMaterialTextureParameterAsync(material, name, texture); return "set"; } catch (error) { return String(error.message).split(",")[0]; } };
const found = [values()];
for (const [name, texture] of [["Sky", "${NIGHT}"], ["Sky", "${STEEL}"], ["Map", "${STEEL}"], ["Map", "${DAY}"]]) found.push(await set(name, texture) + ": " + values());
say("found", found.join("; "));`;

/** Which of the four Textures the canvas shows more than a trace of: a color for each. */
async function shown({ canvas, page }: GameHost): Promise<string[]> {
  const shot = (await canvas.screenshot()).toString("base64");
  return page.evaluate(async (base64) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], { type: "image/png" }));
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height), count: Record<string, number> = {};
    for (let at = 0; at < data.length; at += 4) {
      const [r, g, b] = [data[at]! > 120, data[at + 1]! > 120, data[at + 2]! > 120], low = Math.min(data[at]!, data[at + 1]!, data[at + 2]!) < 60;
      const name = !low ? "" : g && !r && !b ? "day" : b && !r && !g ? "night" : r && !g && !b ? "wood" : r && g ? "steel" : "";
      if (name) count[name] = (count[name] ?? 0) + 1;
    }
    return Object.keys(count).filter((name) => count[name]! > data.length / 400).sort();
  }, shot);
}

test("a script puts a cube on a Cube Texture Parameter and a picture on a Texture Parameter, never the other way round, in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const pane = createMeshComponent("pane", "box");
  pane.properties.materialGuid = GLASS;
  const found = await inEveryHost(page, {
    classes: { Setter: { guid: SETTER, graph: onEvent("flow.event.beginPlay", SET), dependencies: [DAY, NIGHT, STEEL] } },
    actors: [createActor("setter", "Setter", { classId: "Setter", components: [pane] })],
    scene: (scene) => {
      const camera = scene.actors.find(({ id }) => id === scene.settings.defaultCameraActorId)!;
      camera.transform = { ...identitySerializedTransform(), position: [0, 0, -150] };
    },
    files: async (versions) => {
      const files: Record<string, Uint8Array> = {}, document = glass();
      files["assets/Glass.hasset"] = await encodeAssetDocument({ guid: GLASS, type: "Material", name: "Glass", version: versions.currentVersion("Material"), payload: document as unknown as Record<string, unknown> }, { dependencies: [DAY, WOOD] });
      for (const [name, id, color] of [["Day", DAY, [0, 1, 0, 1]], ["Night", NIGHT, [0, 0, 1, 1]]] as const) {
        const [imported] = await importByExtension(`${name}.dds`, buildFloatDdsCubeFixture({ color }), { fileName: `${name}.dds`, existingGuids: new Set() });
        files[`assets/${name}.hasset`] = await encodeHasset({ header: { ...imported!, guid: id, ...collectAssetDependencyMetadata(imported!.type, imported!.payload), engineVersion: "0.0.0", mode: "thin" }, chunks: imported!.chunks });
      }
      for (const [name, id, color] of [["Wood", WOOD, [255, 0, 0, 255]], ["Steel", STEEL, [255, 255, 0, 255]]] as const) {
        const payload = { width: 1, height: 1, usage: "color", colorSpace: "srgb" };
        files[`assets/${name}.hasset`] = await encodeAssetDocument({ guid: id, type: "Texture", name, version: 1, payload }, { headerPayload: payload, extraChunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: encodeRgbaPng(1, 1, new Uint8Array(color)) }] });
      }
      return files;
    },
  }, async (host) => {
    await expect(host.said("found")).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => shown(host), { timeout: 30_000 }).toEqual(["night", "steel"]);
    return (await host.said("found").innerText()).split(/; /);
  });
  expect(found.Play).toEqual(["found: 1 3", "set: 2 3", 'The parameter "Sky" takes cube Textures only: 2 3', "set: 2 4", 'The parameter "Map" takes no cube Textures: 2 4']);
  expectAlike(found);
});
