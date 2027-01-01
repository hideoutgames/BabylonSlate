import { describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, type SerializedActor } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { createInProcessRuntime } from "./driver";
import { createObjectMembers } from "./script-object-members";
import type { ScriptHostServices } from "./script-host-services";

/** A layer: a Vertical Box holding three 100-pixel-high Materials; a panel parent with a button child; a button beside it. */
function layer(states: { middle?: string; parent?: string } = {}) {
  const document = createDefaultSceneLayer();
  const visual = (id: string, parentId: string, extra: Partial<SerializedActor> = {}) =>
    ({ ...createActor(id, id, { classId: "SceneLayerActor", parentId, components: [{ id: `${id}-visual`, classId: "2DMaterialComponent", properties: {} }] }), ...extra });
  document.actors = [
    createActor("column", "Column", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: { width: 400, heightMode: "content" } }] }),
    visual("a", "column"),
    visual("b", "column", states.middle ? { visibility: states.middle as SerializedActor["visibility"] } : {}),
    visual("c", "column"),
    { ...createActor("parent", "Parent", { classId: "SceneLayerActor", transform: { position: [500, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 1] },
      components: [{ id: "parent-panel", classId: "2DPanelComponent", properties: {} }, { id: "parent-hit", classId: "2DButtonComponent", properties: {} }] }),
    ...(states.parent ? { visibility: states.parent as SerializedActor["visibility"] } : {}) },
    createActor("child", "Child", { classId: "SceneLayerActor", parentId: "parent",
      components: [{ id: "child-panel", classId: "2DPanelComponent", properties: { layoutContainer: { paddingLeft: 20, paddingRight: 20, paddingTop: 20, paddingBottom: 20 } } },
        { id: "child-hit", classId: "2DButtonComponent", properties: {} }] }),
  ];
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: document }, onCommand: (command) => commands.push(command) });
  runtime.realizePlayWorld();
  const live = runtime.createSceneLayer("hud")!;
  runtime.start(); runtime.tick();
  const actor = (id: string) => runtime.getWorld().findActor(`${live.guid}:${id}`)!;
  const entry = (id: string, componentId: string) => commands.flatMap((command) => command.type === "sceneLayerLayout" ? command.entries : [])
    .filter((item) => item.actorId === `${live.guid}:${id}` && item.componentId === componentId).at(-1)!;
  /** The Hit Test the actor's visuals were last sent with. */
  const hitTest = (id: string) => commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> =>
    command.type === "assignMesh" && command.actorGuid === `${live.guid}:${id}`).at(-1)?.hitTest;
  return { runtime, actor, entry, hitTest };
}

describe("Scene Layer Visibility in Play", () => {
  it("lets Hidden keep its cell and Collapsed free it, and draws neither", () => {
    // The 300-high column puts c at -100; Collapsed b leaves it 200 high, c at -50.
    for (const [middle, cY] of [[undefined, -100], ["hidden", -100], ["collapsed", -50]] as const) {
      const { runtime, actor, entry } = layer({ middle });
      try {
        expect(entry("c", "c-visual").rect.y).toBeCloseTo(cY, 6);
        expect(actor("b").getVariable("visible")).toBe(middle === undefined);
      } finally { runtime.stop(); }
    }
  });

  it("hides what a Hidden or Collapsed actor holds, and shows it again when it is Visible", () => {
    const { runtime, actor } = layer({ parent: "hidden" });
    try {
      expect([actor("parent").getVariable("visible"), actor("child").getVariable("visible")]).toEqual([false, false]);
      actor("parent").setVariable("visibility", undefined);
      runtime.tick();
      expect([actor("parent").getVariable("visible"), actor("child").getVariable("visible")]).toEqual([true, true]);
    } finally { runtime.stop(); }
  });

  it("takes a tap on each visual of an actor without a button by that visual's own Hit Test", async () => {
    const document = createDefaultSceneLayer(), commands: CommandMessage[] = [];
    document.actors = [createActor("card", "Card", { classId: "Card", components: [
      { id: "back", classId: "2DPanelComponent", properties: {} },
      { id: "photo", classId: "2DTextureComponent", properties: { hitTest: "block" } },
      { id: "label", classId: "2DTextComponent", properties: { text: "Hi", hitTest: "passThrough" } },
      { id: "volume", classId: "2DSliderComponent", properties: {} },
    ] })];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: document }, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([{ assetGuid: "card-class", classId: "Card", parentClassId: "SceneLayerActor", anchors: [], entryPoints: [{ name: "Pass", event: "Pass", isAsync: false }],
        source: 'export function Pass(ctx) { ctx.setVariableOn(ctx.getComponentById(ctx.self, "photo"), "hitTest", "ignore"); }' }]);
      runtime.realizePlayWorld();
      const live = runtime.createSceneLayer("hud")!, card = () => runtime.getWorld().findActor(`${live.guid}:card`)!;
      runtime.start(); runtime.tick();
      const picks = () => {
        const sent = commands.filter((command): command is Extract<CommandMessage, { type: "assignMesh" }> => command.type === "assignMesh" && command.actorGuid === card().guid).at(-1)!;
        return sent.parts!.map((part) => `${part.componentId} ${part.pick?.hitTest ?? sent.hitTest}`);
      };
      expect(picks()).toEqual(["back ignore", "photo block", "label passThrough", "volume block"]);
      // From a script too, for one that is not the first.
      runtime.invokeScriptEvent("Card", "Pass", card());
      runtime.tick();
      expect(picks()).toEqual(["back ignore", "photo ignore", "label passThrough", "volume block"]);
    } finally { runtime.stop(); }
  });

  it("asks for an actor's children no oftener for each visual it draws", async () => {
    const reads: number[] = [];
    for (const visuals of [2, 12]) {
      const document = createDefaultSceneLayer();
      document.actors = [createActor("card", "Card", { classId: "Card", components: Array.from({ length: visuals }, (_, index) => ({ id: `text-${index}`, classId: "2DTextComponent", properties: { text: "Hi" } })) }),
        createActor("row", "Row", { classId: "SceneLayerActor", parentId: "card", components: [{ id: "label", classId: "2DTextComponent", properties: { text: "Row" } }] })];
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: document } });
      try {
        await runtime.loadScripts([{ assetGuid: "card-class", classId: "Card", parentClassId: "SceneLayerActor", anchors: [], entryPoints: [{ name: "Block", event: "Block", isAsync: false }],
          source: 'export function Block(ctx) { ctx.setVariableOn(ctx.getComponentById(ctx.self, "text-1"), "hitTest", "block"); }' }]);
        runtime.realizePlayWorld();
        const live = runtime.createSceneLayer("hud")!, world = runtime.getWorld(), card = world.findActor(`${live.guid}:card`)!;
        runtime.start(); runtime.tick();
        const children = vi.spyOn(world, "getChildren");
        runtime.invokeScriptEvent("Card", "Block", card);
        runtime.tick();
        reads.push(children.mock.calls.filter(([guid]) => guid === card.guid).length);
        children.mockRestore();
      } finally { runtime.stop(); }
    }
    expect(reads[0]).toBeGreaterThan(0);
    expect(reads[1]).toBe(reads[0]);
  });

  it("lets a Not Hit-Testable actor's picks fall through as Ignore: with its children, or its own visuals only", () => {
    const shown = layer();
    try { expect([shown.hitTest("parent"), shown.hitTest("child")]).toEqual(["block", "block"]); } finally { shown.runtime.stop(); }
    const all = layer({ parent: "hitTestInvisible" });
    try { expect([all.hitTest("parent"), all.hitTest("child")]).toEqual(["ignore", "ignore"]); } finally { all.runtime.stop(); }
    const self = layer({ parent: "selfHitTestInvisible" });
    try {
      expect([self.hitTest("parent"), self.hitTest("child")]).toEqual(["ignore", "block"]);
      // A script making it Visible again sends its visuals with their Hit Test.
      self.actor("parent").setVariable("visibility", undefined);
      self.runtime.tick();
      expect(self.hitTest("parent")).toBe("block");
    } finally { self.runtime.stop(); }
  });

  it("keeps focus navigation off Not Hit-Testable buttons and what a Self and All Children one holds", () => {
    const focusable = (parent?: string) => {
      const { runtime, actor } = layer({ parent });
      try {
        const focused = () => runtime.getWorld().getActors().flatMap((owner) => owner.components).filter((component) => component.getVariable("focused") === true)
          .map((component) => component.sourceId ?? component.guid);
        const seen = new Set<string>();
        // From each that a press gives the focus, Tab through the others.
        for (const id of ["parent", "child"]) {
          const owner = actor(id);
          for (const event of ["onPressStart", "onPressEnd"] as const) runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: owner.sceneLayerId!, actorGuid: owner.guid, componentId: `${id}-hit`, event });
          for (let step = 0; step < 4; step++) { focused().forEach((found) => seen.add(found)); runtime.applySceneLayerFocusNavigate(false); }
        }
        return [...seen].sort();
      } finally { runtime.stop(); }
    };
    expect(focusable()).toEqual(["child-hit", "parent-hit"]);
    expect(focusable("selfHitTestInvisible")).toEqual(["child-hit"]);
    expect(focusable("hitTestInvisible")).toEqual([]);
  });

  it("keeps taps and focus off what a Not Hit-Testable actor or component covers: itself, and with All Children the actors its box holds", () => {
    const element = (id: string, parentId: string | null, components: SerializedActor["components"], extra: Partial<SerializedActor> = {}) => ({ ...createActor(id, id, { classId: "SceneLayerActor", ...(parentId ? { parentId } : {}), components }), ...extra });
    const document = createDefaultSceneLayer();
    document.actors = [
      element("list", null, [
        { id: "box", classId: "2DVerticalBoxComponent", properties: { width: 400, height: 400 } },
        { id: "slot", classId: "2DNamedSlotComponent", parentId: "box", properties: { slotName: "Footer" } },
      ]),
      element("play", "list", [{ id: "play-panel", classId: "2DPanelComponent", properties: { layoutSize: { minWidth: 50, minHeight: 50 } } }, { id: "play-hit", classId: "2DButtonComponent", properties: {} }]),
      element("volume", "list", [{ id: "volume-slider", classId: "2DSliderComponent", properties: { value: 0 } }]),
      element("stick", "list", [{ id: "stick-control", classId: "2DJoystickComponent", properties: {} }]),
      element("quit", "list", [{ id: "quit-hit", classId: "2DButtonComponent", properties: { layoutSize: { minWidth: 50, minHeight: 50 } } }], { layoutSlot: { slotName: "Footer" } }),
      element("card", null, [{ id: "back", classId: "2DPanelComponent", properties: { hitTest: "block" } }, { id: "front", classId: "2DTextureComponent", properties: {} }]),
    ];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud: document }, onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld(); const live = runtime.createSceneLayer("hud")!; runtime.start();
      const find = (id: string) => runtime.getWorld().getActors().flatMap((actor) => actor.components).find((component) => (component.sourceId ?? component.guid) === id)!;
      /** The actors pointers find, a form control or stick by what has no Hit Test of its own, and what a press and Tab from there give the focus. */
      const taken = (state?: [id: string, visibility: string]) => {
        runtime.getWorld().findActor(`${live.guid}:list`)!.setVariable("visibility", state?.[0] === "list" ? state[1] : undefined);
        for (const id of ["box", "slot", "back", "volume-slider"]) find(id).setVariable("visibility", state?.[0] === id ? state[1] : undefined);
        runtime.tick();
        const tapped = ["play", "volume", "stick", "quit", "card"].filter((id) => {
          const sent = commands.flatMap((command) => command.type === "assignMesh" && command.actorGuid === `${live.guid}:${id}` ? [command] : []).at(-1)!;
          const pick = sent.parts?.[0]?.pick ?? sent;
          return pick.hitTest === "block" && !pick.notHitTestable;
        });
        const focused = new Set<string>();
        for (const id of ["play", "quit"]) for (const event of ["onPressStart", "onPressEnd"] as const)
          runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: live.guid, actorGuid: `${live.guid}:${id}`, componentId: `${id}-hit`, event });
        for (const back of [true, true, true, false, false, false]) {
          runtime.applySceneLayerFocusNavigate(back);
          for (const actor of runtime.getWorld().getActors()) for (const component of actor.components) if (component.getVariable("focused") === true) focused.add(component.sourceId ?? component.guid);
        }
        runtime.applySceneLayerControl({ type: "sceneLayerControl", layerId: live.guid, actorGuid: `${live.guid}:volume`, componentId: "volume-slider", action: "change", value: 1 });
        const moved = find("volume-slider").getVariable("value") === 1;
        find("volume-slider").setVariable("value", 0);
        return [tapped.join(), [...focused].sort().join(), moved];
      };
      expect(taken()).toEqual(["play,volume,stick,quit,card", "play-hit,quit-hit,volume-slider", true]);
      expect(taken(["box", "selfHitTestInvisible"])).toEqual(["play,volume,stick,quit,card", "play-hit,quit-hit,volume-slider", true]);
      expect(taken(["box", "hitTestInvisible"])).toEqual(["card", "", false]);
      expect(taken(["list", "hitTestInvisible"])).toEqual(["card", "", false]);
      expect(taken(["list", "selfHitTestInvisible"])).toEqual(["play,volume,stick,quit,card", "play-hit,quit-hit,volume-slider", true]);
      expect(taken(["slot", "hitTestInvisible"])).toEqual(["play,volume,stick,card", "play-hit,volume-slider", true]);
      expect(taken(["volume-slider", "selfHitTestInvisible"])).toEqual(["play,stick,quit,card", "play-hit,quit-hit", false]);
      expect(taken(["back", "selfHitTestInvisible"])).toEqual(["play,volume,stick,quit", "play-hit,quit-hit,volume-slider", true]);
    } finally { runtime.stop(); }
  });

  it("reads and writes Visibility through the script nodes, the Bool ones as Visible and Collapsed", () => {
    const { runtime, actor } = layer({ middle: "hidden" });
    try {
      const warnings: string[] = [];
      const members = createObjectMembers({
        refreshComponent: () => {},
        log: (level: string, _category: string, message: string) => { if (level === "warning") warnings.push(message); },
      } as unknown as ScriptHostServices);
      const b = actor("b"), visual = b.components[0]!;
      expect(members.getElementVisibility(b)).toBe("hidden");
      expect(members.isActorHidden(b)).toBe(true);
      members.setElementVisibility(b, "selfHitTestInvisible");
      expect(members.getElementVisibility(b)).toBe("selfHitTestInvisible");
      expect(members.isActorHidden(b)).toBe(false);
      members.setElementVisibility(b, "sideways");
      members.setElementVisibility(visual, "sideways");
      expect(members.getElementVisibility(b)).toBe("selfHitTestInvisible");
      // An unknown name changes nothing and is reported once, naming the names it takes.
      expect(warnings).toEqual([
        "Set Element Visibility does not know \"sideways\", so it changes nothing. Use visible, collapsed, hidden, hitTestInvisible or selfHitTestInvisible.",
      ]);
      members.setActorHidden(b, true);
      expect(b.getVariable("visibility")).toBe("collapsed");
      members.setActorHidden(b, false);
      expect(b.getVariable("visibility")).toBeUndefined();
      members.setComponentVisible(visual, false, false);
      expect([visual.getVariable("visibility"), members.isComponentVisible(visual)]).toEqual(["collapsed", false]);
      members.setElementVisibility(visual, "hitTestInvisible");
      expect(members.isComponentVisible(visual)).toBe(true);
      runtime.tick();
      expect(visual.getVariable("visible")).toBe(true);
    } finally { runtime.stop(); }
  });
});
