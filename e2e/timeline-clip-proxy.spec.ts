import { expect, test, type Page } from "@playwright/test";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { classHeaderMeta } from "../packages/core/src/index.ts";
import { createDefaultSpritePayload } from "../packages/assets/src/sprite-payload";
import { createDefaultTilesetPayload } from "../packages/assets/src/tileset-payload";
import { encodeRgbaPng } from "../packages/render/src/png-encode";
import { createDefaultTimelineClipAsset, timelineClipAssetSummaries } from "../packages/core/src/timeline-clip-assets";
import { canvasInk } from "./canvas-pixels";
import { openMinimalTestProject } from "./minimal-project";
import { openAssetFromBrowser, waitForEditorInteractive } from "./open-test-project";

type Box = { center: number[]; size: number[] };
type ClipPreviewTest = {
  proxyPositions(): Record<string, { root: number[] | null; visual: number[] | null }>;
  setPlayhead(time: number): void;
  nudgeProxy(actorId: string, dx: number, dy: number, dz: number, scale?: number): boolean;
  overlayBox(): Box | null;
  proxyBounds(actorId: string): Box | null;
};
const host = "__hapticClipPreviewTest";
/** Where a proxy's mesh stands in the clip asset Viewport, rounded. */
const positionOf = (page: Page, actorId: string) => page.evaluate(({ host, actorId }) => {
  const root = (globalThis as unknown as Record<string, ClipPreviewTest | undefined>)[host]?.proxyPositions()[actorId]?.root;
  return root ? root.map((value) => Math.round(value * 100) / 100 + 0) : null;
}, { host, actorId });
const setPlayhead = (page: Page, time: number) => page.evaluate(({ host, time }) =>
  (globalThis as unknown as Record<string, ClipPreviewTest>)[host]!.setPlayhead(time), { host, time });
const nudge = (page: Page, actorId: string, delta: [number, number, number], scale = 1) => page.evaluate(({ host, actorId, delta, scale }) =>
  (globalThis as unknown as Record<string, ClipPreviewTest>)[host]!.nudgeProxy(actorId, ...delta, scale), { host, actorId, delta, scale });
const rounded = (box: Box | null) => box && { center: box.center.map((value) => Math.round(value * 100) / 100 + 0), size: box.size.map((value) => Math.round(value * 100) / 100 + 0) };
/** The 2D transform box and the proxy it frames, rounded. */
const framing = (page: Page, actorId: string) => page.evaluate(({ host, actorId }) => {
  const test = (globalThis as unknown as Record<string, ClipPreviewTest | undefined>)[host];
  return { box: test?.overlayBox() ?? null, bounds: test?.proxyBounds(actorId) ?? null };
}, { host, actorId }).then(({ box, bounds }) => ({ box: rounded(box), bounds: rounded(bounds) }));
const expectAt = (page: Page, actorId: string, position: number[]) =>
  expect.poll(() => positionOf(page, actorId), { timeout: 10_000 }).toEqual(position);

async function chooseRepresentation(page: Page, label: string) {
  await page.getByTestId("timeline-clip-inspector-preview").getByRole("combobox", { name: "Representation" }).click();
  await page.getByRole("option", { name: label }).click();
}

async function clipProjectFiles() {
  const files = await minimalProjectFiles();
  files.set("assets/Story.timeline.hasset", await encodeAssetDocument({ guid: "story-guid", type: "Timeline", name: "Story", version: 1, payload: { description: "" } }));
  const key = (id: string, Time: number, Value: unknown) => ({ id, Time, Value, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 });
  const payload = {
    ...createDefaultTimelineClipAsset("story-guid"),
    length: 2,
    proxies: [
      // Door rises 2 m over the clip, Relative to its preview placement at (300, 0, 0).
      { id: "door", name: "Door", represents: "actor", classId: "Actor", tracks: [
        { id: "loc", target: { kind: "transform", property: "location" }, valueType: "vec3", keys: [key("a", 0, { x: 0, y: 0, z: 0 }), key("b", 2, { x: 0, y: 200, z: 0 })] },
      ] },
      // Lamp has no tracks.
      { id: "lamp", name: "Lamp", represents: "actor", classId: "Actor", tracks: [] },
    ],
    editorPreview: { proxies: {
      door: { color: "#f97316", representation: "shape", location: [300, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], previewAs: "relative" },
      lamp: { color: "#22d3ee", representation: "shape", location: [-300, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], previewAs: "relative" },
    } },
  };
  files.set("assets/Swing.timelineclip3d.hasset", await encodeAssetDocument(
    { guid: "swing-guid", type: "TimelineClip3D", name: "Swing", version: 1, payload: payload as unknown as Record<string, unknown> },
    { headerMeta: timelineClipAssetSummaries(payload as never, "") },
  ));
  return files;
}

async function clip2DProjectFiles() {
  const files = await minimalProjectFiles();
  files.set("assets/Story.timeline.hasset", await encodeAssetDocument({ guid: "story-guid", type: "Timeline", name: "Story", version: 1, payload: { description: "" } }));
  // A 64 x 32 pixel Texture: 64 x 32 units.
  const texture = { width: 64, height: 32, usage: "color", colorSpace: "srgb" };
  const rgba = new Uint8Array(64 * 32 * 4);
  for (let index = 0; index < rgba.length; index += 4) rgba.set([220, 64, 90, 255], index);
  files.set("assets/Sprite.hasset", await encodeAssetDocument({ guid: "sprite-tex", name: "Sprite", type: "Texture", version: 1, payload: texture }, {
    headerPayload: texture, extraChunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: await encodeRgbaPng(64, 32, rgba) }],
  }));
  const payload = {
    ...createDefaultTimelineClipAsset("story-guid"),
    length: 2,
    proxies: [
      { id: "badge", name: "Badge", represents: "actor", classId: "Actor", tracks: [] },
      { id: "chip", name: "Chip With A Name Long Enough to Fill The Proxies Window", represents: "actor", classId: "Actor", tracks: [] },
    ],
    editorPreview: { proxies: {
      badge: { color: "#f97316", representation: "shape", location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], previewAs: "relative" },
      chip: { color: "#22d3ee", representation: "shape", location: [-200, -100, 0], rotation: [0, 0, 0], scale: [1, 1, 1], previewAs: "relative" },
    } },
  };
  files.set("assets/Pulse.timelineclip2d.hasset", await encodeAssetDocument(
    { guid: "pulse-guid", type: "TimelineClip2D", name: "Pulse", version: 1, payload: payload as unknown as Record<string, unknown> },
    { headerMeta: timelineClipAssetSummaries(payload as never, "") },
  ));
  return files;
}

/** A 2D clip whose two proxies show as their Classes: Hero, a 64 x 32 red Sprite, and Level, a Tilemap of 4 x 4 green 16 px tiles. */
async function classLookProjectFiles() {
  const files = await minimalProjectFiles();
  files.set("assets/Story.timeline.hasset", await encodeAssetDocument({ guid: "story-guid", type: "Timeline", name: "Story", version: 1, payload: { description: "" } }));
  const solidTexture = async (guid: string, name: string, width: number, height: number, colour: [number, number, number]) => {
    const texture = { width, height, usage: "pixelArt", downsample: 1 };
    const rgba = new Uint8Array(width * height * 4);
    for (let index = 0; index < rgba.length; index += 4) rgba.set([...colour, 255], index);
    files.set(`assets/${name}.hasset`, await encodeAssetDocument({ guid, name, type: "Texture", version: 1, payload: texture }, {
      headerPayload: texture, extraChunks: [{ id: "pixels", kind: "pixels", mime: "image/png", data: await encodeRgbaPng(width, height, rgba) }],
    }));
  };
  await solidTexture("hero-sheet", "HeroSheet", 64, 32, [255, 0, 0]);
  await solidTexture("ground-sheet", "GroundSheet", 16, 16, [0, 255, 0]);
  files.set("assets/HeroSprite.sprite.hasset", await encodeAssetDocument({ guid: "hero-sprite", type: "Sprite", name: "HeroSprite", version: 1,
    payload: { ...createDefaultSpritePayload(), textureGuid: "hero-sheet" } as unknown as Record<string, unknown> }, { dependencies: ["hero-sheet"] }));
  files.set("assets/Ground.tileset.hasset", await encodeAssetDocument({ guid: "ground", type: "Tileset", name: "Ground", version: 1,
    payload: { ...createDefaultTilesetPayload(), textureGuid: "ground-sheet", atlasWidth: 16, atlasHeight: 16, tileWidth: 16, tileHeight: 16 } }, { dependencies: ["ground-sheet"] }));
  files.set("assets/LevelMap.tilemap.hasset", await encodeAssetDocument({ guid: "level-map", type: "Tilemap", name: "LevelMap", version: 1, payload: {
    tilesets: [{ guid: "ground", firstGid: 1, tileCount: 1 }], tileWidth: 16, tileHeight: 16, chunkSize: 4, width: 4, height: 4,
    layers: [{ id: "ground", name: "Ground", visible: true, collision: false, sortingLayer: "Default", orderInLayer: 0, parallax: { x: 1, y: 1 },
      chunks: [{ cx: 0, cy: 0, tiles: new Array(16).fill(1) }] }],
  } }, { dependencies: ["ground"] }));
  for (const [name, classId, assetGuid] of [["Hero", "SpriteComponent", "hero-sprite"], ["Level", "TilemapComponent", "level-map"]] as const) {
    const graph = { nodes: [], edges: [], members: [], components: [{ id: "visual", classId, properties: { assetGuid } }] };
    // The clip editor reads a Class's components from its header, as the editor saves it.
    files.set(`assets/${name}.class.hasset`, await encodeAssetDocument({ guid: `${name}-class`, type: "Class", name, version: 1, payload: graph },
      { parentClass: "SceneLayerActor", dependencies: [assetGuid], headerMeta: classHeaderMeta(graph) as unknown as Record<string, unknown> }));
  }
  const shown = { color: "#f97316", representation: "class", rotation: [0, 0, 0], previewAs: "relative" };
  const payload = {
    ...createDefaultTimelineClipAsset("story-guid"),
    length: 2,
    proxies: [
      { id: "hero", name: "Hero", represents: "actor", classId: "Hero", tracks: [] },
      { id: "level", name: "Level", represents: "actor", classId: "Level", tracks: [] },
    ],
    editorPreview: { proxies: { hero: { ...shown, location: [-450, 0, 0], scale: [10, 10, 1] }, level: { ...shown, location: [100, -250, 0], scale: [8, 8, 1] } } },
  };
  files.set("assets/Looks.timelineclip2d.hasset", await encodeAssetDocument(
    { guid: "looks-guid", type: "TimelineClip2D", name: "Looks", version: 1, payload: payload as unknown as Record<string, unknown> },
    { headerMeta: timelineClipAssetSummaries(payload as never, "") },
  ));
  return files;
}

test.describe("Timeline Clip asset proxies", () => {
  test("draw the Sprite and the Tilemap of the Classes they show as", async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await openMinimalTestProject(page, await classLookProjectFiles());
    await waitForEditorInteractive(page);
    await openAssetFromBrowser(page, "assets/Looks.timelineclip2d.hasset");
    const canvas = page.getByTestId("timeline-clip-preview-canvas");
    await expect(canvas).toBeVisible();
    /** The shares of the preview's pixels that are the Sprite's red and the tiles' green. */
    const drawn = async () => {
      const whole = { left: 0, top: 0, right: 1, bottom: 1 };
      const [red, green] = [await canvasInk(canvas, whole, [255, 0, 0], 40), await canvasInk(canvas, whole, [0, 255, 0], 40)];
      return { sprite: red.ink / red.pixels > 0.01, tilemap: green.ink / green.pixels > 0.01 };
    };
    await expect.poll(drawn, { timeout: 30_000 }).toEqual({ sprite: true, tilemap: true });
    // The Sprite draws one unit per texel, times the preview Scale.
    await expect.poll(() => framing(page, "hero").then(({ bounds }) => bounds), { timeout: 10_000 }).toEqual({ center: [-450, 0], size: [640, 320] });
    await page.screenshot({ path: testInfo.outputPath("class-looks.png") });
  });

  test("follow the clip in every representation, and stay where the gizmo drops them", async ({ page }) => {
    test.setTimeout(180_000);
    await openMinimalTestProject(page, await clipProjectFiles());
    await waitForEditorInteractive(page);
    await openAssetFromBrowser(page, "assets/Swing.timelineclip3d.hasset");
    await expect(page.getByTestId("timeline-clip-preview-canvas")).toBeVisible();
    // A 3D clip has Drag Select in the toolbar for marquee selection.
    await expect(page.getByTestId("timeline-clip-viewport-drag-select")).toBeVisible();
    await expectAt(page, "door", [300, 0, 0]);
    await setPlayhead(page, 1);
    await expectAt(page, "door", [300, 100, 0]);

    // Another representation draws the proxy where the clip puts it.
    await page.getByTestId("timeline-proxies-list").getByText("Door").click();
    for (const label of ["Class", "Model", "Shape"]) {
      await chooseRepresentation(page, label);
      await expectAt(page, "door", [300, 100, 0]);
      await setPlayhead(page, 1.5);
      await expectAt(page, "door", [300, 150, 0]);
      await setPlayhead(page, 1);
      await expectAt(page, "door", [300, 100, 0]);
    }

    // A proxy without tracks: the drop moves its preview placement, kept across the playhead and a representation change.
    expect(await nudge(page, "lamp", [0, 0, 200])).toBe(true);
    await expectAt(page, "lamp", [-300, 0, 200]);
    await setPlayhead(page, 0);
    await expectAt(page, "lamp", [-300, 0, 200]);
    await page.getByTestId("timeline-proxies-list").getByText("Lamp").click();
    await chooseRepresentation(page, "Class");
    await expectAt(page, "lamp", [-300, 0, 200]);

    // With Auto Key, a drop on the tracked Location keys it at the playhead; the rest of the clip is unchanged.
    await page.getByTestId("timeline-auto-key").click();
    await setPlayhead(page, 1);
    await expectAt(page, "door", [300, 100, 0]);
    expect(await nudge(page, "door", [100, 0, 0])).toBe(true);
    await expectAt(page, "door", [400, 100, 0]);
    await setPlayhead(page, 0);
    await expectAt(page, "door", [300, 0, 0]);
    await setPlayhead(page, 1);
    await expectAt(page, "door", [400, 100, 0]);

  });

  test("keep their place, size and picked Texture across representations, and the 2D box frames a loaded Texture", async ({ page }) => {
    test.setTimeout(180_000);
    await openMinimalTestProject(page, await clip2DProjectFiles());
    await waitForEditorInteractive(page);
    await openAssetFromBrowser(page, "assets/Pulse.timelineclip2d.hasset");
    await expect(page.getByTestId("timeline-clip-preview-canvas")).toBeVisible();
    await expectAt(page, "badge", [0, 0, 0]);
    await page.getByTestId("timeline-proxies-list").getByText("Badge").click();

    // Moved and doubled without tracks: the preview placement holds both.
    expect(await nudge(page, "badge", [200, 100, 0], 2)).toBe(true);
    const doubled = { box: { center: [200, 100], size: [200, 200] }, bounds: { center: [200, 100], size: [200, 200] } };
    await expect.poll(() => framing(page, "badge"), { timeout: 10_000 }).toEqual(doubled);
    await expect(page.getByTestId("timeline-clip-inspector-preview").getByLabel("Scale X")).toHaveValue("2");

    // The Texture draws at its size times the placement's Scale; the box follows it as it loads.
    await chooseRepresentation(page, "Texture");
    await page.getByTestId("timeline-clip-inspector-preview").getByTestId("property-timeline-proxy-asset").click();
    await page.getByTestId("asset-picker").getByTestId("search-item-sprite-tex").click();
    const textured = { box: { center: [200, 100], size: [128, 64] }, bounds: { center: [200, 100], size: [128, 64] } };
    await expect.poll(() => framing(page, "badge"), { timeout: 20_000 }).toEqual(textured);

    await chooseRepresentation(page, "Shape");
    await expect.poll(() => framing(page, "badge"), { timeout: 10_000 }).toEqual(doubled);
    // Back to Texture: the one picked before draws again.
    await chooseRepresentation(page, "Texture");
    await expect(page.getByTestId("timeline-clip-inspector-preview").getByTestId("property-timeline-proxy-asset")).toContainText("Sprite");
    await expect.poll(() => framing(page, "badge"), { timeout: 20_000 }).toEqual(textured);
  });

  test("select several in a 2D clip by holding, then dragging a marquee over them", async ({ page }) => {
    test.setTimeout(180_000);
    await openMinimalTestProject(page, await clip2DProjectFiles());
    await waitForEditorInteractive(page);
    await openAssetFromBrowser(page, "assets/Pulse.timelineclip2d.hasset");
    const canvas = page.getByTestId("timeline-clip-preview-canvas");
    await expect(canvas).toBeVisible();
    await expectAt(page, "badge", [0, 0, 0]);
    await expectAt(page, "chip", [-200, -100, 0]);
    // A long name shortens; its delete button stays in the Proxies window.
    const panel = (await page.getByTestId("timeline-clip-proxies-panel").boundingBox())!;
    const remove = (await page.getByTestId("timeline-proxy-delete-chip").boundingBox())!;
    expect(remove.x + remove.width).toBeLessThanOrEqual(panel.x + panel.width);
    const box = (await canvas.boundingBox())!;
    // From the empty corner right of the tool rail: a hold arms the marquee, which the drag draws over both proxies.
    await page.mouse.move(box.x + 60, box.y + 60);
    await page.mouse.down();
    await page.waitForTimeout(500);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 });
    await expect(page.getByTestId("timeline-clip-viewport-marquee")).toBeVisible();
    await page.mouse.move(box.x + box.width - 12, box.y + box.height - 12, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByTestId("timeline-clip-viewport-marquee")).toHaveCount(0);
    const list = page.getByTestId("timeline-proxies-list");
    await expect(list.getByTestId("tree-row-badge")).toHaveAttribute("aria-selected", "true");
    await expect(list.getByTestId("tree-row-chip")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("timeline-clip-inspector-no-proxy")).toContainText("2 Proxies Selected");
  });
});
