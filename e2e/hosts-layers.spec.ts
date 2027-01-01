import { createHash } from "node:crypto";
import { expect, test, type Locator } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createDefaultSceneLayer, type SerializedGraph } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent, type GameHost, type TestGame } from "./four-hosts";

const HUD = "50000000-0000-4000-8000-000000000001";
/**
 * Each control is a Class of its own. The layer's canvas is as large as the design resolution: its middle is 0, 0 and
 * its bottom right corner 960, -540.
 */
const CONTROLS: Record<string, { y: number; classId: string; properties: Record<string, unknown> }> = {
  Start: { y: 400, classId: "2DButtonComponent", properties: { focusInitial: true } },
  Volume: { y: 250, classId: "2DSliderComponent", properties: { value: 0.5 } },
  Sound: { y: 100, classId: "2DCheckboxComponent", properties: { width: 80, checked: false } },
  Level: { y: -50, classId: "2DDropdownComponent", properties: { options: ["Easy", "Hard", "Mad"], selectedIndex: 0 } },
  Name: { y: -400, classId: "2DTextInputComponent", properties: { text: "Initial", maxLength: 12 } },
};
const part = ({ classId, properties }: (typeof CONTROLS)[string]) => ({ id: "control", classId, properties: { width: 400, height: 80, ...properties } });
const place = (x: number, y: number) => ({ position: [x, y, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });

/** A red bar; a 2D Texture with no Texture draws its Tint, 100 px wide and high at scale 1. */
const bar = (id: string, x: number, y: number, [anchorMinX, anchorMinY]: [number, number], [anchorMaxX, anchorMaxY]: [number, number]) => ({
  ...createActor(id, id, { classId: "SceneLayerActor", transform: { ...place(x, y), scale: [2, 0.5, 1] as [number, number, number] },
    components: [{ id: `${id}-texture`, classId: "2DTextureComponent", properties: { tint: [1, 0, 0, 1] } }] }),
  canvasSlot: { anchorMinX, anchorMinY, anchorMaxX, anchorMaxY },
});

/** One graph that runs `body` on each event. */
function onEvents(events: Record<string, string>): SerializedGraph {
  const parts = Object.entries(events).map(([event, body], index) => {
    const { nodes, edges } = onEvent(event, body), id = (name: string) => `${name}-${index}`;
    return { nodes: nodes.map((node) => ({ ...node, id: id(node.id) })), edges: edges.map((edge) => ({ ...edge, id: id(edge.id), source: id(edge.source), target: id(edge.target) })) };
  });
  return { nodes: parts.flatMap((part) => part.nodes), edges: parts.flatMap((part) => part.edges) };
}
/** Each tick says what every control holds. */
const READ = `
while (true) {
  const values = [];
  for (const id of ["Level", "Name", "Sound", "Volume"]) for (const actor of ctx.getAllActorsOfClass(id)) for (const key of ["value", "checked", "text", "selectedIndex"]) {
    const value = actor.components[0].getVariable(key);
    if (value !== undefined) values.push(id + "." + key + "=" + (typeof value === "number" ? Math.round(value * 100) / 100 : value));
  }
  say("values", values.join(" "));
  await ctx.delayOneTick();
}`;

async function drive(host: GameHost) {
  const { page, root, canvas, said } = host, log: string[] = [];
  const line = async (key: string, expected: string | RegExp) => {
    await expect(said(key)).toHaveText(typeof expected === "string" ? `${key}: ${expected}` : expected, { timeout: 30_000 });
    log.push(await said(key).innerText());
  };
  const at = async (x: number, y: number) => {
    const box = (await canvas.boundingBox())!, scale = Math.min(box.width / 1920, box.height / 1080);
    return { x: box.x + box.width / 2 + x * scale, y: box.y + box.height / 2 - y * scale };
  };
  const press = async (x: number, y: number) => { const point = await at(x, y); await page.mouse.click(point.x, point.y); };
  await line("values", /Name.text=Initial/);
  // Focus: the first one has it as the layer comes, the keys move it, and Enter clicks.
  await line("focus", "Start");
  await page.keyboard.press("ArrowDown", { delay: 60 });
  await line("focus", "Volume");
  await page.keyboard.press("ArrowRight", { delay: 60 });
  await line("values", /Volume.value=0\.5[1-9]/);
  await page.keyboard.press("Shift+Tab", { delay: 60 });
  await line("focus", "Start");
  await page.keyboard.press("Enter", { delay: 60 });
  await line("clicked", "Start 1");
  // The mouse: a click, a drag along the slider, the check box, the list and the text field.
  await press(0, 400);
  await line("clicked", "Start 2");
  const from = await at(0, 250), to = await at(100, 250);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await line("values", /Volume.value=0\.7\d*/);
  await press(0, 100);
  await line("values", /Sound.checked=true/);
  await press(0, -50);
  await press(0, -210);
  await line("values", /Level.selectedIndex=1/);
  await press(0, -400);
  const field = root.getByTestId("scene-layer-native-input");
  await expect(field).toHaveValue("Initial");
  await field.fill("Ada");
  await field.press("Enter");
  await line("values", /Name.text=Ada/);
  return log;
}

const game: TestGame = {
  classes: {
    ...Object.fromEntries(Object.entries(CONTROLS).map(([name, control], index) => [name, { guid: `30000000-0000-4000-8000-00000000001${index}`, parentClass: "SceneLayerActor", graph: {
      ...onEvents({ "flow.event.focusEnter": `say("focus", "${name}");`,
        ...(name === "Start" ? { "flow.event.onClick": `globalThis.__clicks = (globalThis.__clicks ?? 0) + 1; say("clicked", "Start " + globalThis.__clicks);` } : {}) }),
      components: [part(control)],
    } }])),
    Reader: { guid: "30000000-0000-4000-8000-000000000002", graph: onEvent("flow.event.beginPlay", READ) },
  },
  actors: [createActor("reader", "Reader", { classId: "Reader" })],
  scene: (scene) => { scene.settings.sceneLayers = [{ assetGuid: HUD, zOrder: 0, enabled: true }]; },
  files: async (versions) => {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      ...Object.entries(CONTROLS).map(([name, control]) => createActor(name.toLowerCase(), name, { classId: name, transform: place(0, control.y), components: [{ ...part(control), id: `${name.toLowerCase()}-control`, sourceId: "control" }] })),
      // Each keeps its distance from the edges of the screen, whatever its shape; the last one stretches across it.
      bar("top-left", -800, 480, [0, 0], [0, 0]), bar("bottom-right", 800, -480, [1, 1], [1, 1]), bar("across", 0, -520, [0, 1], [1, 1]),
    ];
    return { "assets/Hud.scenelayer.hasset": await encodeAssetDocument({ guid: HUD, type: "SceneLayer", name: "Hud", version: versions.currentVersion("SceneLayer"), payload: layer as unknown as Record<string, unknown> }) };
  },
};

test("Scene Layer controls take focus, keys, clicks, drags and text alike in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  expectAlike(await inEveryHost(page, game, drive));
});

/** The game's picture with nothing of the page over it. A Preview Build's is in a frame, which stays. */
const shot = (canvas: Locator) => canvas.screenshot({ style: "*:not(canvas):not(iframe):not(:has(canvas, iframe)) { visibility: hidden !important; transition: none !important; }" });

test("a Scene Layer looks the same at every window size in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const found = await inEveryHost(page, game, async ({ canvas, said }) => {
    await expect(said("values")).toHaveText(/Name.text=Initial/, { timeout: 30_000 });
    const looks: string[] = [];
    for (const [width, height] of [[1280, 720], [900, 900], [1400, 600]] as const) {
      await page.setViewportSize({ width, height });
      let last = "";
      // Two pictures in a row that are the same: the layer has settled in the new size.
      await expect.poll(async () => { const now = createHash("sha1").update(await shot(canvas)).digest("hex"), same = now === last; last = now; return same; }, { timeout: 30_000 }).toBe(true);
      looks.push(`${width}x${height} ${last}`);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    return looks;
  });
  expect(new Set(found.Play).size).toBe(3);
  expectAlike(found);
});
