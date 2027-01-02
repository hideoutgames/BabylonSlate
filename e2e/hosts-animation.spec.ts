import { expect, test } from "@playwright/test";
import { ANIM_EXIT_TIME_REACHED_TYPE, ANIM_RULE_ENTER_NODE_ID, animGraphMembersFromVariables, createDefaultAnimationObjectGraph, createDefaultTransitionRuleGraph, type AnimGraphVariable, type AnimTransition } from "../packages/anim-graph/src/index";
import { gExec, getVar, gNode, gWire, printString } from "../apps/editor/src/lib/feature-test/graph";
import { playerNode, poseGraph, stateMachineGraph, type FeatureTestClip } from "../apps/editor/src/lib/feature-test/anim-pose-graphs";
import { animationHeaderSummary, type AnimationPayload } from "../packages/assets/src/animation-payload";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { normalizeModelPayload } from "../packages/assets/src/model-payload";
import { boxMesh, sceneGlb } from "../packages/assets/src/test-support/collision-glb";
import { withFixtureClips } from "../packages/assets/src/test-support/glb-fixtures";
import { createActor, createMeshComponent, identitySerializedTransform, type SerializedGraph } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent, type GameHost } from "./four-hosts";
import { gameFrames, useExactFrames, type GameFrame } from "./game-log";

const id = (kind: number, index: number) => `${kind}0000000-0000-4000-8000-00000000000${index}`;
const MODEL = id(5, 1), LIFT = id(5, 2), REACH = id(5, 3), HOP = id(5, 4), TRAVEL = id(5, 5), SPEEDS = id(5, 6), RIG_GRAPH = id(6, 1), WALK_GRAPH = id(6, 2);

/** An arm on a post, in metres. Each clip lasts a second: Lift raises the arm by 1, Reach moves it out by 1, Hop raises it by 3. */
const rig = () => withFixtureClips(sceneGlb([
  { name: "Post", mesh: boxMesh([0.1, 0.1, 0.1]), children: [1] },
  { name: "Arm", mesh: boxMesh([0.1, 0.1, 0.1]) },
], { materials: [{ name: "Grey" }] }), Object.fromEntries(Object.entries({ Lift: [0, 1, 0], Reach: [0, 0, 1], Hop: [0, 3, 0], Travel: [0, 0, 0] }).map(([name, to]) =>
  [name, [{ target: { node: 1, path: "translation" }, times: [0, 1], values: [[0, 0, 0], to] }]])));
const clip = (assetGuid: string, clipName: string): FeatureTestClip => ({ assetGuid, clipName, durationMs: 1000 });

const GO: AnimGraphVariable = { id: "go", name: "Go", typeId: "bool", defaultValue: false };
const SPEED: AnimGraphVariable = { id: "speed", name: "Speed", typeId: "float", defaultValue: 0 };
/** A transition once `variable` is `value`, or once the state's clip has played through. */
function when(from: string, to: string, blendSeconds: number, priority: number, rule: { variable: AnimGraphVariable; value: boolean } | "played"): AnimTransition {
  const graph = createDefaultTransitionRuleGraph();
  if (rule === "played") graph.nodes.push(gNode("played", ANIM_EXIT_TIME_REACHED_TYPE, 0, 0, { exitTime: 1 }));
  else {
    graph.nodes.push(getVar("value", animGraphMembersFromVariables([rule.variable])[0]!, 0, 0));
    if (!rule.value) graph.nodes.push(gNode("not", "boolean.not", 200, 0));
  }
  const last = rule === "played" ? ["played", "value"] : rule.value ? ["value", "value"] : ["not", "out"];
  if (rule !== "played" && !rule.value) graph.edges.push(gWire("value", "value", "not", "in"));
  graph.edges.push(gWire(last[0]!, last[1]!, ANIM_RULE_ENTER_NODE_ID, "value"));
  return { id: `${from}-${to}`, fromStateId: from, toStateId: to, blendSeconds, priority, ruleGraph: graph };
}
/** The Animation Object that prints each Animation Event it hears. */
function hearing(): SerializedGraph {
  const graph = createDefaultAnimationObjectGraph();
  // Print is left out of an exported game unless its Node State says otherwise.
  const heard = (node: string, y: number, text: string) => { const print = printString(node, 300, y, text); return { ...print, data: { ...print.data, enabledState: "enabled" } }; };
  return { ...graph,
    nodes: [...graph.nodes, gNode("quarter", "anim.event.notify", 0, 400, { eventName: "Quarter" }), heard("heard", 400, "heard Quarter"),
      gNode("window", "anim.event.notify", 0, 600, { eventName: "Window", window: true }), heard("began", 600, "heard Window begin"), heard("ended", 700, "heard Window end")],
    edges: [...graph.edges, gExec("quarter", "heard"), gWire("window", "begin", "began", "execIn"), gWire("window", "end", "ended", "execIn")] };
}

const files = async () => {
  const animation = (guid: string, clipName: string, extra: Partial<AnimationPayload> = {}) => {
    const payload = { clipName, modelGuid: MODEL, skeletonGuid: null, durationMs: 1000, clipDurationMs: 1000, ...extra };
    return encodeAssetDocument({ guid, name: clipName, type: "Animation", version: 1, payload: payload as unknown as Record<string, unknown> }, { headerMeta: animationHeaderSummary(payload) });
  };
  const slotted = (root: string, nodes: Parameters<typeof poseGraph>[2], edges: Parameters<typeof poseGraph>[3] = []) =>
    poseGraph("3d", "slot", [...nodes, gNode("slot", "anim.pose.slot", 500, 80, { slotName: "Body" })], [...edges, gWire(root, "pose", "slot", "source")]);
  const graph = { ...stateMachineGraph("3d", { name: "Rig", skeletonGuid: null, entryStateId: "idle", variables: [GO, SPEED],
    states: [
      { id: "idle", name: "Idle", position: { x: 0, y: 0 }, stateGraph: slotted("lift", [playerNode("3d", "lift", 60, 80, clip(LIFT, "Lift"))]) },
      { id: "move", name: "Move", position: { x: 400, y: 0 }, stateGraph: slotted("speeds", [getVar("get-speed", animGraphMembersFromVariables([SPEED])[0]!, 0, 200), gNode("speeds", "anim.pose.blendSpacePlayer", 200, 80, { assetGuid: SPEEDS, loop: true })],
        [gWire("get-speed", "value", "speeds", "x")]) },
      { id: "once", name: "Once", position: { x: 800, y: 0 }, stateGraph: slotted("reach", [playerNode("3d", "reach", 60, 80, clip(REACH, "Reach"), { loop: false, playRate: 4 })]) },
    ],
    transitions: [when("idle", "move", 0.25, 0, { variable: GO, value: true }), when("move", "once", 0.1, 0, { variable: GO, value: false }), when("once", "idle", 0.2, 0, "played")],
  }), animationObject: hearing() };
  const walk = stateMachineGraph("3d", { name: "Walk", skeletonGuid: null, entryStateId: "walk", variables: [], transitions: [],
    states: [{ id: "walk", name: "Walk", position: { x: 0, y: 0 }, stateGraph: poseGraph("3d", "travel", [playerNode("3d", "travel", 60, 80, clip(TRAVEL, "Travel"))]) }] });
  const space = { skeletonGuid: null, previewModelGuid: null, axes: [{ name: "Speed", min: 0, max: 100, gridDivisions: 4, smoothingSeconds: 0.1, wrap: false }],
    samples: [{ animationGuid: LIFT, x: 0, y: 0, rateScale: 1 }, { animationGuid: REACH, x: 100, y: 0, rateScale: 2 }], eventMode: "highestWeight" };
  const model = normalizeModelPayload({ materialSlots: [{ index: 0, name: "Grey", materialGuid: null }], autoLod: false });
  return {
    "assets/Rig.model.hasset": await encodeAssetDocument({ guid: MODEL, name: "Rig", type: "Model", version: 1, payload: model as unknown as Record<string, unknown> },
      { headerPayload: { ...model }, extraChunks: [{ id: "source", kind: "geometry", mime: "model/gltf-binary", data: rig() }] }),
    "assets/Lift.anim.hasset": await animation(LIFT, "Lift", { events: [
      { id: "quarter", name: "Quarter", timeMs: 250, durationMs: 0, triggerWeight: 0.5, action: null }, { id: "window", name: "Window", timeMs: 400, durationMs: 200, triggerWeight: 0.5, action: null }] as never }),
    "assets/Reach.anim.hasset": await animation(REACH, "Reach"),
    "assets/Hop.anim.hasset": await animation(HOP, "Hop"),
    // A metre and a half forward and a quarter turn, each pass.
    "assets/Travel.anim.hasset": await animation(TRAVEL, "Travel", { rootMotion: { bone: "Arm", track: { durationMs: 1000, stepMs: 500, x: [0, 0, 0], z: [0, 0.75, 1.5], yaw: [0, 45, 90] } } }),
    "assets/Speeds.blendspace.hasset": await encodeAssetDocument({ guid: SPEEDS, name: "Speeds", type: "BlendSpace", version: 1, payload: space }, { headerMeta: space }),
    "assets/RigGraph.anim3d.hasset": await encodeAssetDocument({ guid: RIG_GRAPH, name: "RigGraph", type: "AnimationGraph3D", version: 1, payload: graph as unknown as Record<string, unknown> }),
    "assets/WalkGraph.anim3d.hasset": await encodeAssetDocument({ guid: WALK_GRAPH, name: "WalkGraph", type: "AnimationGraph3D", version: 1, payload: walk as unknown as Record<string, unknown> }),
  };
};

/** The ticks at which one rig each stops for good, to read where its arm is drawn. */
const HELD = [10, 20, 40, 60, 85, 112, 140];
const LAST = 150;
/** Counts ticks from its first, and does the same to every rig at the same ticks. */
const DIRECT = `
const game = (globalThis.__game ??= { tick: 0 }), tick = ++game.tick;
if (tick > ${LAST}) return;
const rigs = ctx.getAllActorsOfClass("Rig").sort((a, b) => a.transform.position.x - b.transform.position.x).map((rig) => rig.components.find((part) => part.classId === "AnimationGraphComponent")), walker = ctx.getAllActorsOfClass("Walker")[0];
const each = (run) => rigs.forEach((rig) => run(rig));
const round = (value) => Math.round(value * 1000) / 1000;
const facts = { tick, state: ctx.getAnimGraphCurrentState(rigs.at(-1))?.name ?? null, slot: ctx.isSlotActive(rigs.at(-1), "Body"),
  walker: [walker.transform.position.x, walker.transform.position.z, walker.transform.rotation.y, walker.transform.rotation.w].map(round) };
say("tick", facts);
if (tick === 5) each((rig) => ctx.setAnimGraphVariable(rig, "Go", true));
if (tick === 30) each((rig) => ctx.setAnimGraphVariable(rig, "Speed", 50));
const play = (name) => each((rig) => {
  const handle = ctx.playSlotAnimation(rig, "${HOP}", "Body", 0.1, 0.1, 1, 1, 0);
  if (rig !== rigs.at(-1)) return;
  Promise.resolve(ctx.waitSlotAnimation(handle, "blendOut")).then((on) => say("slot", name + " blends out " + on + " at " + game.tick));
  Promise.resolve(ctx.waitSlotAnimation(handle, "completed")).then((on) => say("slot", name + (on ? " completed" : " interrupted") + " at " + game.tick));
});
if (tick === 45) play("first");
if (tick === 55) play("second");
if (tick === 125) each((rig) => ctx.setAnimGraphVariable(rig, "Go", false));
${JSON.stringify(HELD)}.forEach((at, index) => { if (tick === at) ctx.setAnimGraphTickMode(rigs[index], "Never"); });
if (tick === ${LAST}) say("done", "yes");`;

type Drawn = { shadowDiagnostics(): { models: Array<{ name?: string; worldMatrix: number[] | null }> } | null };
/** Where each rig's arm is drawn from its post, by rig, in centimetres. */
const arms = (host: GameHost) => host.evaluate(() => {
  const page = window as unknown as { __hapticPlayTest?: Drawn; __hapticPlayerTest?: Drawn };
  const models = (page.__hapticPlayerTest ?? page.__hapticPlayTest)?.shadowDiagnostics()?.models ?? [];
  const at = (name: string) => models.filter((mesh) => mesh.name === name).map((mesh) => mesh.worldMatrix!.slice(12, 15)).sort((a, b) => a[0]! - b[0]!);
  const posts = at("Post");
  return at("Arm").map((arm, index) => arm.map((value, axis) => Math.round((value - posts[index]![axis]!) * 100) / 100 + 0));
}, null);

const round = (value: number) => Math.round(value * 10_000) / 10_000;
/** What the last rig's graph did in each tick of the script, and what was printed. */
function told(frames: GameFrame[]) {
  const first = frames.findIndex((frame) => frame.prints.some((line) => line.startsWith("tick: ")));
  const slots = Object.keys(frames.at(-1)!.poses).map(Number).sort((a, b) => a - b);
  return { slots: slots.length, ticks: frames.slice(first, first + LAST).map((frame, index) => {
    const pose = frame.poses[slots.filter((slot) => frames.at(-1)!.poses[slot]!.state !== "walk").at(-1)!];
    return { tick: index + 1, prints: frame.prints, state: pose?.state, clips: pose?.clips.map(({ clip, time, weight }) => `${clip} ${round(time)} x ${round(weight)}`) };
  }) };
}

test("a character's states, blends, slots, events, root motion and bones are the same at the same ticks in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  await useExactFrames(page);
  const place = (x: number) => ({ ...identitySerializedTransform(), position: [x, 0, 0] as [number, number, number] });
  const animated = (name: string, classId: string, x: number, graphGuid: string) => createActor(name, name, { classId, transform: place(x), components: [
    { ...createMeshComponent(`${name}-mesh`, "box"), properties: { ...createMeshComponent(`${name}-mesh`, "box").properties, assetGuid: MODEL } }, { id: `${name}-graph`, classId: "AnimationGraphComponent", properties: { graphGuid } }] });
  const found = await inEveryHost(page, {
    trusts: ["Recorder"],
    classes: {
      Recorder: { guid: id(3, 1), dependencies: [HOP], graph: { ...onEvent("flow.event.tick", DIRECT),
        // So the clip loads with the Class. One that only text names would load as it is asked for.
        members: [{ id: "hop", kind: "variable", name: "Hop", typeId: "asset", typeClassId: "Animation", defaultValue: HOP }] } },
      Rig: { guid: id(3, 2), graph: { nodes: [], edges: [] } },
      Walker: { guid: id(3, 3), graph: { nodes: [], edges: [] } },
    },
    actors: [...HELD.map((_, index) => animated(`rig-${index}`, "Rig", index * 100, RIG_GRAPH)), animated("rig-last", "Rig", 900, RIG_GRAPH), animated("walker", "Walker", 2000, WALK_GRAPH), createActor("recorder", "Recorder", { classId: "Recorder" })],
    files,
  }, async (host) => {
    await expect(host.said("done")).toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => (await arms(host)).length).toBe(HELD.length + 2);
    // The last rig and the walker go on, so they are somewhere else each time.
    return { ...told(await gameFrames(host)), arms: (await arms(host)).slice(0, HELD.length) };
  });
  const { ticks } = found.Play, at = (tick: number) => ticks[tick - 1]!, heard = (tick: number, line: string) => at(tick).prints.filter((print) => print === line).length;
  // Each transition at its tick, blending for as long as it says.
  expect([4, 5, 12, 20, 124, 125, 129, 130, 140, 141, 150].map((tick) => [tick, at(tick).state, ...at(tick).clips!])).toEqual([
    [4, "idle", "Lift 0.0667 x 1"], [5, "move", "Lift 0.0833 x 0.9333", "Lift 0 x 0.0667"], [12, "move", "Lift 0.2 x 0.4667", "Lift 0.1167 x 0.5333"], [20, "move", "Lift 0.25 x 1"],
    [124, "move", "Lift 0.5009 x 0.5", "Reach 0.5009 x 0.5"], [125, "once", "Lift 0.5232 x 0.4167", "Reach 0.5232 x 0.4167", "Reach 0 x 0.1667"],
    [129, "once", "Lift 0.612 x 0.0833", "Reach 0.612 x 0.0833", "Reach 0.2667 x 0.8333"], [130, "once", "Reach 0.3333 x 1"], [140, "once", "Reach 1 x 1"],
    [141, "idle", "Reach 1 x 0.9167", "Lift 0 x 0.0833"], [150, "idle", "Reach 1 x 0.1667", "Lift 0.15 x 0.8333"]]);
  // Halfway between its samples, the Blend Space plays both at the speed between theirs.
  expect([at(44).clips, at(50).clips, at(55).clips]).toEqual([["Lift 0.7232 x 0.5003", "Reach 0.7232 x 0.4997"], ["Hop 0.1 x 1"], ["Hop 0.0167 x 1"]]);
  expect(ticks.flatMap(({ tick, prints }) => prints.filter((print) => print.startsWith("slot")).map((print) => [tick, print]))).toEqual([
    [56, "slot: first blends out true at 55"], [56, "slot: first interrupted at 55"], [110, "slot: second blends out true at 109"], [116, "slot: second completed at 115"]]);
  // Every rig that still runs hears each event once.
  expect([heard(20, "heard Quarter"), heard(29, "heard Window begin"), heard(39, "heard Window end")]).toEqual([6, 6, 6]);
  // A metre and a half forward in a second, then a quarter turn to the side.
  expect([1, 61, 121].map((tick) => JSON.parse(at(tick).prints.find((print) => print.startsWith("tick"))!.slice("tick: ".length)).walker)).toEqual([[2000, 0, 0, 1], [2000, 150, 0.707, 0.707], [2150, 150, 1, 0]]);
  // The bones are drawn where the clips of the last evaluated tick put them: Lift and Hop raise the arm by 1 m and 3 m, Reach moves it out by 1 m.
  for (const [index, held] of HELD.entries()) {
    const drawn = [0, 0, 0];
    for (const clip of at(held - 1).clips ?? []) {
      const [name, time, , weight] = clip.split(" ");
      const moved = Number(time) * Number(weight) * 100;
      if (name === "Reach") drawn[2]! += moved; else drawn[1]! += name === "Hop" ? moved * 3 : moved;
    }
    found.Play.arms[index]!.forEach((value, axis) => expect(Math.abs(value - drawn[axis]!), `the arm of the rig held at tick ${held}`).toBeLessThan(0.1));
  }
  expectAlike(found);
});
