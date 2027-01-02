import { describe, expect, it, vi } from "vitest";
import { ClassRegistry, World } from "@haptic/object-model";
import { InputResolver, type InputMappings, type RawInputEvent } from "@haptic/input";
import type { FocusNavigationSettings } from "@haptic/core";
import { SceneLayerFocusNavigation } from "./scene-layer-focus";

const key = (code: string, phase: "down" | "up"): RawInputEvent => ({ kind: "key", tick: 0, code, phase });
const tap = (code: string) => [key(code, "down"), key(code, "up")];
function fixture(settings?: Partial<FocusNavigationSettings>, mappings: InputMappings = { actions: [], axes: [] }) {
  const world = new World({ seed: 1, dt: 0.1, classRegistry: new ClassRegistry() });
  const layer = world.createSceneLayer({ assetGuid: "menu", zOrder: 0 });
  const events: string[] = [];
  const notReady = new Set<string>();
  /** The actor of every admission check the navigation made, in order. */
  const canRunCalls: string[] = [];
  const resolver = new InputResolver(mappings);
  /** What a script does in an event, by `<component>:<event>`. */
  const handlers: Record<string, () => void> = {};
  const navigation = new SceneLayerFocusNavigation(world, settings, {
    canRun: (actor) => (canRunCalls.push(actor.guid), !notReady.has(actor.sceneLayerId!)),
    event: (_actor, component, event) => {
      events.push(`${component.guid}:${event}`);
      handlers[`${component.guid}:${event}`]?.();
    },
  });
  const add = (id: string, x: number, y: number, properties: Record<string, unknown> = {}, layerId = layer.guid) => {
    const actor = world.createActor({ guid: id, classId: "SceneLayerActor", sceneLayerId: layerId });
    actor.transform.position = { x, y, z: 0 };
    const component = world.createComponent({ guid: `${id}-focus`, classId: "2DButtonComponent", variables: properties });
    actor.attachComponent(component);
    world.spawnActorNow(actor);
    return { actor, component };
  };
  const tick = (events: RawInputEvent[] = [], dt = 0.1) => (resolver.resolve(events, dt), navigation.tick(events, resolver, dt));
  return { world, layer, navigation, events, handlers, notReady, canRunCalls, add, tick, resolver };
}

describe("SceneLayer focus navigation", () => {
  it("gives navigation to the layer created later when two share a Z-Order, as the compositor draws it on top", () => {
    const f = fixture();
    // Created first, though its id follows the later one's by code unit and by number-blind text order.
    const below = f.world.createSceneLayer({ guid: "rt-9", assetGuid: "pause", zOrder: 5 });
    const above = f.world.createSceneLayer({ guid: "rt-10", assetGuid: "dialog", zOrder: 5 });
    f.add("below-target", 0, 0, { focusInitial: true }, below.guid);
    const top = f.add("above-target", 0, 0, { focusInitial: true }, above.guid);
    f.tick();
    expect(f.navigation.getFocused()).toBe(top.component);
    // An idle tick revalidates the focus against the same order, and keeps it.
    f.tick();
    expect(f.navigation.getFocused()).toBe(top.component);
  });

  /** A Transform's scale is an unlaid-out target's size. */
  const boxes = (f: ReturnType<typeof fixture>, rects: Record<string, [left: number, top: number, width: number, height: number]>) => {
    for (const [id, [left, top, width, height]] of Object.entries(rects)) {
      f.add(id, left + width / 2, -top - height / 2).actor.transform.scale = { x: width, y: height, z: 1 };
    }
    const from = (id: string, direction: "up" | "down" | "left" | "right") => {
      f.navigation.setFocus(f.world.findActor(id));
      f.navigation.move(direction);
      return f.navigation.getFocused()!.owner!.guid;
    };
    return from;
  };

  it("visits every control of a left-aligned column, narrow ones included, in order both ways", () => {
    const from = boxes(fixture(), {
      music: [0, 0, 400, 40], sound: [0, 60, 400, 40], toggle: [0, 120, 80, 40], checkbox: [0, 180, 40, 40], quality: [0, 240, 400, 60], back: [0, 320, 200, 60],
    });
    const column = ["music", "sound", "toggle", "checkbox", "quality", "back"];
    expect(column.slice(0, -1).map((id) => from(id, "down"))).toEqual(column.slice(1));
    expect(column.slice(1).map((id) => from(id, "up"))).toEqual(column.slice(0, -1));
  });

  it("goes to the control most in line when several lie the same way, and not to a wide one above that only reaches further", () => {
    const from = boxes(fixture(), { wide: [0, 0, 400, 60], left: [0, 100, 100, 60], middle: [150, 100, 100, 60], right: [300, 100, 100, 60] });
    expect([from("wide", "down"), from("right", "up"), from("left", "right"), from("right", "left")]).toEqual(["middle", "wide", "middle", "middle"]);
    // The slider's centre is to the right of the toggle, but it is above it.
    const row = boxes(fixture(), { slider: [0, 0, 400, 60], toggle: [0, 100, 60, 60], reset: [460, 100, 60, 60] });
    expect([row("toggle", "right"), row("reset", "left"), row("toggle", "up")]).toEqual(["reset", "toggle", "slider"]);
  });

  it("walks only the topmost layer with a candidate, and falls to the next layer when that one has none", () => {
    const f = fixture();
    const middle = f.world.createSceneLayer({ assetGuid: "pause", zOrder: 5 });
    const top = f.world.createSceneLayer({ assetGuid: "dialog", zOrder: 9 });
    // Spawned interleaved, so world order differs from layer order.
    const low1 = f.add("low-1", 0, 0);
    const dialogA = f.add("dialog-a", 0, 0, {}, top.guid);
    const mid1 = f.add("mid-1", 0, 0, {}, middle.guid);
    const low2 = f.add("low-2", 3, 0, { focusInitial: true });
    const dialogB = f.add("dialog-b", 3, 0, { focusInitial: true }, top.guid);
    const low3 = f.add("low-3", 6, 0);
    f.tick();
    expect(f.navigation.getFocused()).toBe(dialogB.component);
    // An idle tick with the focus in the topmost layer revalidates the focused target alone: it admits its actor once,
    // never the owning layer's other actor or the four under it.
    f.canRunCalls.length = 0;
    f.tick();
    expect(f.canRunCalls).toEqual(["dialog-b"]);
    // Tab order is the owning layer's targets in world order.
    expect(f.navigation.advance(true)).toBe(dialogA.component);
    // With the top layer's targets gone, the next layer down owns navigation: the walk goes that far and no further.
    dialogA.component.setVariable("enabled", false);
    dialogB.component.setVariable("enabled", false);
    f.tick();
    expect(f.navigation.setFocus(mid1.component)).toBe(true);
    f.canRunCalls.length = 0;
    f.tick();
    expect(f.canRunCalls).toEqual(["dialog-a", "dialog-b", "mid-1"]);
    // Then the bottom layer, with its own initial target and its targets in world order.
    mid1.actor.setVariable("visible", false);
    f.tick();
    expect(f.navigation.getFocused()).toBe(low2.component);
    expect(f.navigation.advance(true)).toBe(low1.component);
    expect(f.navigation.advance()).toBe(low2.component);
    expect(f.navigation.advance()).toBe(low3.component);
  });

  it("revalidates the focus on idle ticks from the focused target, and still loses it to whatever the full walk would", () => {
    // The breaks: an idle tick that rebuilds every candidate's transform and bounds, or one that keeps a focus the walk
    // would drop (a hidden target, a layer drawn above it) or reads a moved target's old bounds.
    const f = fixture();
    let measured: string[] = [];
    const navigation = new SceneLayerFocusNavigation(f.world, undefined, {
      canRun: () => true,
      event: (_actor, component, event) => f.events.push(`${component.guid}:${event}`),
      bounds: (actor) => (measured.push(actor.guid), { x: actor.transform.position.x, y: 0, width: 1, height: 1 }),
    });
    const tick = (events: RawInputEvent[] = []) => (f.resolver.resolve(events, 0.1), navigation.tick(events, f.resolver, 0.1));
    const a = f.add("a", 0, 0, { focusInitial: true });
    const b = f.add("b", 3, 0);
    const c = f.add("c", 6, 0);
    tick();
    expect(navigation.getFocused()).toBe(a.component);
    measured = [];
    tick();
    tick();
    expect(measured).toEqual(["a", "a"]);
    // Moved while idle, the focus keeps its new place: the next move starts from there.
    a.actor.transform.position = { x: 7, y: 0, z: 0 };
    tick();
    tick(tap("ArrowLeft"));
    expect(navigation.getFocused()).toBe(c.component);
    // Hidden on an idle tick, the focus is lost there, as the walk loses it.
    c.actor.setVariable("visible", false);
    tick();
    expect(f.events.slice(-1)).toEqual(["c-focus:onFocusLeave"]);
    expect(navigation.getFocused()).toBeNull();
    // A layer drawn above without a target (a fade) changes nothing: idle ticks still read the focused target alone.
    c.actor.setVariable("visible", true);
    navigation.setFocus(b.component);
    const dialog = f.world.createSceneLayer({ assetGuid: "dialog", zOrder: 9 });
    tick();
    measured = [];
    tick();
    tick();
    expect(measured).toEqual(["b", "b"]);
    expect(navigation.getFocused()).toBe(b.component);
    // It takes navigation on the first idle tick it has a target.
    const ok = f.add("ok", 0, 0, { focusInitial: true }, dialog.guid);
    tick();
    expect(navigation.getFocused()).toBe(ok.component);
  });

  it("settles an idle tick without a focus from the first candidate, also while a hidden menu waits for its first value", () => {
    // The breaks: a touch HUD whose every control is collected on every tick, because nothing has the focus or because
    // one control never could take it; and an idle tick that misses the layer or the control that now can.
    const f = fixture();
    const menu = f.world.createSceneLayer({ assetGuid: "pause", zOrder: 5 });
    f.add("hud-1", 0, 0);
    f.add("hud-2", 3, 0);
    f.add("hud-3", 6, 0);
    const resume = f.add("resume", 0, 0, { focusInitial: true }, menu.guid);
    const quit = f.add("quit", 3, 0, { focusEnabled: false }, menu.guid);
    resume.actor.setVariable("visible", false);
    f.tick();
    expect(f.navigation.getFocused()).toBeNull();
    expect(f.navigation.hasFocus).toBe(false);
    f.canRunCalls.length = 0;
    f.tick();
    // The menu's one shown control is asked and takes no focus; then the HUD's first settles it.
    expect(f.canRunCalls).toEqual(["quit", "hud-1", "quit"]);
    expect(resume.component.getVariable("focused")).toBeUndefined();
    // Shown, the menu takes navigation and its Initial Focus on the next tick, without input.
    resume.actor.setVariable("visible", true);
    f.tick();
    expect(f.navigation.getFocused()).toBe(resume.component);
    // Enabled while another control has the focus, a target gets its first value on an idle tick.
    quit.component.setVariable("focusEnabled", true);
    f.tick();
    expect(quit.component.getVariable("focused")).toBe(false);
    // The last target gone, nothing has the focus.
    for (const id of ["hud-1", "hud-2", "hud-3", "resume", "quit"]) f.world.findActor(id)!.setVariable("visible", false);
    f.tick();
    f.tick();
    expect(f.navigation.hasFocus).toBe(false);
  });

  it("gives a target under the owning layer its first focused value once, when it can first take focus", () => {
    const f = fixture();
    const top = f.world.createSceneLayer({ assetGuid: "dialog", zOrder: 9 });
    const waiting = f.world.createSceneLayer({ assetGuid: "loading", zOrder: 1 });
    const orphaned = "no-such-layer";
    const owner = f.add("owner", 0, 0, {}, top.guid);
    const lower = f.add("lower", 0, 0);
    const disabled = f.add("disabled", 3, 0, { enabled: false });
    const unfocusable = f.add("unfocusable", 6, 0, { focusEnabled: false });
    const notReady = f.add("not-ready", 0, 0, {}, waiting.guid);
    const stray = f.add("stray", 0, 0, {}, orphaned);
    f.notReady.add(waiting.guid);
    const focused = (target: { component: { getVariable(name: string): unknown } }) => target.component.getVariable("focused");
    for (const target of [owner, lower, disabled, unfocusable, notReady, stray]) expect(focused(target)).toBeUndefined();
    f.tick();
    expect([owner, lower, stray].map(focused)).toEqual([false, false, false]);
    expect([disabled, unfocusable, notReady].map(focused)).toEqual([undefined, undefined, undefined]);
    // Each gets its value on the tick it becomes able to take focus, though its layer is never walked.
    disabled.component.setVariable("enabled", true);
    f.tick();
    expect([disabled, unfocusable, notReady].map(focused)).toEqual([false, undefined, undefined]);
    f.notReady.delete(waiting.guid);
    unfocusable.component.setVariable("focusEnabled", true);
    f.tick();
    expect([disabled, unfocusable, notReady].map(focused)).toEqual([false, false, false]);
    // Once every target has a value, an idle tick admits the owning layer's actor alone.
    f.canRunCalls.length = 0;
    f.tick();
    expect(f.canRunCalls).toEqual(["owner"]);
    // A value written since (a script's own flag) is left alone.
    lower.component.setVariable("focused", true);
    f.tick();
    expect(focused(lower)).toBe(true);
    // A target attached later, under the owning layer, is reached too.
    const late = f.add("late", 9, 0);
    f.tick();
    expect(focused(late)).toBe(false);
  });

  it("keeps quick direction and activate taps and dispatches the focused button's events exactly once", () => {
    const f = fixture();
    const a = f.add("a", 0, 0, { focusInitial: true });
    const b = f.add("b", 3, 0);
    f.tick();
    f.tick([...tap("ArrowRight"), ...tap("Enter")]);
    f.tick();
    expect(a.component.getVariable("focused")).toBe(false);
    expect(b.component.getVariable("focused")).toBe(true);
    expect(f.events).toEqual([
      "a-focus:onFocusEnter", "a-focus:onFocusLeave", "b-focus:onFocusEnter",
      "b-focus:onPressStart", "b-focus:onPressEnd", "b-focus:onFocusActivate", "b-focus:onClick",
    ]);
    f.navigation.clearFocus(b.component);
    f.tick();
    expect(f.navigation.getFocused()).toBeNull();
  });

  it("gives no focus by a direction or Activate while nothing has it: arrow keys, W, A, S, D, D-pad, stick, Space, Enter and A", () => {
    const pad = (x: number, ...buttons: number[]): RawInputEvent => ({ kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [x, 0], buttons: Array.from({ length: 16 }, (_, index) => buttons.includes(index) ? 1 : 0) });
    const f = fixture();
    const pause = f.add("pause", 0, 0);
    f.add("map", 3, 0);
    f.tick();
    for (const code of ["ArrowRight", "ArrowDown", "KeyD", "KeyS", "Space", "Enter"]) { f.tick(tap(code)); f.tick(tap(code)); }
    // The player walks with the stick under a HUD, and jumps with A.
    for (const held of [pad(1), pad(1, 0), pad(0, 15), pad(0, 0)]) { f.tick([held]); f.tick([], 5); f.tick([pad(0)]); }
    expect([f.navigation.getFocused(), f.events]).toEqual([null, []]);
    // A script gives it: a direction moves it from there.
    f.navigation.setFocus(pause.actor);
    f.tick([pad(1)]);
    expect(f.events).toEqual(["pause-focus:onFocusEnter", "pause-focus:onFocusLeave", "map-focus:onFocusEnter"]);
  });

  it("moves a focus that something has with W, A, S and D as with the arrow keys, and activates it", () => {
    const f = fixture();
    f.add("play", 0, 0, { focusInitial: true });
    const quit = f.add("quit", 3, 0);
    f.tick();
    f.tick(tap("KeyD"));
    expect(f.navigation.getFocused()).toBe(quit.component);
    f.tick(tap("Space"));
    expect(f.events.at(-1)).toBe("quit-focus:onClick");
  });

  it.each([["a script", false], ["the Initial Focus of a menu that opens", true]])("keeps the focus %s gives while the player walks where it is, until the direction is let go and pushed again", (_name, opens) => {
    const stick = (x: number): RawInputEvent => ({ kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [x, 0], buttons: [] });
    const f = fixture();
    const first = f.add("first", 0, 0), second = f.add("second", 3, 0);
    f.tick();
    f.tick([stick(1)]);
    for (let step = 0; step < 10; step++) f.tick();
    let here = first, beside = second;
    if (opens) {
      const menu = f.world.createSceneLayer({ assetGuid: "menu", zOrder: 5 });
      here = f.add("resume", 0, 0, { focusInitial: true }, menu.guid); beside = f.add("quit", 3, 0, {}, menu.guid);
    } else f.navigation.setFocus(first.actor);
    for (let step = 0; step < 10; step++) { f.tick(); expect(f.navigation.getFocused()).toBe(here.component); }
    // The stick turns without coming to rest: still the walk.
    f.tick([{ ...stick(0), axes: [0, 1] } as RawInputEvent]); f.tick([stick(1)]);
    expect(f.navigation.getFocused()).toBe(here.component);
    f.tick([stick(0)]); f.tick([stick(1)]);
    expect(f.navigation.getFocused()).toBe(beside.component);
  });

  it("keeps the focus a script gives to a menu on another layer while a direction is held, also where a HUD button had it", () => {
    const f = fixture();
    const pause = f.add("pause", 0, 0);
    f.tick();
    f.navigation.setFocus(pause.actor);
    f.tick([key("KeyD", "down")]);
    const menu = f.world.createSceneLayer({ assetGuid: "menu", zOrder: 5 });
    const resume = f.add("resume", 0, 0, {}, menu.guid), quit = f.add("quit", 3, 0, {}, menu.guid);
    f.navigation.setFocus(resume.actor);
    for (let step = 0; step < 10; step++) { f.tick(); expect(f.navigation.getFocused()).toBe(resume.component); }
    f.tick([key("KeyD", "up")]); f.tick([key("KeyD", "down")]);
    expect(f.navigation.getFocused()).toBe(quit.component);
  });

  it("counts a stick that rests off its middle as let go, on a Navigation Input without a dead zone", () => {
    const f = fixture({ navigationInputGuid: "nav" }, { actions: [], axes: [{ name: "nav", kind: "2d", bindings: [
      { device: "gamepadAxis", code: "0:0", component: "x" }, { device: "gamepadAxis", code: "0:1", component: "y" }, { device: "key", code: "ArrowRight", component: "x", digitalValue: 1 }] }] });
    const stick = (x: number): RawInputEvent => ({ kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [x, 0], buttons: [] });
    const first = f.add("first", 0, 0), second = f.add("second", 3, 0), third = f.add("third", 6, 0);
    f.tick([stick(0.02)]);
    f.navigation.setFocus(first.actor);
    f.tick();
    f.tick([stick(1)]);
    expect(f.navigation.getFocused()).toBe(second.component);
    f.tick([stick(0.02)]);
    f.tick([key("ArrowRight", "down")]);
    expect(f.navigation.getFocused()).toBe(third.component);
  });

  it("moves at once with a direction pushed after something got the focus, also in the next tick", () => {
    const f = fixture();
    const first = f.add("first", 0, 0), second = f.add("second", 3, 0);
    f.tick();
    f.navigation.setFocus(first.actor);
    f.tick([key("ArrowRight", "down")]);
    expect(f.navigation.getFocused()).toBe(second.component);
    f.navigation.clearFocus(); f.navigation.setFocus(first.actor);
    // Held since before: cleared and given anew, the focus stays.
    for (let step = 0; step < 10; step++) f.tick();
    expect(f.navigation.getFocused()).toBe(first.component);
  });

  it("reads no more of a HUD while the player walks or jumps under it than on an idle tick", () => {
    const f = fixture();
    f.add("one", 0, 0); f.add("two", 3, 0); f.add("three", 6, 0);
    f.tick(); f.tick();
    f.canRunCalls.length = 0; f.tick();
    const idle = f.canRunCalls.length;
    for (const events of [[key("KeyD", "down")], [], tap("Space")]) {
      f.canRunCalls.length = 0; f.tick(events);
      expect(f.canRunCalls.length).toBe(idle);
    }
  });

  it("gives the Initial Focus only as its layer comes to own navigation, and only to an element that can take it then", () => {
    const f = fixture();
    const focused = () => f.navigation.getFocused()?.guid ?? null;
    // A menu that used Set Focus has none once the dialog over it is gone; one with Initial Focus gets it again.
    const play = f.add("play", 0, 0);
    f.tick();
    f.navigation.setFocus(play.actor);
    const dialog = f.world.createSceneLayer({ assetGuid: "dialog", zOrder: 5 }), ok = f.add("ok", 0, 0, { focusInitial: true }, dialog.guid);
    f.tick();
    expect(focused()).toBe("ok-focus");
    ok.actor.setVariable("visible", false);
    f.tick();
    expect(focused()).toBeNull();
    // Shown in a layer that owns navigation already.
    const panel = f.add("panel", 3, 0, { focusInitial: true });
    f.tick();
    expect(focused()).toBeNull();
    ok.actor.setVariable("visible", true); f.tick(); ok.actor.setVariable("visible", false); f.tick();
    expect(focused()).toBe("panel-focus");
    // Off as its layer becomes active, and on later.
    const title = f.world.createSceneLayer({ assetGuid: "title", zOrder: 9 }), resume = f.add("continue", 0, 0, { focusInitial: true, enabled: false }, title.guid);
    f.add("new-game", 3, 0, {}, title.guid);
    f.tick();
    expect(focused()).toBeNull();
    resume.component.setVariable("enabled", true);
    f.tick();
    expect([focused(), panel.component.getVariable("focused")]).toEqual([null, false]);
  });

  it("gives no focus by Tab while nothing has it, and steps through the elements in order once something does", () => {
    const f = fixture();
    const [first, second, third] = ["first", "second", "third"].map((id, index) => f.add(id, index * 3, 0));
    f.tick();
    for (const reverse of [false, true]) expect([f.navigation.advance(reverse), f.navigation.hasFocus]).toEqual([null, false]);
    expect(f.events).toEqual([]);
    // Nor does a Tab before a menu's first tick take its Initial Focus from it.
    const menu = f.world.createSceneLayer({ assetGuid: "menu", zOrder: 5 }), resume = f.add("resume", 0, 0, { focusInitial: true }, menu.guid);
    expect(f.navigation.advance()).toBeNull();
    f.tick();
    expect(f.navigation.getFocused()).toBe(resume.component);
    resume.actor.setVariable("visible", false);
    f.navigation.setFocus(second!.actor);
    expect(f.navigation.hasFocus).toBe(true);
    expect([f.navigation.advance(), f.navigation.advance(true), f.navigation.advance(true)]).toEqual([third!.component, second!.component, first!.component]);
  });

  it("gives no focus by the project's own Navigation Input either, which moves one that is there", () => {
    const f = fixture({ navigationInputGuid: "nav" }, { actions: [], axes: [{ name: "nav", kind: "2d", bindings: [{ device: "key", code: "KeyD", component: "x", digitalValue: 1 }] }] });
    const pause = f.add("pause", 0, 0), map = f.add("map", 3, 0);
    f.tick();
    f.tick(tap("KeyD"));
    expect(f.navigation.getFocused()).toBeNull();
    f.navigation.setFocus(pause.actor);
    f.tick(tap("KeyD"));
    expect(f.navigation.getFocused()).toBe(map.component);
  });

  it("keeps the focus where an On Press End handler asks for it, over the move that ended the press", () => {
    const f = fixture();
    const a = f.add("a", 0, 0, { focusInitial: true }), b = f.add("b", 3, 0), c = f.add("c", 0, 3);
    const focused = () => [a, b, c].map(({ component }) => component.getVariable("focused") === true);
    f.tick();
    f.handlers["a-focus:onPressEnd"] = () => { f.navigation.setFocus(a.component); };
    f.tick([key("Enter", "down")]);
    f.tick(tap("ArrowRight"));
    expect(f.navigation.getFocused()).toBe(a.component);
    expect(focused()).toEqual([true, false, false]);
    expect(f.events).toEqual(["a-focus:onFocusEnter", "a-focus:onPressStart", "a-focus:onPressEnd"]);
    // Asking for another target moves there once, and the arrow's own target never takes it.
    f.handlers["a-focus:onPressEnd"] = () => { f.navigation.setFocus(c.component); };
    f.tick([key("Enter", "up")]);
    f.events.length = 0;
    f.tick([key("Enter", "down")]);
    f.tick(tap("ArrowRight"));
    expect(focused()).toEqual([false, false, true]);
    expect(f.events).toEqual(["a-focus:onPressStart", "a-focus:onPressEnd", "a-focus:onFocusLeave", "c-focus:onFocusEnter"]);
  });

  it("reaches focus targets spawned or attached after navigation started", () => {
    const f = fixture();
    const a = f.add("a", 0, 0, { focusInitial: true });
    f.tick();
    expect(f.navigation.getFocused()).toBe(a.component);
    const b = f.add("b", 3, 0);
    f.tick(tap("ArrowRight"));
    expect(f.navigation.getFocused()).toBe(b.component);
    const attached = f.world.createComponent({ guid: "b-next", classId: "2DButtonComponent" });
    attached.transform.position = { x: 3, y: 0, z: 0 };
    b.actor.attachComponent(attached);
    f.tick(tap("ArrowRight"));
    expect(f.navigation.getFocused()).toBe(attached);
  });

  it("moves immediately on a same-direction repress and restarts the repeat delay", () => {
    const f = fixture({ repeatDelay: 0.4, repeatInterval: 0.1 });
    f.add("a", 0, 0, { focusInitial: true });
    const b = f.add("b", 2, 0), c = f.add("c", 4, 0), d = f.add("d", 6, 0);
    f.tick(); f.tick([key("ArrowRight", "down")]);
    expect(f.navigation.getFocused()).toBe(b.component);
    f.tick([], 0.2);
    f.tick([key("ArrowRight", "up"), key("ArrowRight", "down")]);
    expect(f.navigation.getFocused()).toBe(c.component);
    f.tick([], 0.3);
    expect(f.navigation.getFocused()).toBe(c.component);
    f.tick([], 0.11);
    expect(f.navigation.getFocused()).toBe(d.component);
  });

  it("ends a previous activation before a rapid repress and retains the new held press", () => {
    const f = fixture();
    f.add("a", 0, 0, { focusInitial: true });
    f.tick(); f.tick([key("Enter", "down")]);
    f.tick([key("Enter", "up"), key("Enter", "down")]);
    expect(f.events).toEqual([
      "a-focus:onFocusEnter", "a-focus:onPressStart", "a-focus:onPressEnd", "a-focus:onFocusActivate", "a-focus:onClick", "a-focus:onPressStart",
    ]);
    f.tick([key("Enter", "up")]);
    expect(f.events.slice(-3)).toEqual(["a-focus:onPressEnd", "a-focus:onFocusActivate", "a-focus:onClick"]);
    expect(f.events.filter(event => event === "a-focus:onClick")).toHaveLength(2);
  });

  it("uses nested component positions and an explicit neighbor before automatic spatial choice", () => {
    const f = fixture();
    const start = f.add("start", 0, 0, { focusInitial: true });
    const other = f.add("other", 1, 0);
    const nested = f.world.createComponent({ guid: "nested", classId: "2DFocusTargetComponent", parentId: start.component.guid });
    nested.transform.position.x = -2;
    start.actor.attachComponent(nested);
    f.tick();
    f.tick(tap("ArrowLeft"));
    expect(f.navigation.getFocused()).toBe(nested);
    nested.setVariable("focusRight", other.component.guid);
    f.tick(tap("ArrowRight"));
    expect(f.navigation.getFocused()).toBe(other.component);
    other.component.setVariable("focusLeft", "missing");
    f.tick(tap("ArrowLeft"));
    expect(f.navigation.getFocused()).toBe(other.component);
  });

  it("skips hidden and disabled ancestors and cancels activation when a pressed target disappears", () => {
    const f = fixture();
    const a = f.add("a", 0, 0, { focusInitial: true });
    const hidden = f.add("hidden", 1, 0);
    hidden.actor.setVariable("visible", false);
    const child = f.add("child", 0, 0);
    child.actor.setVariable("parentId", hidden.actor.guid);
    const disabled = f.add("disabled", 2, 0, { enabled: false });
    const b = f.add("b", 3, 0);
    f.tick();
    f.tick(tap("ArrowRight"));
    expect(f.navigation.getFocused()).toBe(b.component);
    f.tick([key("Enter", "down")]);
    b.component.destroyed = true;
    f.tick([key("Enter", "up")]);
    expect(f.navigation.getFocused()).toBeNull();
    expect(f.events.some((event) => event.endsWith(":onClick"))).toBe(false);
    expect(f.navigation.setFocus(child.component)).toBe(false);
    expect(f.navigation.setFocus(disabled.component)).toBe(false);
    expect(a.component.getVariable("focused")).toBe(false);
  });

  it("keeps prefab component neighbor links within each instance, including an unavailable sibling", () => {
    const f = fixture();
    const first = f.add("first", 0, 0);
    const second = f.add("second", 5, 0);
    const neighbors = [first, second].map(({ actor, component }) => {
      component.sourceId = "start";
      component.setVariable("focusRight", "next");
      const neighbor = f.world.createComponent({ guid: `${actor.guid}-next`, sourceId: "next", classId: "2DFocusTargetComponent" });
      neighbor.transform.position.x = 2;
      actor.attachComponent(neighbor);
      return neighbor;
    });
    f.navigation.setFocus(second.component);
    f.tick(tap("ArrowRight"));
    expect(f.navigation.getFocused()).toBe(neighbors[1]);
    f.navigation.setFocus(second.component);
    neighbors[1]!.setVariable("enabled", false);
    f.tick(tap("ArrowRight"));
    expect(f.navigation.getFocused()).toBe(second.component);
    second.component.setVariable("focusRight", neighbors[0]!.guid);
    f.tick(tap("ArrowRight"));
    expect(f.navigation.getFocused()).toBe(neighbors[0]);
  });

  it("isolates navigation to the highest ready layer and cannot follow an explicit cross-layer link", () => {
    const f = fixture();
    const a = f.add("a", 0, 0, { focusInitial: true });
    const modal = f.world.createSceneLayer({ assetGuid: "modal", zOrder: 3 });
    const b = f.add("b", 2, 0, { focusInitial: true, focusLeft: a.component.guid }, modal.guid);
    f.notReady.add(modal.guid);
    f.tick();
    expect(f.navigation.getFocused()).toBe(a.component);
    f.notReady.delete(modal.guid);
    f.tick();
    expect(f.navigation.getFocused()).toBe(b.component);
    f.tick(tap("ArrowLeft"));
    expect(f.navigation.getFocused()).toBe(b.component);
    expect(f.navigation.setFocus(a.component)).toBe(false);
    b.actor.destroyed = true;
    f.tick();
    expect(f.navigation.getFocused()).toBe(a.component);
  });

  it("advances Tab through the top ready layer only, skipping disabled focus and respecting wrapping", () => {
    const f = fixture();
    const background = f.add("background", 0, 0);
    const modal = f.world.createSceneLayer({ assetGuid: "modal", zOrder: 3 });
    const first = f.add("first", 0, 0, {}, modal.guid);
    f.add("excluded", 1, 0, { focusEnabled: false }, modal.guid);
    f.add("disabled", 2, 0, { enabled: false }, modal.guid);
    const last = f.add("last", 3, 0, {}, modal.guid);
    f.notReady.add(modal.guid);
    f.navigation.setFocus(background.component);
    expect(f.navigation.advance()).toBe(background.component);
    f.notReady.delete(modal.guid);
    // The modal layer owns navigation now, so the one behind it loses the focus, and Tab gives none.
    expect(f.navigation.advance()).toBeNull();
    f.navigation.setFocus(first.component);
    expect(f.navigation.advance()).toBe(last.component);
    expect(f.navigation.advance()).toBe(last.component);
    expect(f.navigation.advance(true)).toBe(first.component);
    f.navigation.clearFocus();
    expect(f.navigation.advance(true)).toBeNull();
    const wrapped = fixture({ wrap: true });
    const a = wrapped.add("a", 0, 0), b = wrapped.add("b", 1, 0);
    wrapped.navigation.setFocus(a.component);
    expect(wrapped.navigation.advance(true)).toBe(b.component);
    expect(wrapped.navigation.advance()).toBe(a.component);
  });

  it("does not admit Tab focus when project navigation is disabled", () => {
    const f = fixture({ enabled: false });
    f.add("control", 0, 0, { focusInitial: true });
    expect(f.navigation.advance()).toBeNull();
    expect(f.events).toEqual([]);
  });

  it("ends a press the player did not let go of with On Press End alone, and takes the next one as usual", () => {
    const pad = (button: number): RawInputEvent => ({ kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [], buttons: [button] });
    for (const [press, end] of [
      [key("Enter", "down"), { kind: "key", tick: 0, code: "Enter", phase: "cancel" }],
      [pad(1), { ...pad(0), cancelled: true }],
      [pad(1), { kind: "gamepadDisconnect", tick: 0, gamepadIndex: 0 }],
    ] as Array<[RawInputEvent, RawInputEvent]>) {
      const f = fixture();
      f.add("a", 0, 0, { focusInitial: true });
      f.tick();
      f.tick([press]);
      f.tick([end]);
      f.tick();
      expect(f.events).toEqual(["a-focus:onFocusEnter", "a-focus:onPressStart", "a-focus:onPressEnd"]);
      f.tick([press]);
      f.tick([press.kind === "key" ? key("Enter", "up") : pad(0)]);
      expect(f.events.slice(3)).toEqual(["a-focus:onPressStart", "a-focus:onPressEnd", "a-focus:onFocusActivate", "a-focus:onClick"]);
    }
  });

  it("repeats held gamepad directions on the configured delay, wraps, and activates generic focus targets", () => {
    const f = fixture({ repeatDelay: 0.3, repeatInterval: 0.1, wrap: true });
    const a = f.add("a", 0, 0, { focusInitial: true });
    const b = f.add("b", 2, 0);
    const c = f.add("c", 4, 0);
    // A separate nonvisual target participates without adding button pointer behavior.
    c.component.destroyed = true;
    const target = f.world.createComponent({ guid: "generic", classId: "2DFocusTargetComponent" });
    c.actor.attachComponent(target);
    const pad = (x: number, button = 0): RawInputEvent => ({ kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [x, 0], buttons: [button] });
    f.tick();
    f.tick([pad(1)]);
    expect(f.navigation.getFocused()).toBe(b.component);
    f.tick([], 0.2);
    expect(f.navigation.getFocused()).toBe(b.component);
    f.tick([], 0.11);
    expect(f.navigation.getFocused()).toBe(target);
    f.tick([pad(0, 1)]);
    f.tick([pad(0, 0)]);
    expect(f.events).toContain("generic:onFocusActivate");
    expect(f.events).not.toContain("generic:onClick");
    f.tick([pad(1)]);
    expect(f.navigation.getFocused()).toBe(a.component);
  });

  it("uses selected input assets instead of built-in bindings, including a complete custom axis tap", () => {
    const f = fixture({ navigationInputGuid: "nav", activateInputGuid: "accept" }, {
      actions: [{ id: "accept", name: "Accept", bindings: [{ device: "key", code: "KeyF" }] }],
      axes: [{ id: "nav", name: "Menu", kind: "2d", bindings: [{ device: "key", code: "KeyL", component: "x" }] }],
    });
    const a = f.add("a", 0, 0, { focusInitial: true });
    const b = f.add("b", 2, 0);
    f.tick();
    f.tick([...tap("ArrowRight"), ...tap("Enter")]);
    expect(f.navigation.getFocused()).toBe(a.component);
    expect(f.events.some((event) => event.endsWith(":onClick"))).toBe(false);
    f.tick([...tap("KeyL"), ...tap("KeyF")]);
    expect(f.navigation.getFocused()).toBe(b.component);
    expect(f.events).toContain("b-focus:onClick");
  });

  it("resolves, of all the project's inputs, the two it reads", () => {
    const resolve = vi.spyOn(InputResolver.prototype, "resolve");
    try {
      const f = fixture({ navigationInputGuid: "nav", activateInputGuid: "accept" }, {
        actions: [{ id: "accept", name: "Accept", bindings: [{ device: "key", code: "KeyF" }] }, ...Array.from({ length: 20 }, (_, index) => ({ id: `action-${index}`, name: `Action ${index}`, bindings: [] }))],
        axes: [{ id: "nav", name: "Menu", kind: "2d", bindings: [{ device: "key", code: "KeyL", component: "x" }] }, { id: "walk", name: "Walk", kind: "2d", bindings: [{ device: "key", code: "KeyL", component: "x" }] }],
      });
      f.add("a", 0, 0, { focusInitial: true });
      f.tick();
      f.tick(tap("KeyL"));
      const navigations = resolve.mock.results.filter((_, index) => resolve.mock.contexts[index] !== f.resolver).map(({ value }) => Object.keys((value as ReturnType<InputResolver["resolve"]>).inputs).sort());
      expect(navigations).toEqual([["accept", "nav"], ["accept", "nav"]]);
    } finally { resolve.mockRestore(); }
  });
});
