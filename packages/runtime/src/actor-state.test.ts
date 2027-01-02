import { expect, it } from "vitest";
import { ActorComponent, ClassRegistry, World, type Actor } from "@haptic/object-model";
import { ActorState, type SavedActor } from "./actor-state";

it("takes an actor's values, place and references as plain data and writes them into another actor of the same id, without a Save Game", () => {
  const session = () => {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    world.classRegistry.register({ id: "Chest", kind: "actor", parentClassId: "Actor", implementedInterfaces: [], variables: [
      { id: "m-gold", name: "gold", type: "int", defaultValue: 1 }, { id: "m-key", name: "key", type: "Actor" }, { id: "m-lid", name: "lid", type: "ActorComponent" }] });
    const spawn = (guid: string) => {
      const actor = world.createActor({ classId: "Chest", guid });
      actor.attachComponent(new ActorComponent({ classId: "MeshComponent", guid: `${guid}-lid` }));
      world.spawnActorNow(actor);
      return actor;
    };
    const state = new ActorState({ world, identify: (actor) => actor.guid, leavesOut: () => false, presentParent: () => null });
    return { world, state, chest: spawn("chest"), key: spawn("key") };
  };
  const before = session(), lid = before.chest.components[0]!;
  before.chest.transform.position.x = 30;
  before.chest.setVariable("$gold", 7);
  before.chest.setVariable("$key", before.key);
  before.chest.setVariable("$lid", lid);
  lid.setVariable("visible", false);
  const saved: SavedActor = { id: "chest", classId: "Chest", spawned: false, destroyed: false, parent: "key", transform: before.state.captureTransform(before.chest),
    variables: before.state.captureValues(before.chest, ["m-gold", "m-key", "m-lid"]), components: { "chest-lid": before.state.captureValues(lid, ["visible"]) } };
  const kept = JSON.parse(JSON.stringify(saved)) as SavedActor;

  const after = session(), problems: string[] = [], targets = new Map<string, Actor>([["chest", after.chest], ["key", after.key]]);
  const plan = { ...after.state.stageValues("Chest", "Chest", kept.variables, Object.keys(kept.variables), problems),
    components: [["chest-lid", after.state.stageValues("MeshComponent", "MeshComponent", kept.components["chest-lid"]!, ["visible"], problems)]] as [string, ReturnType<ActorState["stageValues"]>][] };
  after.state.validateReferences([kept], targets);
  const undo = after.state.remember(after.chest), changed: Array<readonly [ActorComponent, string]> = [], reparented = new Set<Actor>();
  after.state.write(kept, plan, after.chest, targets, changed, reparented);
  const held = () => [after.chest.transform.position.x, after.chest.getVariable("$gold"), after.chest.getVariable("$key") ?? null, after.chest.getVariable("$lid") ?? null, after.chest.getVariable("parentId") ?? null];
  expect(held()).toEqual([30, 7, after.key, after.chest.components[0], "key"]);
  expect([changed.map(([component, name]) => [component.guid, name]), [...reparented], problems]).toEqual([[["chest-lid", "visible"]], [after.chest], []]);
  undo();
  expect(held()).toEqual([0, 1, null, null, null]);
});
