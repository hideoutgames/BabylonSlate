/**
 * Loops without an end that wait only where a node is skipped: one that is Development Only runs in Play, and an export
 * without Bundle Debugger, which has no loop guard elsewhere, would stand still in it. It ends with the Infinite Loop error
 * there too, and Compiler Results warns before. The project's Infinite Loop Detection and Loop Count count in every build.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_RENDER_PROJECT_SETTINGS, normalizeRenderSettings } from "@haptic/core";
import { exportGame, parseGameManifest } from "@haptic/exporter";
import { withNodeEnabledState } from "@haptic/scripting";
import { beginPlay, callFn, compileDocs, fnGraph, fnMember, getVar, link, node, setVar, validateDoc, type ClassDoc, type KitNode } from "../testing/class-model-kit";
import { flowGraph, ticks } from "../testing/flow-graph-kit";

const RELEASE = { stripDevelopmentOnly: true, instrumentInfiniteLoops: false }, WORK = fnMember("work", "Work");
const developmentOnly = (made: KitNode): KitNode => ({ ...made, data: withNodeEnabledState(made.type, made.data, "developmentOnly") as KitNode["data"] });
const main = (lines: readonly string[], nodes: readonly KitNode[] = [], body?: { lines: readonly string[]; nodes?: readonly KitNode[] }): ClassDoc => {
  const fn = fnGraph(WORK);
  return { name: "Main", parent: "Actor", graph: { ...flowGraph(lines, [beginPlay(), ...nodes]), members: body ? [WORK] : [],
    ...(body ? { functionGraphs: { [WORK.id]: flowGraph(body.lines, [{ ...fn.input, id: "in" }, { ...fn.output, id: "out" }, ...body.nodes ?? []]) } } : {}) } };
};
const wait = (type = "timers.delay") => developmentOnly(node("wait", type, { "default:duration": 0.05 })), forever = node("while", "flow.whileLoop", { "default:condition": true }), call = callFn("call", WORK, "Main");

describe("a loop that waits only at a Development Only node", () => {
  const LOOPS: ReadonlyArray<readonly [string, ClassDoc]> = [
    ["a wire back from Completed of a Tween", main(["begin wait:execOut A wait"], [wait("tween.actorPosition")])],
    ["a wire back behind a Delay", main(["begin A wait A"], [wait()])],
    ["a While Loop", main(["begin while", "while:loopBody A wait"], [forever, wait()])],
    ["a Call of a function that waits there", main(["begin A call A"], [call], { lines: ["in wait out"], nodes: [wait()] })],
    ["a wire back behind a Call that is Development Only", main(["begin A call A"], [developmentOnly(call)], { lines: ["in d1 out"] })],
    ["a wire back behind an async Execute Script", main(["begin A script A"], [developmentOnly(node("script", "debug.executeScript", { async: true, inputs: [], outputs: [], body: "await ctx.delay(0.05);" }))])],
  ];

  it.each(LOOPS)("runs in Play, and ends with the Infinite Loop error in an export without Bundle Debugger: %s", async (_what, doc) => {
    const played = await ticks([doc], 3);
    expect([played.lines.length > 2, played.problems]).toEqual([true, []]);
    // A player's own options, but for a count that needs no million passes.
    const run = await ticks([doc], 3, RELEASE, undefined, { options: { includeDebugCommands: false, loopCount: 40 } });
    expect(run.problems).toEqual([expect.stringContaining("nfinite loop")]);
    expect(run.lines.length).toBe(1);
  });

  it("counts nothing in a release where a loop keeps its wait, or never had one", () => {
    const source = (doc: ClassDoc) => compileDocs([doc], RELEASE).map((entry) => entry.source).join("\n");
    for (const doc of [main(["begin A d1 A"]), main(["begin loop3", "loop3:loopBody A wait"], [wait()]), main(["begin wait A"], [wait()]), main(["begin while", "while:loopBody A"], [forever])]) {
      expect(source(doc)).not.toContain("checkInfiniteLoop");
    }
  });
});

describe("a loop that ends by itself after more passes than the default Loop Count", () => {
  // Its Call may have lost its wait, so an export without Bundle Debugger counts it as well.
  const N = { id: "n", kind: "variable" as const, name: "N", typeId: "float", defaultValue: 0 };
  /** The loop with so many passes. */
  const counting = (passes: number): ClassDoc => {
    const loop = node("while", "flow.whileLoop"), read = getVar("read", N), less = node("less", "math.less", { "default:b": passes }), add = node("add", "math.add", { "default:b": 1 }), write = setVar("write", N);
    const doc = main(["begin while", "while:loopBody write call", "while:completed DONE"], [loop, read, less, add, write, call], { lines: ["in B:true d1 out", "B:false out"], nodes: [node("B", "flow.branch", { "default:condition": false })] });
    doc.graph.members!.push(N);
    doc.graph.edges.push(link(read, "N", less, "a"), link(less, "out", loop, "condition"), link(read, "N", add, "a"), link(add, "out", write, "N"));
    return doc;
  };
  // More than the default count in each build, and no more: a release counts the loop once a pass, the other two each of its three nodes.
  const INSTRUMENTED = counting(340_000), STRIPPED = counting(1_000_500);
  const settings = async (bundleDebugger: boolean, project: { infiniteLoopDetection?: boolean; loopCount?: number }) => {
    const exported = await exportGame({ platform: "web", bundleDebugger, startupSceneGuid: "scene", scripts: [], renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS),
      assets: [{ guid: "scene", type: "Scene", sceneGuid: "scene", bytes: new Uint8Array([1]) }], playerFiles: new Map([["index.html", new TextEncoder().encode("<html></html>")]]), ...project });
    if (!exported.ok) throw new Error(exported.error);
    const { infiniteLoopDetection, loopCount } = parseGameManifest(new TextDecoder().decode(exported.value.files.get("game.json")));
    return { infiniteLoopDetection, loopCount, includeDebugCommands: bundleDebugger };
  };

  it.each([
    ["the default settings", {}, ["nfinite loop"]], ["a higher Loop Count", { loopCount: 5_000_000 }, []], ["Infinite Loop Detection off", { infiniteLoopDetection: false }, []],
  ])("comes to its end or not by %s, alike in Play, a build with the debugger and a release", async (_what, project, problems) => {
    for (const [build, doc, compile, options] of [["Play", INSTRUMENTED, {}, project], ["with the debugger", INSTRUMENTED, {}, await settings(true, project)], ["a release", STRIPPED, RELEASE, await settings(false, project)]] as const) {
      const run = await ticks([doc], 1, compile, undefined, { options });
      expect([build, run.lines, run.problems]).toEqual([build, problems.length ? [] : ["0 DONE"], problems.map((text) => expect.stringContaining(text))]);
    }
    // A million counted passes in each of three builds: a coverage run on a slow runner needs several times what a plain one does.
  }, 60_000);
});

describe("the warning of an execution loop", () => {
  const warned = (doc: ClassDoc) => validateDoc(doc, [doc]).filter((entry) => entry.code === "exec.cycle").length;

  it("is not given where a Call in the loop waits, and is where it does not", () => {
    const move = node("move", "tween.actorPosition"), waits = { lines: ["in d1 out"] }, quick = { lines: ["in B out"] };
    expect([warned(main(["begin A call A"], [call], waits)), warned(main(["begin A call A"], [call], quick))]).toEqual([0, 1]);
    expect([warned(main(["begin move:started call move"], [move, call], waits)), warned(main(["begin move:started call move"], [move, call], quick))]).toEqual([0, 1]);
  });
});
