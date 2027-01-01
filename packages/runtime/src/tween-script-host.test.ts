import { describe, expect, it, vi } from "vitest";
import { Actor, ActorComponent } from "@haptic/object-model";
import { identityTransform, renderTransformOf, setCustomEasingCurves } from "@haptic/core";
import { compileGraph, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { ScriptHost, type ScriptHostServices } from "./script-host";
import { TweenRuntime } from "./tween-runtime";

function harness() {
  const tweens = new TweenRuntime();
  const actor = new Actor({ classId: "Actor", guid: "owner" });
  const refresh = vi.fn(), teleport = vi.fn(), noteRenderTransform = vi.fn();
  const actors = new Map([[actor.guid, actor]]);
  const logs: string[] = [];
  const services: ScriptHostServices = {
    log: (_severity, _category, message) => { logs.push(message); }, print: () => {}, destroyActor: () => {}, executeConsoleCommand: () => ({ success: true, output: "" }),
    delay: async () => {}, reportError: error => { throw error; }, tween: request => tweens.start(request),
    refreshComponent: refresh, teleportActor: teleport, findActor: id => actors.get(id), noteRenderTransform,
  };
  const host = new ScriptHost(services);
  const ctx = host.createContext(actor, 0.5, 1);
  const component = (classId: string, variables: Record<string, unknown> = {}) => {
    const object = new ActorComponent({ classId, variables }); actor.attachComponent(object); return object;
  };
  return { actor, actors, logs, component, tweens, ctx, refresh, teleport, noteRenderTransform };
}

/** Whether a tween runs because of `start`. */
function starts(tweens: TweenRuntime, start: () => unknown): boolean {
  const before = tweens.size;
  void start();
  return tweens.size > before;
}

describe("Tween script targets", () => {
  it("writes retained scalar references and native color storage through the property refresh path", async () => {
    const { ctx, component, tweens, actor, refresh } = harness();
    const text = component("2DTextComponent", { color: [1, 1, 1] });
    const scalar = ctx.tweenValue(ctx.$variableReference(null, "$score", true), "float", 10, 20, 2, "linear");
    const color = ctx.tweenValue(ctx.$variableReference(text, "color"), "color", [1, 0, 0], [0, 0, 1], 2, "linear");
    tweens.advance(1);
    expect(actor.getVariable("$score")).toBe(15);
    expect(text.getVariable("color")).toEqual([0.5, 0, 0.5]);
    expect(refresh).toHaveBeenLastCalledWith(text, "color");
    tweens.advance(1);
    expect(await scalar).toBe(true); expect(await color).toBe(true);
    expect(ctx.$variableReference(component("2DRichTextComponent"), "appearProgress")).toBeNull();
  });

  it("says once that a tween whose Duration is not a number did not start", async () => {
    const { ctx, logs, actor, tweens } = harness();
    for (const duration of [Number.NaN, Number.NaN, Infinity]) {
      const over = ctx.tweenProperty(actor, "actor.position", "vec3", { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, duration, "linear");
      tweens.advance(0);
      expect(await over).toBe(true);
    }
    expect(actor.transform.position.x).toBe(0);
    expect(logs).toEqual(["Tween not started: its Duration is NaN, not a number of seconds."]);
  });

  it.each([
    ["A", { x: Number.NaN, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, "{x: NaN, y: 0, z: 0}"],
    ["B", { x: 0, y: 0, z: 0 }, { x: 0, y: Infinity, z: 0 }, "{x: 0, y: Infinity, z: 0}"],
  ])("says once that a tween whose %s is not finite did not start", async (name, a, b, shown) => {
    const { ctx, logs, actor, tweens } = harness();
    for (let i = 0; i < 2; i++) {
      const over = ctx.tweenProperty(actor, "actor.position", "vec3", a, b, 1, "linear");
      tweens.advance(0);
      expect(await over).toBe(true);
    }
    expect(logs).toEqual([`Tween not started: its ${name} is ${shown}, which it cannot tween.`]);
  });

  it("keeps an engine component's numbers when Set gets one that is not finite, and says so once", () => {
    const { ctx, logs, component } = harness();
    const text = component("2DTextComponent", { size: 24, color: [1, 1, 1], text: "Hi" });
    for (const value of [Number.NaN, Infinity]) {
      ctx.$setVariableOn(text, "size", value);
      ctx.$setVariableOn(text, "color", { x: 0, y: value, z: 0, w: 1 });
    }
    expect([text.getVariable("size"), text.getVariable("color")]).toEqual([24, [1, 1, 1]]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatch(/^Set .* got NaN, which is not a finite number, so the 2D Text component keeps its value\.$/);
    ctx.$setVariableOn(text, "size", 30);
    ctx.$setVariableOn(text, "text", "Bye");
    // A project's own variable takes any number.
    ctx.$setVariableOn(text, "mine", Infinity);
    expect([text.getVariable("size"), text.getVariable("text"), text.getVariable("mine")]).toEqual([30, "Bye", Infinity]);
  });

  it("setActorTransform stores a rotation of length 1, and none for a quaternion of length 0", () => {
    const { ctx, logs, actor } = harness();
    ctx.setActorTransform(actor, { rotation: { x: 0, y: 2, z: 0, w: 2 } } as never);
    expect(actor.transform.rotation).toEqual({ x: 0, y: expect.closeTo(Math.SQRT1_2, 12), z: 0, w: expect.closeTo(Math.SQRT1_2, 12) });
    expect(logs).toEqual([]);
    for (let i = 0; i < 2; i++) ctx.setActorTransform(actor, { rotation: { x: 0, y: 0, z: 0, w: 0 } } as never);
    expect(actor.transform.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(logs).toHaveLength(1);
  });

  it("tweens the component a default 2D actor holds, past others the actor has", async () => {
    const { ctx, tweens, refresh } = harness();
    const label = new Actor({ classId: "2DTextActor", guid: "label" });
    const add = (classId: string) => { const object = new ActorComponent({ classId, variables: {} }); label.attachComponent(object); return object; };
    const panel = add("2DPanelComponent"), text = add("2DTextComponent");
    const fade = ctx.tweenProperty(label, "overlay.opacity", "float", 1, 0, 2, "linear");
    const size = ctx.tweenProperty(label, "text.fontSize", "float", 10, 20, 2, "linear");
    tweens.advance(1);
    expect([text.getVariable("opacity"), text.getVariable("size"), panel.getVariable("opacity")]).toEqual([0.5, 15, 1]);
    expect(refresh).toHaveBeenCalledWith(text, "opacity");
    tweens.advance(1);
    expect([await fade, await size]).toEqual([true, true]);
    // Without its component, and on an actor of another kind, there is nothing to tween.
    text.destroyed = true;
    expect(starts(tweens, () => ctx.tweenProperty(label, "overlay.opacity", "float", 1, 0, 2, "linear"))).toBe(false);
    expect(starts(tweens, () => ctx.tweenProperty(new Actor({ classId: "MeshActor" }), "overlay.opacity", "float", 1, 0, 2, "linear"))).toBe(false);
  });

  it("eases a tween and Ease along a custom easing curve's baked table, and an unbaked one as Linear", async () => {
    const { ctx, tweens, actor } = harness();
    try {
      setCustomEasingCurves({ Square: Array.from({ length: 129 }, (_, index) => (index / 128) ** 2) });
      const done = ctx.tweenValue(ctx.$variableReference(null, "$score", true), "float", 0, 100, 2, "class:Square");
      tweens.advance(1);
      expect(actor.getVariable("$score")).toBe(25);
      tweens.advance(1);
      expect(await done).toBe(true);
      expect(actor.getVariable("$score")).toBe(100);
      expect(ctx.easeAlpha("class:Square", 0.5)).toBe(0.25);
      expect(ctx.easeAlpha("class:Gone", 0.5)).toBe(0.5);
    } finally { setCustomEasingCurves({}); }
  });

  it("compiles explicit missing targets without falling back to the caller's variable or transform", async () => {
    const { ctx, actor, tweens } = harness();
    const registry = createDefaultNodeRegistry();
    const node = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode =>
      ({ id, typeId, properties, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties) });
    const edge = (source: string, sourcePin: string, target: string, targetPin: string) =>
      ({ id: `${source}:${target}:${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin });
    actor.setVariable("$score", 3);
    actor.setVariable("$Other", null);
    const variable = node("variable", "variables.get", { variableName: "score", typeId: "float", classId: "Actor" });
    const graph: LogicGraph = { id: "targets", kind: "event", nodes: [node("entry", "flow.entry"),
      node("owner", "variables.get", { variableName: "Other", typeId: "object", typeClassId: "Actor", implicitSelf: true }),
      variable, node("tween", "tween.float", { "default:a": 10, "default:b": 20, "default:duration": 1 }),
      node("done", "debug.log", { "default:message": "completed" })],
      edges: [edge("entry", "execOut", "tween", "execIn"), edge("owner", "value", "variable", "target"),
        edge("variable", "value", "tween", "target"), edge("tween", "execOut", "done", "execIn")] };
    const run = () => {
      const compiled = compileGraph(graph, { assetGuid: "missing-tween-target", registry });
      const source = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
      return new Function(`${source}\nreturn run;`)()(ctx) as Promise<void>;
    };
    const completed = vi.fn(); ctx.log = completed;
    const missing = run();
    tweens.advance(1);
    await missing;
    expect(actor.getVariable("$score")).toBe(3);
    expect(completed).toHaveBeenCalledOnce();
    completed.mockClear();

    variable.properties.implicitSelf = true;
    variable.pins = registry.get(variable.typeId)!.pins(variable.properties);
    graph.edges = graph.edges.filter((entry) => entry.targetNodeId !== "variable");
    const implicit = run();
    expect(actor.getVariable("$score")).toBe(10);
    tweens.advance(1); await implicit;
    expect(actor.getVariable("$score")).toBe(20);
    expect(completed).toHaveBeenCalledOnce();

    graph.nodes = [node("entry", "flow.entry"),
      node("owner", "variables.get", { variableName: "Other", typeId: "object", typeClassId: "Actor", implicitSelf: true }),
      node("tween", "tween.actorPosition", {
        "default:a": { x: 10, y: 0, z: 0 }, "default:b": { x: 20, y: 0, z: 0 }, "default:duration": 0,
      }), node("done", "debug.log", { "default:message": "completed" })];
    graph.edges = [edge("entry", "execOut", "tween", "execIn"), edge("owner", "value", "tween", "target"),
      edge("tween", "execOut", "done", "execIn")];
    completed.mockClear();
    const lost = run();
    expect(completed).not.toHaveBeenCalled();
    tweens.advance(0); await lost;
    expect(actor.transform.position).toEqual({ x: 0, y: 0, z: 0 });
    expect(completed).toHaveBeenCalledOnce();

    // Unwired, the Actor Target reads Self.
    graph.edges = graph.edges.filter((entry) => entry.targetPinId !== "target");
    const moved = run();
    tweens.advance(0); await moved;
    expect(actor.transform.position).toEqual({ x: 20, y: 0, z: 0 });
  });

  it("makes named property tweens and ordinary writable references replace each other", async () => {
    const { ctx, component, tweens } = harness();
    const text = component("2DTextComponent", { size: 12 });
    const named = ctx.tweenProperty(text, "text.fontSize", "float", 12, 20, 2, "linear");
    const ref = ctx.tweenValue(ctx.$variableReference(text, "size"), "float", 8, 16, 2, "linear");
    tweens.advance(1);
    expect(await named).toBe(true);
    expect(text.getVariable("size")).toBe(12);
    tweens.advance(1); expect(await ref).toBe(true);
  });

  it("refreshes a component only for tween steps that change a stored field", async () => {
    const { ctx, component, tweens, refresh } = harness();
    const text = component("2DTextComponent", { size: 12, wrapWidth: 100, wrapHeight: 40 });
    const held = ctx.tweenProperty(text, "text.fontSize", "float", 12, 12, 2, "linear");
    // Only the width changes; the pair refreshes once per step under its compound name.
    const wrap = ctx.tweenProperty(text, "text.wrapSize", "vec2", { x: 100, y: 40 }, { x: 300, y: 40 }, 2, "linear");
    tweens.advance(1);
    expect(refresh.mock.calls).toEqual([[text, "text.wrapSize"]]);
    tweens.advance(1);
    expect(await Promise.all([held, wrap])).toEqual([true, true]);
    expect(refresh.mock.calls).toEqual([[text, "text.wrapSize"], [text, "text.wrapSize"]]);
    expect(text.getVariable("wrapWidth")).toBe(300);
  });

  it("updates compound layout and text fields together and respects content sizing", async () => {
    const { ctx, component, tweens, refresh } = harness();
    const box = component("2DOverlayBoxComponent", { widthMode: "fixed", heightMode: "content", width: 4, height: 3 });
    const text = component("2DRichTextComponent");
    const pending = [
      ctx.tweenProperty(box, "layout.size", "vec2", { x: 4, y: 3 }, { x: 8, y: 9 }, 2, "linear"),
      ctx.tweenProperty(text, "text.wrapSize", "vec2", { x: 100, y: 40 }, { x: 300, y: 80 }, 2, "linear"),
    ];
    tweens.advance(1);
    expect(box.getVariable("width")).toBe(6); expect(box.getVariable("height")).toBe(3);
    expect(text.getVariable("wrapWidth")).toBe(200); expect(text.getVariable("wrapHeight")).toBe(60);
    expect(refresh).toHaveBeenCalledWith(text, "text.wrapSize");
    tweens.advance(1); expect(await Promise.all(pending)).toEqual([true, true]);
  });

  it("clamps opacity overshoot while keeping independent tint animation", async () => {
    const { ctx, component, tweens } = harness();
    const text = component("2DRichTextComponent");
    const opacity = ctx.tweenProperty(text, "overlay.opacity", "float", 0, 1, 2, "backOut");
    const tint = ctx.tweenProperty(text, "overlay.tint", "color", [1, 0, 0, 1], [0, 1, 0, 1], 2, "linear");
    tweens.advance(1.5);
    expect(text.getVariable("opacity")).toBe(1);
    expect(text.getVariable("tint")).toEqual([0.25, 0.75, 0, 1]);
    tweens.advance(0.5); expect(await opacity).toBe(true); expect(await tint).toBe(true);
    expect(starts(tweens, () => ctx.tweenProperty(component("MovementComponent"), "overlay.opacity", "float", 0, 1, 1, "linear"))).toBe(false);
  });

  it("fades a container's own Opacity, which has no Tint", async () => {
    const { ctx, component, tweens, refresh } = harness();
    const box = component("2DGridPanelComponent");
    const fade = ctx.tweenProperty(box, "overlay.opacity", "float", 1, 0, 2, "linear");
    tweens.advance(1);
    expect(box.getVariable("opacity")).toBe(0.5);
    expect(refresh).toHaveBeenCalledWith(box, "opacity");
    tweens.advance(1); expect(await fade).toBe(true);
    expect(starts(tweens, () => ctx.tweenProperty(box, "overlay.tint", "color", [1, 1, 1, 1], [0, 0, 0, 1], 1, "linear"))).toBe(false);
    expect(starts(tweens, () => ctx.tweenProperty(component("2DSpacerComponent"), "overlay.opacity", "float", 1, 0, 1, "linear"))).toBe(false);
  });

  it("routes actor writes through physics and component transforms through render refresh", async () => {
    const { ctx, actor, component, tweens, refresh, teleport } = harness();
    const mesh = component("MeshComponent");
    const a = identityTransform(), b = identityTransform(); b.position.x = 4; b.scale.y = 3;
    const transform = ctx.tweenProperty(actor, "actor.transform", "transform", a, b, 2, "linear", "local");
    const position = ctx.tweenProperty(mesh, "component.position", "vec3", { x: 0, y: 0, z: 0 }, { x: 8, y: 0, z: 0 }, 2, "linear", "world");
    tweens.advance(1);
    expect(actor.transform.position.x).toBe(2);
    expect(actor.transform.scale.y).toBe(2);
    expect(mesh.transform.position.x).toBe(2);
    expect(teleport).toHaveBeenCalledWith(actor);
    expect(refresh).toHaveBeenCalledWith(mesh, "transform");
    const replacement = ctx.tweenProperty(actor, "actor.scale", "vec3", { x: 1, y: 1, z: 1 }, { x: 2, y: 2, z: 2 }, 0, "linear");
    tweens.advance(1);
    expect([await transform, await replacement, await position]).toEqual([true, true, true]);
  });

  it("keeps child world endpoints independent of trigger order and live parent changes", async () => {
    const { ctx, actor, actors, tweens } = harness();
    const child = new Actor({ classId: "Actor", guid: "child", variables: { parentId: actor.guid } });
    actors.set(child.guid, child);
    const mesh = new ActorComponent({ classId: "MeshComponent" });
    child.attachComponent(mesh);
    const vector = (x: number) => ({ x, y: 0, z: 0 });
    // Start deepest first, so insertion order would use the previous parent pose.
    const pending = [
      ctx.tweenProperty(mesh, "component.position", "vec3", vector(200), vector(400), 2, "linear", "world"),
      ctx.tweenProperty(child, "actor.position", "vec3", vector(100), vector(200), 2, "linear", "world"),
      ctx.tweenProperty(actor, "actor.position", "vec3", vector(0), vector(10), 2, "linear"),
    ];
    tweens.advance(1);
    expect(actor.transform.position.x + child.transform.position.x).toBeCloseTo(150);
    expect(actor.transform.position.x + child.transform.position.x + mesh.transform.position.x).toBeCloseTo(300);
    const ancestor = new Actor({ classId: "Actor", guid: "ancestor" });
    actors.set(ancestor.guid, ancestor);
    actor.setVariable("parentId", ancestor.guid);
    pending.push(ctx.tweenProperty(ancestor, "actor.position", "vec3", vector(10), vector(20), 1, "linear", "world"));
    tweens.advance(1);
    expect(ancestor.transform.position.x).toBe(20);
    expect(ancestor.transform.position.x + actor.transform.position.x + child.transform.position.x).toBeCloseTo(200);
    expect(ancestor.transform.position.x + actor.transform.position.x + child.transform.position.x + mesh.transform.position.x).toBeCloseTo(400);
    expect(await Promise.all(pending)).toEqual([true, true, true, true]);
  });

  it("tweens and sets a Scene Layer actor's and component's render transform, noting each write, and ignores world actors", async () => {
    const { ctx, actor, component, tweens, noteRenderTransform } = harness();
    actor.sceneLayerId = "hud";
    const panel = component("2DPanelComponent");
    const moved = ctx.tweenProperty(actor, "renderTransform.translation", "vec2", { x: 0, y: 0 }, { x: 4, y: -2 }, 2, "linear");
    const turned = ctx.tweenProperty(panel, "renderTransform.rotation", "float", 0, 90, 2, "linear");
    // A layout box component, which draws nothing itself, takes one too: it turns what it holds.
    const box = component("2DVerticalBoxComponent");
    const grown = ctx.tweenProperty(box, "renderTransform.scale", "vec2", { x: 1, y: 1 }, { x: 2, y: 3 }, 2, "linear");
    tweens.advance(1);
    expect(actor.getVariable("renderTransform")).toEqual(renderTransformOf({ translation: [2, -1] }));
    expect(panel.getVariable("renderTransform")).toEqual(renderTransformOf({ rotation: 45 }));
    expect(box.getVariable("renderTransform")).toEqual(renderTransformOf({ scale: [1.5, 2] }));
    expect(noteRenderTransform).toHaveBeenCalledWith(actor);
    expect(noteRenderTransform).toHaveBeenCalledWith(panel);
    expect(noteRenderTransform).toHaveBeenCalledWith(box);
    tweens.advance(1);
    expect(await moved).toBe(true); expect(await turned).toBe(true); expect(await grown).toBe(true);
    // A rotation tween takes a Float, a translation a Vector2.
    expect(starts(tweens, () => ctx.tweenProperty(actor, "renderTransform.rotation", "vec2", { x: 0, y: 0 }, { x: 1, y: 1 }, 1, "linear"))).toBe(false);
    ctx.setRenderTransformValue(panel, "pivot", { x: 0, y: 1 });
    ctx.setRenderTransform(actor, { x: 1, y: 0 }, 30, { x: 2, y: 2 }, { x: 10, y: 0 }, { x: 0.5, y: 0.5 });
    expect(ctx.getRenderTransform(actor)).toEqual({ translation: { x: 1, y: 0 }, rotation: 30, scale: { x: 2, y: 2 }, shear: { x: 10, y: 0 }, pivot: { x: 0.5, y: 0.5 } });
    expect(ctx.getRenderTransform(panel).pivot).toEqual({ x: 0, y: 1 });
    // Back to defaults: the block is cleared.
    ctx.setRenderTransform(actor, { x: 0, y: 0 }, 0, { x: 1, y: 1 }, { x: 0, y: 0 }, { x: 0.5, y: 0.5 });
    expect(actor.getVariable("renderTransform")).toBeUndefined();
    noteRenderTransform.mockClear();
    const world = new Actor({ classId: "Actor", guid: "world" });
    ctx.setRenderTransformValue(world, "rotation", 10);
    expect(world.getVariable("renderTransform")).toBeUndefined();
    expect(noteRenderTransform).not.toHaveBeenCalled();
  });
});
