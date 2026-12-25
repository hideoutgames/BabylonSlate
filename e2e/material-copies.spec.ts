import { expect, test, type Page } from "@playwright/test";
import type { runMaterialCopiesProof } from "../apps/editor/src/testing/material-copies-proof";
import {
  createActor, createDefaultScene, createMeshComponent, MAIN_SCENE_FILE, type MaterialParameterValue,
} from "../packages/core/src/index.ts";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry, MATERIAL_PAYLOAD_VERSION } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { createDefaultMaterialDocument, type MaterialDocument } from "../packages/shader-graph/src/document";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { SOFTWARE_GL_ARGS } from "./software-gl";

// HAPTIC_RENDER_NATIVE_GPU=1 runs it on the machine's GPU outside CI: `--config playwright.perf.config.ts --project perf-gpu`.
if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI) test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proof = typeof runMaterialCopiesProof;

function watchForRenderErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) &&
      /shader|VALIDATE_STATUS|GL_INVALID|INVALID_OPERATION|ERROR: 0:|uniform buffer|context lost/i.test(message.text())) errors.push(message.text());
  });
  return errors;
}

/** Pixels that differ, and how many colours the first image has. */
function compare(a: number[], b: number[]): { differing: number; colors: number } {
  let differing = 0;
  const colors = new Set<number>();
  for (let at = 0; at < a.length; at += 4) {
    if (a[at] !== b[at] || a[at + 1] !== b[at + 1] || a[at + 2] !== b[at + 2] || a[at + 3] !== b[at + 3]) differing += 1;
    colors.add((a[at]! << 16) | (a[at + 1]! << 8) | a[at + 2]!);
  }
  return { differing, colors: colors.size };
}

test("copies of one Material draw what a whole build with their values does, through writes, freezing and release", async ({ page }) => {
  test.setTimeout(300_000);
  const errors = watchForRenderErrors(page);
  const run = async (reference: boolean) => {
    // A page of its own per run: nothing compiled in one is reused by the other.
    await page.goto("/?test=1&materialCopiesProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __materialCopiesProof?: unknown }).__materialCopiesProof === "function");
    return page.evaluate((value) => (window as unknown as { __materialCopiesProof: Proof }).__materialCopiesProof({ reference: value }), reference);
  };
  const copies = await run(false), whole = await run(true);
  expect(errors).toEqual([]);
  // The comparison holds two different paths: the remaining boxes' builds against two shared ones (and two stand-in sets).
  expect(copies.blocks).toBeLessThan(whole.blocks / 2);
  const stages = Object.keys(whole.images);
  expect(stages).toEqual(["first", "written", "frozen", "frozenWritten", "released"]);
  for (const stage of stages) {
    const { differing, colors } = compare(copies.images[stage]!, whole.images[stage]!);
    expect(colors, `${stage} is not blank`).toBeGreaterThan(64);
    expect(differing, stage).toBe(0);
  }
  // Each write shows, frozen or not; freezing alone changes nothing.
  expect(compare(whole.images.first!, whole.images.written!).differing).toBeGreaterThan(200);
  expect(compare(whole.images.written!, whole.images.frozen!).differing).toBe(0);
  expect(compare(whole.images.frozen!, whole.images.frozenWritten!).differing).toBeGreaterThan(200);
});

const PAINT = "00000000-0000-4000-8000-0000000001a0";
const guidOf = (index: number) => `00000000-0000-4000-8000-0000000001b${index}`;

/** Color × Tint, Roughness and Glow: a Color, a Float and a Vector3 parameter with these defaults. */
function paint(values: Record<string, MaterialParameterValue> = {}): MaterialDocument {
  const doc = createDefaultMaterialDocument("Paint");
  const parameter = (id: string, type: string, name: string, fallback: number[], pin: string, sourcePin: string) => {
    const own = values[name] as { value: number | number[] } | undefined;
    doc.nodes.push({ id, type, position: { x: 0, y: 200 }, properties: { name, value: own ? [own.value].flat() : fallback } });
    doc.edges = doc.edges.filter((edge) => edge.targetPinId !== pin);
    doc.edges.push({ id: `${id}-output`, sourceNodeId: id, sourcePinId: sourcePin, targetNodeId: "output", targetPinId: pin });
  };
  parameter("tint", "param.color", "Tint", [0.8, 0.8, 0.8, 1], "baseColor", "rgb");
  parameter("rough", "param.float", "Roughness", [0.6], "roughness", "out");
  parameter("glow", "param.vec3", "Glow", [0, 0, 0.02], "emissive", "out");
  return doc;
}

const BOXES: readonly Record<string, MaterialParameterValue>[] = [
  { Tint: { kind: "color", value: [0.9, 0.1, 0.1, 1] } },
  { Roughness: { kind: "float", value: 0.1 }, Tint: { kind: "color", value: [0.2, 0.8, 0.3, 1] } },
  { Glow: { kind: "vec3", value: [0.4, 0.1, 0.5] } },
];

/** Three boxes: with the values saved on their components over one Material, or each with a Material holding them. */
async function boxesProject(overridden: boolean): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const material = async (guid: string, name: string, doc: MaterialDocument) => {
    files.set(`assets/${name}.material.hasset`, await encodeAssetDocument({
      guid, type: "Material", name, version: MATERIAL_PAYLOAD_VERSION, payload: doc as unknown as Record<string, unknown>,
    }));
    return guid;
  };
  const dependencies = overridden ? [await material(PAINT, "Paint", paint())]
    : await Promise.all(BOXES.map((values, index) => material(guidOf(index), `Paint${index}`, paint(values))));
  const scene = createDefaultScene();
  scene.actors.push(...BOXES.map((parameters, index) => {
    const mesh = createMeshComponent(`mesh-${index}`, "box");
    mesh.properties.materialGuid = overridden ? PAINT : guidOf(index);
    if (overridden) mesh.materialInstance = { materialGuid: PAINT, parameters };
    const box = createActor(`box-${index}`, `Box ${index}`, { components: [mesh] });
    box.transform.position = [-200 + index * 200, 0, 0];
    return box;
  }));
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main",
    version: createDefaultMigrationRegistry().currentVersion("Scene"), payload: scene as unknown as Record<string, unknown>,
  }, { dependencies }));
  return files;
}

/** The canvas once two readings half a second apart agree. */
async function stillCanvas(page: Page, testId: string): Promise<number[]> {
  const read = () => page.getByTestId(testId).evaluate((node) => {
    const source = node as HTMLCanvasElement;
    const copy = document.createElement("canvas");
    copy.width = source.width;
    copy.height = source.height;
    const context = copy.getContext("2d")!;
    context.drawImage(source, 0, 0);
    return Array.from(context.getImageData(0, 0, copy.width, copy.height).data);
  });
  let last: number[] = [], current = await read();
  await expect.poll(async () => {
    await page.waitForTimeout(500);
    last = current;
    current = await read();
    const { differing, colors } = compare(last, current);
    return colors > 16 && differing === 0;
  }, { timeout: 60_000 }).toBe(true);
  return current;
}

test("actors overriding a Material's parameters look the same in the editor and in Play as with Materials of their own", async ({ browser }) => {
  test.setTimeout(300_000);
  const draw = async (overridden: boolean) => {
    const page = await browser.newPage();
    const errors = watchForRenderErrors(page);
    await openMinimalTestProject(page, await boxesProject(overridden));
    await openMainScene(page);
    const editor = await stillCanvas(page, "viewport-canvas");
    await clickPlayAndWaitForOverlay(page);
    await waitForPlayLoaded(page);
    const play = await stillCanvas(page, "play-canvas");
    expect(errors).toEqual([]);
    await page.close();
    return { editor, play };
  };
  const copies = await draw(true), whole = await draw(false);
  for (const host of ["editor", "play"] as const) {
    expect(copies[host].length, host).toBe(whole[host].length);
    expect(compare(copies[host], whole[host]).differing, host).toBe(0);
  }
});
