import { describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, OVERLAY_SURFACE_SIZE, type SerializedSceneLayer } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";

type Assignment = Extract<CommandMessage, { type: "assignMesh" }>;
const FILL = { horizontalAlignment: "fill", verticalAlignment: "fill" } as const;

function layerOf(actors: SerializedSceneLayer["actors"]): SerializedSceneLayer {
  return { ...createDefaultSceneLayer(), actors };
}

/** A column that sizes its rows: a text and a Panel of their own actors, and a card holding an image and a caption of its own. */
const menu = () => layerOf([
  createActor("column", "Column", { classId: "SceneLayerActor", components: [
    { id: "column-box", classId: "2DVerticalBoxComponent", properties: { width: 300, height: 600, gap: 0 } }] }),
  createActor("title", "Title", { classId: "SceneLayerActor", parentId: "column", layoutSlot: { size: "fill", ...FILL }, components: [
    { id: "title-text", classId: "2DTextComponent", properties: { text: "Title", autoWrap: true } }] }),
  createActor("back", "Back", { classId: "SceneLayerActor", parentId: "column", layoutSlot: { size: "fill", ...FILL }, components: [
    { id: "back-panel", classId: "2DPanelComponent", properties: {} }] }),
  createActor("card", "Card", { classId: "SceneLayerActor", parentId: "column", layoutSlot: { size: "fill", ...FILL }, components: [
    { id: "card-box", classId: "2DVerticalBoxComponent", properties: { width: 100, height: 100, gap: 0 } },
    { id: "card-image", classId: "2DTextureComponent", parentId: "card-box", properties: { layoutSlot: { size: "fill", ...FILL } } },
    { id: "card-text", classId: "2DTextComponent", parentId: "card-box", properties: { text: "Card", autoWrap: true, layoutSlot: { size: "fill", ...FILL } } }] }),
]);

/**
 * Opens `layer` and returns what the renderer was sent. `"in steps"` spreads the opening over frames, as Play and
 * packaged games do; `onYield` runs between two steps.
 */
async function open(layer: SerializedSceneLayer, mode: "at once" | "in steps", onYield: (runtime: RuntimeDriver, sent: readonly CommandMessage[]) => void = () => {}) {
  const commands: CommandMessage[] = [];
  let opening = false;
  const runtime: RuntimeDriver = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer },
    ...(mode === "in steps" ? { cooperativeSceneLoading: { stepsPerYield: 1, yieldControl: async () => { if (opening) onYield(runtime, commands); } } } : {}),
    onCommand: (command) => commands.push(command) });
  await runtime.realizePlayWorld();
  runtime.start(); runtime.tick();
  opening = true;
  const live = runtime.createSceneLayer("menu")!;
  await vi.waitFor(() => expect(commands.some((command) => command.type === "sceneLayerRealized" && command.layerId === live.guid)).toBe(true));
  opening = false;
  runtime.tick(); runtime.tick();
  const assignments = (actorId: string) => commands.filter((command): command is Assignment => command.type === "assignMesh" && command.actorGuid === `${live.guid}:${actorId}`);
  const entry = (actorId: string, componentId: string) => commands.flatMap((command) => command.type === "sceneLayerLayout" ? command.entries : [])
    .filter((laid) => laid.actorId === `${live.guid}:${actorId}` && laid.componentId === componentId).at(-1)!;
  return { runtime, commands, live, assignments, entry };
}

describe("First send of a new Scene Layer's visuals", () => {
  it.each(["at once", "in steps"] as const)("sends each visual once, at the size and place its slot gives it (%s)", async (mode) => {
    const { runtime, assignments, entry } = await open(menu(), mode);
    try {
      // A second assignment of another size has the renderer build the visual again.
      expect(["column", "title", "back", "card"].map((id) => [id, assignments(id).length])).toEqual([["column", 1], ["title", 1], ["back", 1], ["card", 1]]);
      expect(assignments("title")[0]!.text2d).toMatchObject({ wrapWidth: 300, wrapHeight: 200 });
      expect(assignments("back")[0]!.overlayPanel).toMatchObject({ destWidth: 300 / OVERLAY_SURFACE_SIZE, destHeight: 200 / OVERLAY_SURFACE_SIZE });
      const [card] = assignments("card");
      expect(card!.parts!.find((part) => part.componentId === "card-text")!.text2d).toMatchObject({ wrapWidth: 300, wrapHeight: 100 });
      for (const part of card!.parts!) {
        const { transform } = entry("card", part.componentId);
        expect({ id: part.componentId, position: part.position, rotation: part.rotation, scale: part.scale }).toEqual({ id: part.componentId, ...transform });
      }
    } finally { runtime.stop(); }
  });

  it("sends each visual once while frames run between the steps of its opening", async () => {
    const { runtime, assignments } = await open(menu(), "in steps", (live) => live.tick());
    try {
      expect(["column", "title", "back", "card"].map((id) => [id, assignments(id).length])).toEqual([["column", 1], ["title", 1], ["back", 1], ["card", 1]]);
      expect(assignments("title")[0]!.text2d).toMatchObject({ wrapWidth: 300, wrapHeight: 200 });
    } finally { runtime.stop(); }
  });

  it("sends a visual again when a frame between the steps gives it another size after its first send", async () => {
    let grown = false;
    const { runtime, assignments } = await open(menu(), "in steps", (live, sent) => {
      if (grown || !sent.some((command) => command.type === "assignMesh" && command.actorGuid?.endsWith(":title"))) return;
      grown = true;
      live.getWorld().getActors().flatMap((actor) => actor.components).find((component) => component.guid === "column-box")!.setVariable("height", 900);
      live.tick();
    });
    try {
      expect(assignments("title").map((sent) => sent.text2d?.wrapHeight)).toEqual([200, 300]);
      expect(assignments("back").map((sent) => sent.overlayPanel?.destHeight)).toEqual([300 / OVERLAY_SURFACE_SIZE]);
    } finally { runtime.stop(); }
  });

  it("sends a control once too, with the one selection of its group", async () => {
    // Two Radio Buttons authored checked in one group: the first stays checked.
    const radio = (id: string) => createActor(id, id, { classId: "SceneLayerActor", parentId: "column", layoutSlot: { size: "fill", ...FILL }, components: [
      { id: `${id}-radio`, classId: "2DRadioButtonComponent", properties: { group: "difficulty", checked: true, width: 40, height: 40 } }] });
    const { runtime, assignments } = await open(layerOf([menu().actors[0]!, radio("easy"), radio("hard")]), "at once");
    try {
      const sent = (id: string) => assignments(id).map(({ parts }) => parts![0]!.uiControl!.properties);
      expect(sent("easy")).toEqual([expect.objectContaining({ checked: true, width: 300, height: 300 })]);
      expect(sent("hard")).toEqual([expect.objectContaining({ checked: false, width: 300, height: 300 })]);
    } finally { runtime.stop(); }
  });

  it("keeps the size a control is born with as its authored one", async () => {
    // Stored without a size: its first payload completes it, and the layout then sizes it.
    const slider = createActor("volume", "Volume", { classId: "SceneLayerActor", parentId: "column", layoutSlot: { size: "fill", ...FILL }, components: [
      { id: "volume-slider", classId: "2DSliderComponent", properties: {} }] });
    const { runtime } = await open(layerOf([menu().actors[0]!, slider]), "at once");
    try {
      const control = runtime.getWorld().getActors().flatMap((actor) => actor.components).find((component) => component.guid === "volume-slider")!;
      expect({ drawn: control.getVariable("width"), read: control.scriptVariable("width") }).toEqual({ drawn: 300, read: 400 });
    } finally { runtime.stop(); }
  });

  it("creates a Virtualized List's items when a frame ran before the layer's actors were there", async () => {
    // As Create Scene Layer from a graph does: the layer joins the World at once, its actors after the loading paint.
    const layer = layerOf([createActor("list", "List", { classId: "SceneLayerActor", components: [
      { id: "rows", classId: "2DVirtualizedListComponent", properties: { width: 400, height: 300, itemClassId: "Row", itemHeight: 40, itemCount: 3 } }] })]);
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer },
      cooperativeSceneLoading: true, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "row-class", classId: "Row", parentClassId: "SceneLayerActor", source: "", anchors: [], entryPoints: [],
        components: [{ id: "surface", classId: "2DMaterialComponent", properties: {} }] }]);
      await runtime.realizePlayWorld();
      runtime.start(); runtime.tick();
      const live = runtime.createSceneLayer("menu")!;
      runtime.tick();
      await vi.waitFor(() => expect(commands.some((command) => command.type === "sceneLayerRealized" && command.layerId === live.guid)).toBe(true));
      runtime.tick();
      expect(runtime.getWorld().getActors().filter((actor) => actor.classId === "Row").map((actor) => actor.getVariable("itemIndex"))).toEqual([0, 1, 2]);
    } finally { runtime.stop(); }
  });

  it("sends a visual under a component that draws nothing before it lays the layer out, as only its visuals carry that component's pose", async () => {
    const layer = menu();
    layer.actors.push(createActor("radio", "Radio", { classId: "SceneLayerActor", parentId: "column", layoutSlot: { size: "fill", ...FILL }, components: [
      { id: "radio-box", classId: "2DVerticalBoxComponent", properties: { width: 100, height: 100, gap: 0 } },
      { id: "radio-sound", classId: "AudioComponent", parentId: "radio-box", properties: {}, transform: { position: [10, 20, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } },
      { id: "radio-image", classId: "2DTextureComponent", parentId: "radio-sound", properties: {} }] }));
    const { runtime, assignments } = await open(layer, "at once");
    try {
      const image = assignments("radio")[0]!.parts!.find((part) => part.componentId === "radio-image")!;
      expect(image.parentTransforms!.map(({ position }) => position)).toEqual([{ x: 10, y: 20, z: 0 }]);
      expect(assignments("title").map((sent) => sent.text2d?.wrapHeight)).toEqual([0, 150]);
    } finally { runtime.stop(); }
  });

  it("keeps a 2D component stored as not visible hidden, as its layout sends nothing for it", async () => {
    const layer = menu();
    layer.actors.push(createActor("note", "Note", { classId: "SceneLayerActor", components: [{ id: "note-image", classId: "2DTextureComponent", properties: { visible: false } }] }));
    const { runtime, assignments } = await open(layer, "at once");
    try {
      expect(assignments("note").map((sent) => sent.hidden)).toEqual([true]);
    } finally { runtime.stop(); }
  });

  it("leaves an editor-only control as it is stored", async () => {
    const layer = menu();
    layer.actors.push(createActor("volume", "Volume", { classId: "SceneLayerActor", components: [{ id: "volume-slider", classId: "2DSliderComponent", properties: { editorOnly: true } }] }));
    const { runtime, assignments } = await open(layer, "at once");
    try {
      expect(assignments("title")).toHaveLength(1);
      expect(runtime.getWorld().getActors().flatMap((actor) => actor.components).find((component) => component.guid === "volume-slider")!.getVariable("min")).toBeUndefined();
    } finally { runtime.stop(); }
  });
});
