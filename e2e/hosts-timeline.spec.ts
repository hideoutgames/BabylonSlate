import { expect, test } from "@playwright/test";
import { gNode, gWire } from "../apps/editor/src/lib/feature-test/graph";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createMeshComponent, createTimelineClip, type GraphClassMemberPin, type SerializedGraph, type SerializedTimelineClip, type TimelineKey } from "../packages/core/src/index";
import { TIMELINE_REFIRED_CLIP_INPUT, timelineClassId, timelineRefiredDispatcherName } from "../packages/object-model/src/index";
import { expectAlike, inEveryHost, LEVEL, onEvent } from "./four-hosts";
import { gameFrames, useExactFrames } from "./game-log";

const guid = (index: number) => `30000000-0000-4000-8000-00000000000${index}`, STORY = "70000000-0000-4000-8000-000000000003";
const key = (id: string, Time: number, Value: unknown): TimelineKey => ({ id, Time, Value, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 });

/** A second in which a Lift rises by a metre, a lamp on it brightens and its Openness goes up; it calls Middle on the way, with a number, and End. */
const ride: SerializedTimelineClip = { ...createTimelineClip("ride", "Ride"), length: 1, timelineAsset: STORY,
  objects: [{ id: "lift-row", actorId: "lift", tracks: [
    { id: "place", target: { kind: "transform", property: "location" }, valueType: "vec3", keys: [key("p0", 0, { x: 0, y: 0, z: 0 }), key("p1", 1, { x: 0, y: 100, z: 0 })] },
    { id: "glow", target: { kind: "component", componentId: "lamp", property: "intensity" }, valueType: "float", keys: [key("g0", 0, 1), { ...key("g1", 0.5, 3), Interpolation: "cubicInOut" }, key("g2", 1, 5)] },
    { id: "open", target: { kind: "variable", property: "openness-id" }, valueType: "float", keys: [key("o0", 0, 0), key("o1", 1, 1)] },
  ] }],
  eventTracks: [{ id: "middle", name: "Middle", inputs: [{ name: "Angle", typeId: "float", direction: "in" }], keys: [{ id: "m", time: 0.5, values: { Angle: 45 } }] },
    { id: "end", name: "End", inputs: [], keys: [{ id: "e", time: 1, values: {} }] }] };
/** Goes to and fro by itself from the start. */
const sway: SerializedTimelineClip = { ...createTimelineClip("sway", "Sway"), length: 0.5, loopMode: "pingPong", autoPlay: true, timelineAsset: STORY,
  objects: [{ id: "branch-row", actorId: "branch", tracks: [{ id: "turn", target: { kind: "transform", property: "rotation" }, valueType: "rotator", keys: [key("t0", 0, { pitch: 0, yaw: 0, roll: 0 }), key("t1", 0.5, { pitch: 0, yaw: 90, roll: 0 })] }] }], eventTracks: [] };

/** Prints each event of Ride, which the Timeline calls again for all who hear it. */
function listener(): SerializedGraph {
  const heard = (name: string, y: number, pins: GraphClassMemberPin[]) => {
    const all = [...pins, { name: TIMELINE_REFIRED_CLIP_INPUT, typeId: "object", direction: "in" as const }];
    return { nodes: [
      gNode(`bind-${name}`, "flow.dispatcher.bind", 300, y, { title: `Bind Event to ${name}`, name: timelineRefiredDispatcherName(name, "Ride"), classId: timelineClassId(STORY), implicitSelf: false, pins: all }),
      gNode(`on-${name}`, "flow.event.custom", 0, y + 200, { title: `Event On ${name}`, name: `On ${name}`, pins: all.map((pin) => ({ ...pin, direction: "out" as const })) }),
      gNode(`tell-${name}`, "debug.executeScript", 300, y + 200, { body: `const lift = ctx.getAllActorsOfClass("Lift")[0]; ctx.print("event: ${name} with the lift at " + Math.round(lift.transform.position.y * 100) / 100, "${name}", 600, { x: 1, y: 1, z: 1, w: 1 });` }),
    ], edges: [gWire("timeline", "timeline", `bind-${name}`, "target"), gWire(`on-${name}`, "OutputDelegate", `bind-${name}`, "event"), gWire(`on-${name}`, "execOut", `tell-${name}`, "execIn")],
    member: { id: `on-${name}`, kind: "event" as const, name: `On ${name}`, pins: all.map((pin) => ({ ...pin, direction: "out" as const })) } };
  };
  const middle = heard("Middle", 0, [{ name: "Angle", typeId: "float", direction: "in" }]), end = heard("End", 500, []);
  return { nodes: [gNode("begin", "flow.event.beginPlay", 0, 0), gNode("timeline", "timeline.fromAsset", 0, 100, { "default:timelineAsset": STORY }), ...middle.nodes, ...end.nodes],
    edges: [...middle.edges, ...end.edges, gWire("begin", "execOut", "bind-Middle", "execIn"), gWire("bind-Middle", "execOut", "bind-End", "execIn")], members: [middle.member, end.member] };
}

const LAST = 400;
const DIRECT = `
const game = (globalThis.__game ??= { tick: 0 }), tick = ++game.tick;
if (tick > ${LAST}) return;
const clip = ctx.getTimelineClip(ctx.getTimeline("${STORY}"), "${LEVEL}", "ride"), run = (action, args = {}) => ctx.timelineClipControl(clip, action, args), is = (field) => ctx.timelineClipState(clip, field);
const lift = ctx.getAllActorsOfClass("Lift")[0], branch = ctx.getAllActorsOfClass("Branch")[0], round = (value) => Math.round(value * 1000) / 1000 + 0;
say("tick", { tick, time: round(is("position")), plays: is("playing"), back: is("reversed"), lift: round(lift.transform.position.y), glow: round(lift.components.find((part) => part.classId === "LightComponent").getVariable("intensity")),
  open: round(lift.getVariable("$Openness")), branch: round(2 * Math.atan2(branch.transform.rotation.y, branch.transform.rotation.w) * 180 / Math.PI) });
if (tick === 5) run("play");
if (tick === 45) run("reverse");
if (tick === 60) run("pause");
if (tick === 70) run("play");
if (tick === 150) run("reverseFromEnd");
if (tick === 230) { run("setPlayRate", { playRate: 2 }); run("playFromStart"); }
if (tick === 280) run("setPosition", { time: 0.25 });
if (tick === 290) run("setPosition", { time: 0.75, fireEvents: true });
if (tick === 300) { run("setLoopMode", { loopMode: "loop" }); run("playFromStart"); }
if (tick === 380) run("stop");
if (tick === ${LAST}) say("done", "yes");`;

test("a Timeline plays, reverses, loops and calls its events at the same ticks in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  await useExactFrames(page);
  const found = await inEveryHost(page, {
    trusts: ["Listener", "Recorder"],
    classes: {
      Recorder: { guid: guid(1), dependencies: [STORY], graph: { ...onEvent("flow.event.tick", DIRECT), members: [{ id: "story", kind: "variable", name: "Story", typeId: "asset", typeClassId: "Timeline", defaultValue: STORY }] } },
      Listener: { guid: guid(2), dependencies: [STORY], graph: listener() },
      Lift: { guid: guid(3), graph: { nodes: [], edges: [], members: [{ id: "openness-id", kind: "variable", name: "Openness", typeId: "float", defaultValue: 0 }] } },
      Branch: { guid: guid(4), graph: { nodes: [], edges: [] } },
    },
    actors: [createActor("recorder", "Recorder", { classId: "Recorder" }), createActor("listener", "Listener", { classId: "Listener" }), createActor("branch", "Branch", { classId: "Branch", components: [createMeshComponent("branch-mesh", "box")] }),
      createActor("lift", "Lift", { classId: "Lift", components: [createMeshComponent("lift-mesh", "box"), { ...createMeshComponent("lamp", "box"), classId: "LightComponent", properties: { enabled: true, lightKind: "point", color: [1, 1, 1], intensity: 0, range: 800, castShadows: false, shadowPriority: 0 } }] })],
    scene: (scene) => { scene.timelineClips = [ride, sway]; },
    files: async (versions) => ({ "assets/Story.timeline.hasset": await encodeAssetDocument({ guid: STORY, name: "Story", type: "Timeline", version: versions.currentVersion("Timeline"), payload: { description: "" } }) }),
  }, async (host) => {
    await expect(host.said("done")).toBeVisible({ timeout: 90_000 });
    const lines: string[] = [];
    let tick = 0;
    for (const print of (await gameFrames(host)).flatMap((frame) => frame.prints)) {
      if (print.startsWith("tick: ")) tick = (JSON.parse(print.slice(6)) as { tick: number }).tick;
      if (/^(tick|event): /.test(print)) lines.push(print.startsWith("event") ? `after tick ${tick}, ${print}` : print);
    }
    return lines;
  });
  // Each event once on the way there and once on the way back, and in every pass of the loop. It runs once its frame has
  // moved the lift, so it finds that up to a step further on, or in a loop already at the start of the next pass.
  expect(found.Play.filter((line) => line.startsWith("after"))).toEqual(([[35, "Middle", 51.67], [54, "Middle", 50], [75, "Middle", 51.67], [104, "End", 100], [150, "End", 98.33], [179, "Middle", 50], [245, "Middle", 53.33], [260, "End", 100],
    [290, "Middle", 75], [315, "Middle", 53.33], [330, "End", 3.33], [345, "Middle", 53.33], [360, "End", 3.33], [375, "Middle", 53.33]] as const).map(([tick, name, lift]) => `after tick ${tick}, event: ${name} with the lift at ${lift}`));
  const ticks = found.Play.flatMap((line) => line.startsWith("tick: ") ? [JSON.parse(line.slice(6)) as Record<string, number | boolean>] : []), at = (tick: number) => ticks[tick - 1]!;
  expect([35, 45, 46, 61, 71, 130, 151, 231, 281, 331, 381].map((tick) => [tick, at(tick).time, at(tick).plays, at(tick).back, at(tick).lift, at(tick).glow])).toEqual([
    [35, 0.5, true, false, 50, 3], [45, 0.667, true, false, 66.667, 3.296], [46, 0.65, true, true, 65, 3.216], [61, 0.417, false, true, 41.667, 2.667], [71, 0.433, true, false, 43.333, 2.733], [130, 1, false, false, 100, 5],
    [151, 0.983, true, true, 98.333, 5], [231, 0.033, true, false, 3.333, 1.133], [281, 0.25, false, false, 25, 2], [331, 0.033, true, false, 3.333, 1.133], [381, 0, false, false, 0, 1]]);
  // To and fro, a quarter turn in half a second each way.
  expect([1, 15, 30, 45, 60].map((tick) => at(tick).branch)).toEqual([3, 45, 90, 45, 0]);
  expectAlike(found);
});
