import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildNodeApi,
  nodeApiCompiler,
  NodeRegistry,
  NODE_API_EXCLUDED_CATEGORIES,
  NODE_API_NAMESPACES,
  nodeApiManifest,
  nodeApiMathFunctions,
  type NodeApiManifest,
} from "@haptic/scripting";
import { codeMemberBasesOf } from "@haptic/object-model";
import { createDefaultNodeRegistry } from "./index";

/**
 * The committed list of every function Code can call and every node it cannot, with the reason.
 * A new, renamed or changed node changes it, so the change is deliberate: rerun this test with
 * HAPTIC_UPDATE_NODE_API_MANIFEST=1 to write it, and review the diff (the docs reference page reads it).
 */
const MANIFEST = new URL("./node-api-manifest.json", import.meta.url);

/** One line per function and per excluded node, so a change reads as a one-line diff. */
function manifestText(manifest: NodeApiManifest): string {
  const rows = (entries: readonly unknown[]) => entries.map((entry) => `    ${JSON.stringify(entry)}`).join(",\n");
  return `{\n  "functions": [\n${rows(manifest.functions)}\n  ],\n  "excluded": [\n${rows(manifest.excluded)}\n  ]\n}\n`;
}

describe("the node API", () => {
  const registry = createDefaultNodeRegistry();
  const api = buildNodeApi(registry);

  it("is the committed manifest", () => {
    const built = nodeApiManifest(api, codeMemberBasesOf);
    if (process.env.HAPTIC_UPDATE_NODE_API_MANIFEST === "1") writeFileSync(MANIFEST, manifestText(built));
    const committed = JSON.parse(readFileSync(MANIFEST, "utf8")) as NodeApiManifest;
    expect(built).toEqual(committed);
  });

  it("compiles an engine member when its code is first read, once, and describes it without that", () => {
    const compiled: string[] = [];
    const counted = new NodeRegistry();
    counted.registerAll(registry.list().map((def) => def.id !== "variables.get" ? def
      : { ...def, codegen: (ctx) => { compiled.push(ctx.node.typeId); return def.codegen(ctx); } }));
    const member = nodeApiCompiler(counted)("variables.get", {
      variableName: "Visible", typeId: "bool", classId: "SceneComponent", implicitSelf: false, scope: "member", propertyKey: "visible",
    }, "SceneComponent.Visible");
    expect(member).toMatchObject({ params: 1, signature: { params: [], returns: "Bool" } });
    expect(compiled).toEqual([]);
    const { source } = member;
    const times = compiled.length;
    expect(times).toBeGreaterThan(0);
    expect(source).toContain("return function (ctx, __arg_0)");
    expect(member.usesContext).toBe(true);
    expect(member.async).toBe(false);
    expect(compiled).toHaveLength(times);
  });

  it("decides about every node: exposed once or excluded with a reason", () => {
    // Hand-written functions are no node's.
    const exposed = api.functions.filter((fn) => !fn.handWritten).map((fn) => fn.id);
    const excluded = api.excluded.map((entry) => entry.id);
    expect(new Set(exposed).size).toBe(exposed.length);
    expect(exposed.filter((id) => excluded.includes(id))).toEqual([]);
    expect([...exposed, ...excluded].sort()).toEqual(registry.list().map((def) => def.id).sort());
    for (const entry of api.excluded) expect(entry.reason.trim(), entry.id).not.toBe("");
  });

  it("decides which classes have each function on this when its target is typed Object", () => {
    // A target typed Object would make the function a member of every Code class (a Game Instance's
    // this.setRenderTransform()): its node states the classes it works on in targetClasses, ["Object"] when all.
    const undecided = api.functions.filter((fn) => fn.selfParam && fn.params[fn.selfParam.index]!.type === "Object"
      && registry.get(fn.id)?.targetClasses === undefined).map((fn) => fn.id);
    expect(undecided).toEqual([]);
    const thisOf = (id: string) => api.functions.find((fn) => fn.id === id)?.selfParam?.classIds;
    expect(thisOf("scene-layer.setRenderTransformTranslation")).toEqual(["SceneLayerActor", "ActorComponent"]);
    expect(thisOf("tween.renderTransformScale")).toEqual(["SceneLayerActor", "ActorComponent"]);
    expect(thisOf("object.getDisplayName")).toEqual(["Object"]);
    // A target typed with its class needs no list.
    expect(thisOf("transform.getLocation")).toEqual(["Actor"]);
  });

  it("lists for each function the bases a Code asset can extend that have it on this, none where no Code class is its target", () => {
    const memberOf = new Map(nodeApiManifest(api, codeMemberBasesOf).functions.map((fn) => [fn.id, fn.memberOf]));
    // An Actor's function: Actor and every Code-extendable base deriving from it, the world default actor classes
    // included. A 2D default actor's id starts with a digit, which `extends` cannot name, so no Code class is one.
    const actorBases = memberOf.get("transform.getLocation") ?? [];
    expect(actorBases.slice(0, 5)).toEqual(["Actor", "RenderTargetCapture", "SceneLayerActor", "SceneLayerActorSwitcher", "SceneStreamingActor"]);
    expect(actorBases).toEqual(expect.arrayContaining(["MeshActor", "LightActor", "Text3DActor"]));
    expect(actorBases).not.toContain("2DTextActor");
    expect(actorBases).not.toContain("ActorComponent");
    expect(memberOf.get("scene-layer.setRenderTransformTranslation")).toEqual(["SceneLayerActor", "SceneLayerActorSwitcher", "ActorComponent"]);
    // A Light Component's: no Code class is one, so it is a member of none.
    expect(api.functions.find((fn) => fn.id === "light.setIntensity")?.selfParam?.classIds).toEqual(["LightComponent"]);
    expect(memberOf.has("light.setIntensity")).toBe(true);
    expect(memberOf.get("light.setIntensity")).toBeUndefined();
    expect(memberOf.get("material.getPostProcessEntry")).toBeUndefined();
  });

  it("puts every function's object first today, which this. completion's caret does not rely on", () => {
    // Completion and the stubs leave out selfParam.index whatever it is; this pins that none is elsewhere yet,
    // so a node that changes it is noticed and its member checked.
    expect(api.functions.filter((fn) => fn.selfParam && fn.selfParam.index !== 0).map((fn) => fn.id)).toEqual([]);
  });

  it("lets a call leave out only trailing parameters: a defaulted one before a required one takes undefined", () => {
    // Arguments are positional: leaving out a parameter a required one follows would shift the rest.
    const leading = api.functions.filter((fn) => fn.params.some((param, index) =>
      param.optional && fn.params.slice(index + 1).some((next) => !next.optional)));
    expect(leading.map((fn) => fn.id)).toEqual([]);
    const passUndefined = api.functions.filter((fn) => fn.params.some((param) => param.undefinedForDefault));
    // Canvas to Drawn Location's and Drawn to Canvas Location's Target (Self when left out) precedes the location.
    // Get Direction to Actor's Target (Self when left out) precedes its Other Actor, as Get Distance to's does; Get Tile's,
    // Set Tile's and Clear Tile's Layer (empty: the first layer) precedes the cell.
    expect(passUndefined).toHaveLength(52);
    const shape = (id: string) => api.functions.find((fn) => fn.id === id)!.params
      .map((param) => `${param.name}${param.optional ? "?" : param.undefinedForDefault ? " | undefined" : ""}`);
    expect(shape("transform.setLocation")).toEqual(["target | undefined", "location", "teleport?"]);
    expect(shape("material.setFloatParameter")).toEqual(["target", "name | undefined", "value"]);
    // Trailing parameters with defaults can still be left out.
    expect(shape("physics.addImpulse")).toEqual(["target | undefined", "impulse", "strength?"]);
  });

  it("names every category: a namespace, or the reason it has none", () => {
    const categories = [...new Set(registry.list().map((def) => def.category))];
    expect(categories.filter((category) => !(category in NODE_API_NAMESPACES) && !(category in NODE_API_EXCLUDED_CATEGORIES))).toEqual([]);
    expect(Object.keys(NODE_API_NAMESPACES).filter((category) => category in NODE_API_EXCLUDED_CATEGORIES)).toEqual([]);
  });

  it("has no two functions of one name in a namespace, nor in Math", () => {
    const calls = api.functions.map((fn) => `${fn.namespace}.${fn.name}`);
    expect(calls.filter((call, index) => calls.indexOf(call) !== index)).toEqual([]);
    expect(() => nodeApiMathFunctions(api, new Set(Object.getOwnPropertyNames(Math)))).not.toThrow();
  });

  it("generates each function as one valid JavaScript expression", () => {
    const latent = new Function("__latent", "return 0;");
    for (const fn of api.functions) {
      // Each is the right side of a module constant; it must parse as an expression on its own.
      expect(() => new Function("__latent", `"use strict"; return ${fn.source};`), fn.id).not.toThrow();
      expect(typeof new Function("__latent", `"use strict"; return ${fn.source};`)(latent), fn.id).toBe("function");
    }
    expect(api.latentDriver).toMatch(/^var __latent = /);
  });

  it("returns Cast to's Result whichever exec output runs, and takes every operand of an operand-typed function", () => {
    type Fn = (ctx: unknown, ...args: unknown[]) => unknown;
    const load = (id: string) => new Function("__latent", `"use strict"; return ${api.functions.find((fn) => fn.id === id)!.source};`)(
      new Function("__latent", "return 0;"),
    ) as Fn;
    const castToObject = load("casting.cast");
    const ctx = { isA: (object: { classId?: string } | null, classId: string) => object?.classId === classId };
    const hero = { classId: "Hero" };
    expect(castToObject(ctx, hero, "Hero")).toBe(hero);
    expect(castToObject(ctx, { classId: "Rock" }, "Hero")).toBeNull();
    expect(castToObject(ctx, null, "Hero")).toBeNull();
    // The dispatcher reads every argument's kind, so Add's Float B default of 1 never stands in for a missing one.
    const add = load("math.add");
    expect(add({}, 2, 3)).toBe(5);
    expect(() => add({}, 2)).toThrow(TypeError);
    expect(api.functions.find((fn) => fn.id === "math.add")!.params.map((param) => param.optional)).toEqual([false, false]);
  });
});
