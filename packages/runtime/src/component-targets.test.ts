import { describe, expect, it } from "vitest";
import { createActor, createDefaultSceneSettings, createMeshComponent, type SerializedActor } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import type { Actor, ActorComponent } from "@haptic/object-model";
import { createInProcessRuntime } from "./driver";

/** A world whose `owner` runs `call` on its component `id`, as a graph's Call nodes do. */
async function play(actors: SerializedActor[], id: string) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
    playScene: { name: "Targets", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [], actors } });
  await runtime.loadScripts([{ assetGuid: "rig", classId: "Rig", parentClassId: "Actor", anchors: [], entryPoints: [{ event: "Call", name: "Call", isAsync: false }],
    source: `export function Call(ctx) { ctx.$setVariable("answer", ctx.callComponentFunction(ctx.getComponentById(ctx.self, ${JSON.stringify(id)}), ctx.args.name, ctx.args.given)); }` }]);
  runtime.realizePlayWorld();
  runtime.start();
  runtime.tick();
  const actor = (guid: string) => runtime.getWorld().findActor(guid)!, component = (owner: string, guid: string) => actor(owner).components.find((entry) => entry.guid === guid)!;
  const call = (name: string, given: Record<string, unknown> = {}) => {
    runtime.invokeScriptEvent("Rig", "Call", actor("owner"), { name, given });
    return actor("owner").getVariable("answer") as Record<string, unknown>;
  };
  const warnings = () => commands.flatMap((command) => command.type === "diagnostic" ? [`${command.severity} ${command.code}: ${command.message}`] : []);
  return { runtime, commands, actor, component, call, warnings };
}
const at = (position: [number, number, number]) => ({ transform: { position, rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] } });
const hook = { id: "hook", classId: "ActorComponent", properties: {}, transform: at([0, 5, 0]).transform };

describe("Set Attach End to", () => {
  const scene = () => play([
    createActor("owner", "Owner", { classId: "Rig", components: [{ id: "rope", classId: "CableComponent", properties: { gravityScale: 0, numSegments: 2, attachEnd: false } }, { id: "own", classId: "ActorComponent", properties: {} }] }),
    createActor("crane", "Crane", { ...at([10, 0, 0]), components: [hook] }),
  ], "rope");
  /** Where the last packet has the cable's end. */
  const end = (commands: readonly CommandMessage[]) => {
    const frame = commands.filter((command) => command.type === "cableFrame").at(-1)!;
    return Array.from(frame.data.slice(-3));
  };
  const attached = (call: (name: string) => Record<string, unknown>) =>
    [(call("getCableAttachedActor").actor as Actor | null)?.guid ?? null, (call("getCableAttachedComponent").component as ActorComponent | null)?.guid ?? null];

  it("attaches the end to an actor, to a component of one and to one of the cable's own actor, and follows it", async () => {
    const { runtime, commands, actor, component, call, warnings } = await scene();
    expect(attached(call)).toEqual([null, null]);
    const assignments = () => commands.filter((command) => command.type === "assignMesh").length, before = assignments();
    call("setCableAttachEndTo", { actor: actor("crane"), component: null, endPosition: { x: 0, y: 1, z: 0 } });
    // One change for the renderer, whatever the number of properties.
    expect(assignments()).toBe(before + 1);
    runtime.tick();
    expect([end(commands), attached(call)]).toEqual([[10, 1, 0], ["crane", null]]);
    actor("crane").transform.position.x = 12;
    runtime.tick();
    expect(end(commands)).toEqual([12, 1, 0]);
    call("setCableAttachEndTo", { actor: actor("crane"), component: component("crane", "hook"), endPosition: { x: 0, y: 0, z: 0 } });
    runtime.tick();
    expect([end(commands), attached(call)]).toEqual([[12, 5, 0], ["crane", "hook"]]);
    // A component alone says whose it is.
    call("setCableAttachEndTo", { component: component("owner", "own"), endPosition: { x: 3, y: 0, z: 0 } });
    runtime.tick();
    expect([end(commands), attached(call), warnings()]).toEqual([[3, 0, 0], ["owner", "own"], []]);
    runtime.stop();
  });

  it("lets the end go with neither, and is attached to nothing once its actor is gone", async () => {
    const { runtime, commands, actor, component, call, warnings } = await scene();
    call("setCableAttachEndTo", { actor: actor("crane"), endPosition: { x: 0, y: 0, z: 0 } });
    runtime.tick();
    call("setCableAttachEndTo");
    expect([component("owner", "rope").getVariable("attachEnd"), attached(call)]).toEqual([false, [null, null]]);
    actor("crane").transform.position.x = 50;
    runtime.tick();
    expect(end(commands)[0]).toBeLessThan(20);
    call("setCableAttachEndTo", { actor: actor("crane"), endPosition: { x: 0, y: 0, z: 0 } });
    runtime.getWorld().destroyActor("crane");
    runtime.tick();
    expect([attached(call), warnings()]).toEqual([[null, null], []]);
    runtime.stop();
  });

  it("keeps the end, with a warning, for a destroyed actor or component and one of another actor", async () => {
    const { runtime, actor, component, call, warnings } = await scene();
    const crane = actor("crane"), own = component("owner", "own"), held = component("crane", "hook");
    call("setCableAttachEndTo", { actor: crane, component: held });
    call("setCableAttachEndTo", { actor: crane, component: own });
    expect([attached(call), warnings()]).toEqual([["crane", "hook"], ["warning script.wrong_target: Set Attach End to got a component of another actor than Actor, so the Cable keeps its end. Leave Actor empty to use the component's own."]]);
    call("setCableAttachEndTo", { actor: actor("owner") });
    runtime.getWorld().destroyActor("crane");
    runtime.tick();
    for (const given of [{ actor: crane }, { component: held }]) call("setCableAttachEndTo", given);
    expect(attached(call)).toEqual(["owner", null]);
    expect(warnings().slice(1)).toEqual(Array(2).fill(expect.stringMatching(/^warning script\.destroyed_input: Set Attach End to got a destroyed actor or component/)));
    runtime.stop();
  });
});

describe("Set Target Mesh", () => {
  const scene = () => play([
    createActor("owner", "Owner", { classId: "Rig", components: [createMeshComponent("body"), createMeshComponent("head"), { id: "cage", classId: "DeformerComponent", properties: { enabled: true, targetMeshComponentId: "body" } }] }),
    createActor("other", "Other", { components: [createMeshComponent("foreign")] }),
  ], "cage");
  const deformed = (commands: readonly CommandMessage[]) => commands.filter((command) => command.type === "setActorDeformers").at(-1)?.deformers.map((entry) => entry.targetMeshComponentId);

  it("deforms another Mesh of its actor, or none, and says which", async () => {
    const { runtime, commands, component, call, warnings } = await scene();
    const target = () => (call("getDeformerTargetMesh").mesh as ActorComponent | null)?.guid ?? null;
    expect([deformed(commands), target()]).toEqual([["body"], "body"]);
    call("setDeformerTargetMesh", { mesh: component("owner", "head") });
    runtime.tick();
    expect([deformed(commands), target()]).toEqual([["head"], "head"]);
    call("setDeformerTargetMesh");
    runtime.tick();
    expect([deformed(commands), target(), warnings()]).toEqual([[], null, []]);
    runtime.stop();
  });

  it("keeps its Mesh, with a warning, for one of another actor, a destroyed one and what is no Mesh", async () => {
    const { runtime, commands, component, call, warnings } = await scene();
    call("setDeformerTargetMesh", { mesh: component("owner", "cage") });
    const foreign = component("other", "foreign");
    call("setDeformerTargetMesh", { mesh: foreign });
    runtime.getWorld().destroyActor("other");
    runtime.tick();
    call("setDeformerTargetMesh", { mesh: foreign });
    runtime.tick();
    expect([deformed(commands), warnings()]).toEqual([["body"], [
      "warning script.wrong_target: Set Target Mesh got something that is no Mesh, so the Deformer keeps its own. Give it a Mesh of its actor, or None to deform none.",
      "warning script.wrong_target: Set Target Mesh got a Mesh of another actor, so the Deformer keeps its own. A Deformer deforms a Mesh of its own actor.",
      "warning script.destroyed_input: Set Target Mesh got a destroyed Mesh, so the Deformer keeps its own. Check it with Is Valid, or give it None to deform none."]]);
    runtime.stop();
  });
});
