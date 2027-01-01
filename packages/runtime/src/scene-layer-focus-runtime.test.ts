import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer, identitySerializedTransform, normalizeFocusNavigationSettings } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { createInProcessRuntime } from "./driver";
import { runtimeOptionsFromLoadControl } from "./play-load";

describe("SceneLayer focus runtime integration", () => {
  it("navigates by standalone attached visuals and skips hidden or disabled visual attachments without layout boxes", () => {
    const layer = createDefaultSceneLayer();
    const offset = identitySerializedTransform(); offset.position[0] = 10;
    layer.actors = [
      createActor("start", "Start", { classId: "SceneLayerActor", components: [{ id: "start-focus", classId: "2DButtonComponent", properties: { focusInitial: true } }] }),
      createActor("offset", "Offset", { classId: "SceneLayerActor", components: [
        { id: "offset-visual", classId: "2DMaterialComponent", transform: offset, properties: {} },
        { id: "offset-focus", classId: "2DFocusTargetComponent", properties: {} },
      ] }),
      createActor("middle", "Middle", { classId: "SceneLayerActor", components: [{ id: "middle-focus", classId: "2DButtonComponent", properties: {} }] }),
      createActor("hidden", "Hidden", { classId: "SceneLayerActor", components: [
        { id: "hidden-visual", classId: "2DMaterialComponent", properties: { visibility: "collapsed" } },
        { id: "hidden-focus", classId: "2DButtonComponent", properties: {} },
      ] }),
      createActor("disabled-parent", "Disabled Parent", { classId: "SceneLayerActor", components: [{ id: "disabled-visual", classId: "2DMaterialComponent", properties: { enabled: false } }] }),
      createActor("helper", "Helper", { classId: "SceneLayerActor", parentId: "disabled-parent", components: [{ id: "helper-focus", classId: "2DFocusTargetComponent", properties: {} }] }),
    ];
    layer.actors[2]!.transform.position[0] = 5;
    layer.actors[3]!.transform.position[0] = 2;
    layer.actors[4]!.transform.position[0] = 3;
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: () => {} });
    try {
      runtime.realizePlayWorld(); const menu = runtime.createSceneLayer("menu")!; runtime.start(); runtime.tick();
      const navigate = () => { runtime.pushInput([
        { kind: "key", tick: 0, code: "ArrowRight", phase: "down" },
        { kind: "key", tick: 0, code: "ArrowRight", phase: "up" },
      ]); runtime.tick(); };
      const focused = () => runtime.getWorld().getActors().flatMap(actor => actor.components).find(component => component.getVariable("focused") === true)?.guid;
      navigate(); expect(focused()).toBe("middle-focus");
      navigate(); expect(focused()).toBe("offset-focus");
      expect(runtime.getWorld().findActor(menu.guid + ":offset")!.components.find(component => component.guid === "offset-visual")!.transform.position.x).toBe(10);
    } finally { runtime.stop(); }
  });

  it("tells the host when something on a layer gets and loses the focus, not when it only could take it", () => {
    const hud = createDefaultSceneLayer();
    hud.actors = [createActor("score", "Score", { classId: "SceneLayerActor", components: [{ id: "label", classId: "2DTextComponent", properties: {} }] })];
    const menu = createDefaultSceneLayer();
    menu.actors = [createActor("resume", "Resume", { classId: "SceneLayerActor", components: [{ id: "button", classId: "2DButtonComponent", properties: {} }] })];
    const told: boolean[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { hud, menu },
      onCommand: (command) => { if (command.type === "sceneLayerFocusHeld") told.push(command.held); } });
    try {
      runtime.realizePlayWorld(); runtime.createSceneLayer("hud"); runtime.start();
      runtime.tick(); runtime.tick();
      expect(told).toEqual([]);
      const live = runtime.createSceneLayer("menu", 1)!;
      runtime.tick(); runtime.tick();
      // Each Tab is answered, also one that does nothing: the host takes the focus as held until then.
      runtime.applySceneLayerFocusNavigate(false); runtime.tick();
      expect(told.splice(0)).toEqual([false]);
      runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: live.guid, actorGuid: `${live.guid}:resume`, componentId: "button", event: "onPressStart" });
      // At once, so that a Tab before the next tick steps on from there.
      expect(told).toEqual([true]);
      runtime.tick(); runtime.tick();
      expect(told).toEqual([true]);
      runtime.getWorld().findActor(`${live.guid}:resume`)!.components[0]!.setVariable("enabled", false);
      runtime.tick(); runtime.tick();
      expect(told).toEqual([true, false]);
    } finally { runtime.stop(); }
  });

  it("focuses a button in the graph that shows the menu holding it", async () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("menu", "Menu", { classId: "PauseMenu", components: [{ id: "back", classId: "2DPanelComponent", properties: {} }] }),
      createActor("resume", "Resume", { classId: "SceneLayerActor", parentId: "menu",
        components: [{ id: "face", classId: "2DPanelComponent", properties: {} }, { id: "resume-button", classId: "2DButtonComponent", properties: {} }] }),
    ];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: () => {} });
    try {
      await runtime.loadScripts([{
        assetGuid: "pause-menu", classId: "PauseMenu", parentClassId: "SceneLayerActor", anchors: [],
        source: [
          'export function close(ctx) { ctx.setElementVisibility(ctx.self, "collapsed"); }',
          'export function open(ctx) { ctx.setElementVisibility(ctx.self, "visible"); ctx.callComponentFunction(ctx.getFirstComponentOfType("2DButtonComponent"), "setFocusTarget", {}); }',
        ].join("\n"),
        entryPoints: [{ name: "close", event: "Close", isAsync: false }, { name: "open", event: "Open", isAsync: false }],
      }]);
      runtime.realizePlayWorld();
      const live = runtime.createSceneLayer("menu")!;
      runtime.start(); runtime.tick();
      const menu = runtime.getWorld().findActor(`${live.guid}:menu`)!;
      const button = runtime.getWorld().findActor(`${live.guid}:resume`)!.components[1]!;
      runtime.invokeScriptEvent("PauseMenu", "Close", menu);
      runtime.tick();
      runtime.invokeScriptEvent("PauseMenu", "Open", menu);
      runtime.tick();
      expect(button.getVariable("focused")).toBe(true);
    } finally { runtime.stop(); }
  });

  it("moves through the labelled buttons of a menu built in one Class, past a disabled one, and scrolls a Scroll Box to each", () => {
    const layer = createDefaultSceneLayer();
    const box = (id: string, classId: string, properties: Record<string, unknown>, parentId: string | null = null) => ({ id, classId, properties, parentId });
    layer.actors = [createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      box("scroll", "2DScrollBoxComponent", { width: 260, height: 110 }),
      box("column", "2DVerticalBoxComponent", { widthMode: "fixed", width: 260, heightMode: "content", gap: 10 }, "scroll"),
      // Three 260 × 50 buttons, 10 apart: 170 px in 110. The first has the focus as the menu opens.
      ...["play", "options", "quit"].flatMap((id) => [box(id, "2DButtonComponent", { layoutSize: { minHeight: 50, maxHeight: 50 }, focusInitial: id === "play" }, "column"),
        box(`${id}-label`, "2DTextComponent", { text: id, size: 20 }, id)]),
    ] })];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: () => {} });
    try {
      runtime.realizePlayWorld(); const menu = runtime.createSceneLayer("menu")!; runtime.start(); runtime.tick();
      const components = runtime.getWorld().findActor(`${menu.guid}:menu`)!.components;
      const focused = () => [components.filter((component) => component.getVariable("focused") === true).map((component) => component.guid).join(), components[0]!.getVariable("scrollY") ?? 0];
      const press = (code: string) => {
        runtime.pushInput([{ kind: "key", tick: 0, code, phase: "down" }, { kind: "key", tick: 0, code, phase: "up" }]); runtime.tick();
        return focused();
      };
      expect([focused(), ...["ArrowDown", "ArrowDown"].map(press)]).toEqual([["play", 0], ["options", 0], ["quit", 60]]);
      components.find((component) => component.guid === "options")!.setVariable("enabled", false);
      runtime.tick();
      expect(["ArrowUp", "ArrowDown"].map(press)).toEqual([["play", 0], ["quit", 60]]);
    } finally { runtime.stop(); }
  });

  it("changes a focused value control with the directions along it, and moves on with those across it", () => {
    const layer = createDefaultSceneLayer();
    const controls: Array<[id: string, classId: string, properties: Record<string, unknown>]> = [
      ["volume", "2DSliderComponent", { min: 0, max: 10, step: 4, value: 8, focusInitial: true, focusRight: "beside" }],
      ["fine", "2DSliderComponent", { min: 0, max: 50, step: 0, value: 25, orientation: "vertical", focusRight: "range" }],
      ["range", "2DRangeSliderComponent", { min: 0, max: 10, step: 1, lowerValue: 4, upperValue: 5 }],
      ["count", "2DNumericInputComponent", { min: 0, max: 10, step: 2, value: 4 }],
      ["level", "2DDropdownComponent", { options: ["Easy", "Normal", "Hard"], selectedIndex: 1 }],
      ["locked", "2DSliderComponent", { min: 0, max: 10, step: 1, value: 5, readOnly: true, focusRight: "beside" }],
      ["beside", "2DButtonComponent", {}],
    ];
    layer.actors = controls.map(([id, classId, properties], index) => {
      const actor = createActor(id, id, { classId: "SceneLayerActor", components: [{ id, classId, properties }] });
      actor.transform.position = id === "beside" ? [2000, 0, 0] : [0, -100 * index, 0];
      return actor;
    });
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: (command) => commands.push(command) });
    try {
      runtime.realizePlayWorld(); runtime.createSceneLayer("menu"); runtime.start(); runtime.tick();
      const components = new Map(runtime.getWorld().getActors().flatMap((actor) => actor.components).map((component) => [component.sourceId ?? component.guid, component]));
      const [up, down, left, right] = [12, 13, 14, 15];
      const pad = (held?: number) => ({ kind: "gamepad" as const, tick: 0, gamepadIndex: 0, axes: [0, 0], buttons: Array.from({ length: 16 }, (_, index) => index === held ? 1 : 0) });
      const press = (index: number) => { runtime.pushInput([pad(index), pad()]); runtime.tick(); };
      const focused = () => [...components].filter(([, component]) => component.getVariable("focused") === true).map(([id]) => id).join();
      /** What the control `id` holds after each press, all made with the focus on it. */
      const values = (id: string, presses: number[], keys = ["value"]) => presses.map((index) => {
        expect(focused()).toBe(id);
        press(index);
        return keys.map((key) => components.get(id)!.getVariable(key)).join("-");
      });
      // The last step is a partial one, and a press at the end stays, though Focus Right names a neighbor.
      expect(values("volume", [right, right, left, left])).toEqual(["10", "10", "8", "4"]);
      expect(commands.filter((command) => command.type === "setUIControl2D").at(-1)).toMatchObject({ componentId: "volume", uiControl: { properties: { value: 4 } } });
      press(down);
      // A Vertical slider swaps the two pairs.
      expect(values("fine", [up, down, down])).toEqual(["25.5", "25", "24.5"]);
      press(right);
      expect(values("range", [right, right, left], ["lowerValue", "upperValue"])).toEqual(["5-5", "5-5", "4-5"]);
      press(down);
      expect(values("count", [right, left, left])).toEqual(["6", "4", "2"]);
      press(up);
      expect(focused()).toBe("range");
      press(down); press(down);
      // The options stop at the first and the last.
      expect(values("level", [right, right, left, left, left], ["selectedIndex"])).toEqual(["2", "2", "1", "0", "0"]);
      // Confirm opens the list, as Enter and Space do, and Up and Down walk it until Confirm closes it.
      const confirm = 0, lists = () => commands.flatMap((command) => command.type === "setUIControl2D" && command.expanded !== undefined ? [command.expanded] : []);
      expect(values("level", [confirm, down, down, down, right, left, up], ["selectedIndex"])).toEqual(["0", "1", "2", "2", "2", "2", "1"]);
      expect(lists()).toEqual([true]);
      expect(values("level", [confirm], ["selectedIndex"])).toEqual(["1"]);
      expect(lists()).toEqual([true, false]);
      press(up);
      expect(focused()).toBe("count");
      press(down);
      // One the player opened or closed in the view counts as well, also one that closed there as a pause took the input.
      const list = (action: "expand" | "collapse", host: { refused?: true } = {}) => runtime.applySceneLayerControl({ type: "sceneLayerControl", action, componentId: "level", ...host,
        layerId: components.get("level")!.owner!.sceneLayerId!, actorGuid: components.get("level")!.owner!.guid });
      list("expand");
      expect(values("level", [down], ["selectedIndex"])).toEqual(["2"]);
      list("collapse", { refused: true });
      press(down);
      expect(values("locked", [right])).toEqual(["5"]);
      expect(focused()).toBe("beside");
    } finally { runtime.stop(); }
  });

  it.each(["Initial Focus", "a press"])("focuses a button that makes its parent's panel clickable by %s when its actor has a sound too", (how) => {
    const layer = createDefaultSceneLayer();
    layer.actors = [
      createActor("card", "Card", { classId: "SceneLayerActor", components: [{ id: "back", classId: "2DPanelComponent", properties: {} }] }),
      createActor("hit", "Hit", { classId: "SceneLayerActor", parentId: "card", components: [
        { id: "button", classId: "2DButtonComponent", properties: { focusInitial: how === "Initial Focus" } },
        { id: "sound", classId: "AudioComponent", properties: { audioAssetGuid: "click" } },
      ] }),
    ];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: () => {} });
    try {
      runtime.realizePlayWorld();
      const live = runtime.createSceneLayer("menu")!;
      runtime.start(); runtime.tick();
      if (how === "a press") {
        runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: live.guid, actorGuid: `${live.guid}:card`, componentId: "button", event: "onPressStart" });
      }
      expect(runtime.getWorld().findActor(`${live.guid}:hit`)!.components[0]!.getVariable("focused")).toBe(true);
    } finally { runtime.stop(); }
  });

  it("repeats a held direction in real time while Time Dilation slows the game", () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [0, 1, 2, 3].map((index) => {
      const actor = createActor(`item-${index}`, "Item", { classId: "SceneLayerActor", components: [{ id: `button-${index}`, classId: "2DButtonComponent", properties: { focusInitial: index === 0 } }] });
      actor.transform.position = [0, -100 * index, 0];
      return actor;
    });
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer }, onCommand: () => {} });
    try {
      runtime.realizePlayWorld(); runtime.createSceneLayer("menu"); runtime.start(); runtime.tick();
      runtime.setTimeDilation(0.1);
      const focused = () => runtime.getWorld().getActors().flatMap((actor) => actor.components).filter((component) => component.getVariable("focused") === true).map((component) => component.sourceId ?? component.guid).join();
      runtime.pushInput([{ kind: "key", tick: 0, code: "ArrowDown", phase: "down" }]);
      const after = (ticks: number) => { for (let tick = 0; tick < ticks; tick++) runtime.tick(); return focused(); };
      // Repeat Delay is 0.4 s and Repeat Interval 0.1 s, at 60 ticks a second.
      expect([after(1), after(20), after(8), after(8)]).toEqual(["button-1", "button-1", "button-2", "button-3"]);
    } finally { runtime.stop(); }
  });

  it("runs Event On Focus Activate once, after the control's own change, for a key the view handled and for a gamepad", async () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", { classId: "MenuActor", components: [
      { id: "sound", classId: "2DCheckboxComponent", properties: { focusInitial: true } },
      { id: "other", classId: "2DCheckboxComponent", properties: {} },
    ] })];
    const heard: string[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { menu: layer },
      onCommand: (command) => { if (command.type === "log" && command.category === "proof") heard.push(command.message); } });
    try {
      await runtime.loadScripts([{ assetGuid: "menu-script", classId: "MenuActor", parentClassId: "SceneLayerActor", anchors: [],
        source: ['export function changed(ctx) { ctx.log("log", "proof", `checked ${ctx.args.checked}`); }', 'export function activated(ctx) { ctx.log("log", "proof", "activated"); }'].join("\n"),
        entryPoints: ["sound", "other"].flatMap((componentId) => [{ name: "changed", event: "onUICheckedChanged", isAsync: false, componentId }, { name: "activated", event: "onFocusActivate", isAsync: false, componentId }]) }]);
      runtime.realizePlayWorld(); const live = runtime.createSceneLayer("menu")!; runtime.start(); runtime.tick();
      const view = (componentId: string, action: "change" | "commit" | "activate", value?: boolean) =>
        runtime.applySceneLayerControl({ type: "sceneLayerControl", layerId: live.guid, actorGuid: `${live.guid}:menu`, componentId, action, value });
      view("sound", "change", true); view("sound", "commit", true); view("sound", "activate");
      expect(heard.splice(0)).toEqual(["checked true", "activated"]);
      // Only the focused control is activated.
      view("other", "activate");
      expect(heard).toEqual([]);
      for (const held of [1, 0]) { runtime.pushInput([{ kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [0, 0], buttons: [held] }]); runtime.tick(); }
      expect(heard).toEqual(["checked false", "activated"]);
    } finally { runtime.stop(); }
  });

  it.each([true, false])("honors worker-loaded project enablement (%s) and invokes component-bound native focus and activation", async (enabled) => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("menu", "Menu", {
      classId: "MenuActor",
      components: [
        { id: "first", classId: "2DButtonComponent", properties: {} },
        { id: "second", classId: "2DFocusTargetComponent", properties: {} },
      ],
    })];
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({
      ...runtimeOptionsFromLoadControl({
        type: "load", sceneAssetGuid: "world", scene: createDefaultScene(),
        sceneLayers: [{ guid: "menu-layer", layer }],
        focusNavigation: normalizeFocusNavigationSettings({ enabled }),
      }),
      cooperativeSceneLoading: false, deferSceneModelsReady: false, deferSceneLoadingPaint: false,
      preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
    });
    try {
      await runtime.loadScripts([{
        assetGuid: "menu-script", classId: "MenuActor", parentClassId: "SceneLayerActor", anchors: [],
        source: [
          'export function onBeginPlay(ctx) { const target = ctx.getComponentById(ctx.self, "second"); ctx.callComponentFunction(target, "setFocusTarget", {}); }',
          'export function entered(ctx) { ctx.log("log", "focus-proof", "entered"); }',
          'export function activated(ctx) { ctx.log("log", "focus-proof", "activated"); }',
        ].join("\n"),
        entryPoints: [
          { name: "onBeginPlay", event: "onBeginPlay", isAsync: false },
          { name: "entered", event: "onFocusEnter", isAsync: false, componentId: "second" },
          { name: "activated", event: "onFocusActivate", isAsync: false, componentId: "second" },
        ],
      }]);
      runtime.realizePlayWorld();
      runtime.createSceneLayer("menu-layer");
      runtime.start();
      runtime.tick();
      runtime.pushInput([
        { kind: "key", tick: 0, code: "Enter", phase: "down" },
        { kind: "key", tick: 0, code: "Enter", phase: "up" },
      ]);
      runtime.tick();
      const messages = commands.flatMap((command) => command.type === "log" && command.category === "focus-proof" ? [command.message] : []);
      expect(messages).toEqual(enabled ? ["entered", "activated"] : []);
      expect(runtime.getWorld().findActor("menu")?.components.find((component) => component.guid === "first")?.getVariable("focused") === true).toBe(false);
    } finally { runtime.stop(); }
  });
});
