import { appendFileSync } from "node:fs";
import { it } from "vitest";
import { Actor, ActorComponent } from "@haptic/object-model";
import { evaluateBehaviourTree, type BehaviourTreeDocument, type BtEvalState } from "@haptic/behaviour-tree";
import { ScriptHost, type ScriptHostServices } from "./script-host";

const out = (name: string, value: number, unit = "ms") => appendFileSync(process.env.SWEEP_OUT!, JSON.stringify({ name, value, unit }) + "\n");
const services = (extras: Partial<ScriptHostServices> = {}): ScriptHostServices => ({
  log: () => {}, print: () => {}, destroyActor: () => {}, executeConsoleCommand: () => ({ success: true, output: "" }), delay: async () => {}, reportError: () => {}, ...extras,
} as ScriptHostServices);
/** The median of 15 rounds after 5 unmeasured. */
const timed = (name: string, run: () => void) => {
  const times: number[] = [];
  for (let round = 0; round < 20; round++) { const start = performance.now(); run(); if (round >= 5) times.push(performance.now() - start); }
  out(name, times.sort((a, b) => a - b)[7]!);
};
const N = 100_000;

it("component variable writes and reads", () => {
  const actor = new Actor({ classId: "Hero" });
  const add = (classId: string) => { const c = new ActorComponent({ classId }); actor.attachComponent(c); return c; };
  const camera = add("CameraComponent"), mirror = add("MirrorComponent"), light = add("LightComponent"), own = add("Lens");
  const ctx = new ScriptHost(services()).createContext(actor, 0, 0);
  const each: Array<[string, ActorComponent, string]> = [["camera fov (ranged in both)", camera, "fieldOfView"], ["mirror width (ranged after)", mirror, "width"],
    ["mirror update rate (unranged on a ranged class)", mirror, "updateRate"], ["light intensity (unranged)", light, "intensity"], ["project component", own, "power"]];
  for (const [label, component, key] of each) {
    timed(`write 100k changing: ${label}`, () => { for (let i = 0; i < N; i++) ctx.setVariableOn(component, key, 10 + (i % 100)); });
    timed(`write 100k held: ${label}`, () => { for (let i = 0; i < N; i++) ctx.setVariableOn(component, key, 50); });
  }
  const sprite = add("SpriteComponent"), text = add("2DTextComponent");
  timed("write 100k changing: list property (mirror reflects)", () => { for (let i = 0; i < N; i++) ctx.setVariableOn(mirror, "reflects", i & 1 ? "everything" : "environment"); });
  timed("write 100k held: list property (mirror reflects)", () => { for (let i = 0; i < N; i++) ctx.setVariableOn(mirror, "reflects", "everything"); });
  const tints = [{ x: 1, y: 0.5, z: 0, w: 1 }, { x: 0.5, y: 0.5, z: 0, w: 1 }];
  timed("write 100k changing: sprite tint (colour)", () => { for (let i = 0; i < N; i++) ctx.setVariableOn(sprite, "tint", tints[i & 1]); });
  timed("write 100k changing: text string", () => { for (let i = 0; i < N; i++) ctx.setVariableOn(text, "text", i & 1 ? "10" : "20"); });
  timed("write 100k changing: text size", () => { for (let i = 0; i < N; i++) ctx.setVariableOn(text, "size", 10 + (i & 15)); });
  let sum = 0;
  timed("read 100k: mirror width", () => { for (let i = 0; i < N; i++) sum += ctx.getVariableFrom(mirror, "width") as number; });
  timed("read 100k: project component", () => { for (let i = 0; i < N; i++) sum += ctx.getVariableFrom(own, "power") as number; });
  timed("write 100k actor variable", () => { for (let i = 0; i < N; i++) ctx.setVariable("Health", i); });
  timed("read 100k actor variable", () => { for (let i = 0; i < N; i++) sum += ctx.getVariable("Health") as number; });
  timed("Set Light Intensity 100k", () => { for (let i = 0; i < N; i++) ctx.setLightIntensity(actor, i % 7); });
  if (!Number.isFinite(sum)) throw new Error("reads");
}, 120_000);

it("behaviour trees with services", () => {
  const plain = { children: [], decorators: [], services: [], properties: {} };
  const service = (id: string, key: string) => ({ id, classId: "bt.service.setBlackboard", intervalMs: 100, randomDeviationMs: 0, properties: { key, value: true } });
  const tree = { name: "Guard", rootId: "root", blackboardGuid: "board", nodes: [
    { ...plain, id: "root", kind: "selector", classId: "bt.composite.selector", children: ["chase", "patrol"], services: [service("s1", "a"), service("s2", "b")] },
    { ...plain, id: "chase", kind: "task", classId: "bt.task.wait", properties: { durationMs: 400 },
      decorators: [{ id: "seen", classId: "bt.decorator.blackboardIsSet", abortMode: "both", observedKeys: ["seen"], properties: { key: "seen" } }] },
    { ...plain, id: "patrol", kind: "sequence", classId: "bt.composite.sequence", children: ["w1", "w2", "w3"], services: [service("s3", "c")] },
    ...["w1", "w2", "w3"].map((id) => ({ ...plain, id, kind: "task", classId: "bt.task.wait", properties: { durationMs: 250 } })),
  ] } as unknown as BehaviourTreeDocument;
  let states: Array<BtEvalState | null> = Array.from({ length: 500 }, () => null);
  timed("500 trees with 3 services, 60 ticks", () => {
    for (let tick = 0; tick < 60; tick++) states = states.map((state) => evaluateBehaviourTree(tree, state?.status === "running" ? state : null, 1 / 60));
  });
}, 120_000);
