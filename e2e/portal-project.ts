import { expect, test, type Locator, type Page } from "@playwright/test";
import { decodeAssetDocument, encodeAssetDocument } from "../packages/assets/src/asset-document";
import { readHassetHeader } from "../packages/assets/src/hasset";
import { createDefaultMigrationRegistry, MATERIAL_PAYLOAD_VERSION } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import {
  createActor, createDefaultScene, createMeshComponent, eulerDegreesToQuaternion, identitySerializedTransform, MAIN_SCENE_FILE, parsePortalProperties,
  type SerializedActor, type SerializedScene,
} from "../packages/core/src/index";
import { createDefaultMaterialDocument } from "../packages/shader-graph/src/document";

export type Vec = [number, number, number];
export const COLORS = { Red: [1, 0, 0], Green: [0, 1, 0], Blue: [0, 0, 1], Grey: [0.35, 0.35, 0.35], White: [0.9, 0.9, 0.9], Magenta: [1, 0, 1] } as const;
export type ColorName = keyof typeof COLORS;
export const materialGuid = (color: ColorName) => `00000000-0000-4000-8000-00000000005${Object.keys(COLORS).indexOf(color)}`;

export const placed = (position: Vec, rotation: Vec = [0, 0, 0], scale: Vec = [1, 1, 1]) =>
  ({ ...identitySerializedTransform(), position, rotation: eulerDegreesToQuaternion(rotation), scale });

/** A cube of `size` centimetres (the built-in one is 150), unlit: the sun differs between turned places. */
export function cube(id: string, name: string, position: Vec, size: Vec, color: ColorName): SerializedActor {
  const mesh = createMeshComponent(`${id}-mesh`, "box");
  mesh.properties = { ...mesh.properties, materialGuid: materialGuid(color) };
  return createActor(id, name, { transform: placed(position, [0, 0, 0], size.map((value) => value / 150) as Vec), components: [mesh] });
}

export function portal(id: string, name: string, position: Vec, rotation: Vec, link: string | null, materialGuid: string | null = null): SerializedActor {
  const linkTo = link && { $sceneValue: "reference", actorId: link, componentId: `${link}-surface` };
  return createActor(id, name, {
    transform: placed(position, rotation),
    components: [{
      id: `${id}-surface`, classId: "PortalComponent", parentId: null, transform: identitySerializedTransform(),
      properties: { ...parsePortalProperties({ width: 300, height: 300, linkTo, materialGuid }) },
    }],
  });
}

export const GAUGE = "00000000-0000-4000-8000-000000000059";
/** The world height above which the Gauge cuts its opening away, in centimetres. */
export const CUT = 200;

/** A Portal Material to measure: open below `CUT`, and there green, with a linear Fresnel (1 - cosine) as its red. */
function gaugeMaterial() {
  const doc = createDefaultMaterialDocument("Gauge", "portal");
  const node = (id: string, type: string, properties: Record<string, unknown> = {}) => doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
  const wire = (from: string, out: string, to: string, into: string) =>
    doc.edges.push({ id: `${from}-${to}-${into}`, sourceNodeId: from, sourcePinId: out, targetNodeId: to, targetPinId: into });
  node("world", "input.worldPosition");
  node("axes", "vector.split");
  node("below", "math.subtract", { "default:a": [CUT + doc.alphaCutoff] });
  node("fresnel", "shading.fresnel", { "default:exponent": [1], "default:baseReflectFraction": [0] });
  node("light", "vector.combine", { "default:y": [1] });
  wire("world", "position", "axes", "value");
  wire("axes", "y", "below", "b");
  wire("below", "out", "output", "mask");
  wire("fresnel", "out", "light", "x");
  wire("light", "xyz", "output", "emissive");
  return doc;
}

/** The Materials of `COLORS`, unlit, and the gauge, by path. */
export async function colorFiles(): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  files.set("assets/Gauge.material.hasset", await encodeAssetDocument({
    guid: GAUGE, type: "Material", name: "Gauge", version: MATERIAL_PAYLOAD_VERSION, payload: gaugeMaterial() as unknown as Record<string, unknown>,
  }));
  for (const [name, value] of Object.entries(COLORS)) {
    const material = createDefaultMaterialDocument(name);
    material.shadingModel = "unlit";
    material.nodes.find((node) => node.id === "baseColor")!.properties.value = [...value];
    files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({
      guid: materialGuid(name as ColorName), type: "Material", name, version: MATERIAL_PAYLOAD_VERSION, payload: material as unknown as Record<string, unknown>,
    }));
  }
  return files;
}

export async function projectWith(actors: (camera: SerializedActor) => SerializedActor[]): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  for (const [path, bytes] of await colorFiles()) files.set(path, bytes);
  const sceneFile = files.get(MAIN_SCENE_FILE)!;
  const decoded = await decodeAssetDocument(sceneFile);
  const scene = decoded.payload as unknown as SerializedScene;
  scene.actors = actors(scene.actors.find((actor) => actor.id === scene.settings.defaultCameraActorId)!);
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument(
    { ...decoded, payload: scene as unknown as Record<string, unknown> },
    { dependencies: [...readHassetHeader(sceneFile).dependencies, GAUGE, ...Object.keys(COLORS).map((name) => materialGuid(name as ColorName))] },
  ));
  return files;
}

/** The canvas as 48 × 32 blocks of average colour. */
export async function blocks(canvas: Locator): Promise<number[]> {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    // Read a copy: reading the view canvas itself would change how the browser backs it.
    const copy = document.createElement("canvas");
    copy.width = 48;
    copy.height = 32;
    const ctx = copy.getContext("2d", { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(node, 0, 0, 48, 32);
    return [...ctx.getImageData(0, 0, 48, 32).data];
  });
}

/** How many of the canvas's own pixels are magenta. */
export async function magentaPixels(canvas: Locator): Promise<number> {
  return canvas.evaluate((node: HTMLCanvasElement) => {
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const ctx = copy.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(node, 0, 0);
    const { data } = ctx.getImageData(0, 0, node.width, node.height);
    let count = 0;
    for (let at = 0; at < data.length; at += 4) if (data[at]! > 150 && data[at + 1]! < 90 && data[at + 2]! > 150) count++;
    return count;
  });
}

/** A block a little up and left of the middle, clear of the selection's gizmo. */
export async function sample(canvas: Locator): Promise<Vec> {
  const all = await blocks(canvas), at = (11 * 48 + 19) * 4;
  return [all[at]!, all[at + 1]!, all[at + 2]!];
}

/** What shows through the opening: a primary colour, or none of them (black, grey). */
export async function expectThrough(canvas: Locator, color: "Red" | "Green" | "Blue" | null, name: string): Promise<void> {
  try {
    await expect.poll(async () => {
      const [r, g, b] = await sample(canvas);
      return r > 120 && g < 90 && b < 90 ? "Red" : g > 120 && r < 90 && b < 90 ? "Green" : b > 120 && r < 90 && g < 90 ? "Blue" : null;
    }, { timeout: 30_000 }).toBe(color);
  } finally {
    await canvas.screenshot({ path: test.info().outputPath(`${name}.png`) });
  }
}

export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) && /shader|VALIDATE_STATUS|ERROR: 0:|GL_INVALID|INVALID_OPERATION|feedback loop|outlived/i.test(message.text())) errors.push(message.text());
  });
  return errors;
}

/** Adds a Scene with `actors`, which the main Scene depends on. */
export async function addScene(files: Map<string, Uint8Array>, guid: string, name: string, actors: SerializedActor[]): Promise<void> {
  const scene = Object.assign(createDefaultScene(), { name, actors });
  scene.settings.defaultCameraActorId = null;
  files.set(`assets/${name}.scene.hasset`, await encodeAssetDocument({
    guid, type: "Scene", name, version: createDefaultMigrationRegistry().currentVersion("Scene"), payload: scene as unknown as Record<string, unknown>,
  }, { dependencies: Object.keys(COLORS).map((color) => materialGuid(color as ColorName)) }));
  const main = files.get(MAIN_SCENE_FILE)!;
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument(await decodeAssetDocument(main), { dependencies: [...readHassetHeader(main).dependencies, guid] }));
}

/** Opens the Link to picker of the actor `id`'s Portal in the Inspector and takes `option`. */
export async function linkPortal(page: Page, id: string, option: RegExp): Promise<void> {
  await page.getByTestId(`tree-row-actor:${id}`).click();
  await page.getByRole("button", { name: /^Link to/ }).or(page.getByTestId(`property-component-${id}-surface-linkTo`)).first().click();
  const picker = page.getByTestId("details-portal-link-picker");
  await picker.getByRole("option", { name: option }).click();
  await expect(picker).toBeHidden();
}
