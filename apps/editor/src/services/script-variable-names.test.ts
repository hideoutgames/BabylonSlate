/**
 * The script API takes variables by the names their Classes give them, in Execute Script and in Code: an author never
 * meets the key an object keeps one under, and reaches no value of the engine's own through it.
 */
import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, type GraphClassMember } from "@haptic/core";
import { createInProcessRuntime } from "@haptic/runtime";
import { loadCodeTools } from "../lib/code-tools";
import { beginPlay, chain, compileDocs, customEvent, FLOAT, getVar, link, node, say, type ClassDoc } from "../testing/class-model-kit";
import { compileCodeDocumentsWith } from "./code-compiler";

const number = (name: string, defaultValue: number): GraphClassMember => ({ id: `v-${name}`, kind: "variable", name, typeId: "float", defaultValue });
const TARGET = [number("Health", 1), number("visible", 2), number("name", 3)];

/** A Class whose Report event says what its own Get nodes read. */
function reporting(name: string, parent: string): ClassDoc {
  const report = customEvent("report", "Report"), said = say("said", name, TARGET.map((member): [string, typeof FLOAT] => [member.name, FLOAT]));
  const reads = TARGET.map((member) => getVar(`get-${member.name}`, member, name));
  return { name, parent, graph: {
    members: [...TARGET, { id: "report", kind: "event", name: "Report", pins: [] } as GraphClassMember], nodes: [report, said, ...reads],
    edges: [...chain(report, said), ...reads.map((read, index) => link(read, "value", said, TARGET[index]!.name))],
  } };
}

/** The calls an author writes, in a body of Execute Script and in Code alike. */
const BODY = `
const say = (...values) => ctx.log("log", "Kit", JSON.stringify(values.map((value) => value === undefined ? "undefined" : value)));
const report = (object) => ctx.invokeCustomEvent(object, "Report");
const target = ctx.getActorOfClass("Target");
say(ctx.getVariableFrom(target, "Health"), ctx.getVariableFrom(target, "visible"), ctx.getVariableFrom(target, "name"));
ctx.setVariableOn(target, "Health", 10);
ctx.setVariableOn(target, "visible", 0);
ctx.setVariableOn(target, "name", 30);
report(target);
ctx.setVariable("Own", ctx.getVariable("Own") + 1);
say(ctx.getVariable("Own"));
report(await ctx.spawnActorAsync("Target", undefined, { Health: 11, visible: 12 }));
const waiting = await ctx.beginDeferredSpawnActorAsync("Target", undefined, { name: 13 });
ctx.finishDeferredSpawnActor(waiting);
report(waiting);
report(ctx.createObject("Item", { Health: 14, visible: 15 }));
for (let time = 0; time < 2; time++) say(ctx.getVariableFrom(target, "locked"), ctx.getVariableFrom(target, "$Health"));
ctx.setVariableOn(target, "locked", true);
say(ctx.variableReference(target, "parentId") === null);
await ctx.tweenValue(ctx.variableReference(target, "Health"), "float", 0, 20, 0.05, "linear");
report(target);
`;
const SAID = [
  "[1,2,3]", "Target=[10,0,30]", "[6]", "Target=[11,12,3]", "Target=[1,2,13]", "Item=[14,15,3]",
  '["undefined","undefined"]', '["undefined","undefined"]', "[true]", "Target=[20,0,30]",
];
const REPORTED = ["locked", "$Health", "parentId"].map((name) => `Target has no variable called "${name}"`);

async function run(scripts: Parameters<ReturnType<typeof createInProcessRuntime>["loadScripts"]>[0]) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, playSceneGuid: "names", onCommand: (command) => commands.push(command),
    playScene: { ...createDefaultScene(), actors: [createActor("target", "Aim", { classId: "Target" }), createActor("writer", "Writer", { classId: "Writer" })] },
  });
  await runtime.loadScripts(scripts);
  await runtime.realizePlayWorld();
  runtime.start();
  const said = () => commands.flatMap((command) => command.type === "log" && command.category === "Kit" ? [command.message] : []);
  const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };
  await settle();
  for (let frame = 0; frame < 30 && said().length < SAID.length; frame++) { runtime.tick(); await settle(); }
  const target = runtime.getWorld().findActor("target")!, engine = ["name", "visible", "locked", "parentId"].map((key) => target.getVariable(key));
  runtime.stop();
  return { said: said(), engine, reported: commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []) };
}

describe("variables by name in scripts people write", () => {
  it.each([["Play", {}], ["a release export", { stripDevelopmentOnly: true }], ["the debugger's trace", { instrumentExecutionTrace: true }]])(
    "Execute Script reads, sets, tweens and spawns with them: %s", async (_mode, compile) => {
      const begin = beginPlay(), script = node("script", "debug.executeScript", { async: true, inputs: [], outputs: [], body: BODY });
      const writer: ClassDoc = { name: "Writer", parent: "Actor", graph: { members: [number("Own", 5)], nodes: [begin, script], edges: chain(begin, script) } };
      const result = await run(compileDocs([reporting("Target", "Actor"), reporting("Item", "Object"), writer], compile));
      expect(result.said).toEqual(SAID);
      expect(result.engine).toEqual(["Aim", true, false, null]);
      expect(result.reported).toHaveLength(REPORTED.length);
      REPORTED.forEach((message, index) => expect(result.reported[index]).toContain(message));
    });

  it("Code does, a public field by the name graphs show", async () => {
    const { bundles, diagnostics } = await compileCodeDocumentsWith(await loadCodeTools(), [{ path: "assets/Writer.code.hasset", parentClassId: "Actor", content: { source: `export default class Writer extends Actor {
  own = 5;
  override async beginPlay() {
    const ctx: any = this.ctx;
    ${BODY}
    if (this.own !== 6) say("the field was not set");
  }
}
` } }], { parentOf: () => "Actor", codeClassIds: new Set(["Writer"]), parentCatalog: { codeClasses: new Map([["Writer", [{ classId: "Writer", path: "assets/Writer.code.hasset" }]]]), graphClasses: new Set(["Target", "Item"]) } });
    expect(diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
    const result = await run([...compileDocs([reporting("Target", "Actor"), reporting("Item", "Object")]), ...bundles]);
    expect(result.said).toEqual(SAID);
    expect(result.engine).toEqual(["Aim", true, false, null]);
  });
});
