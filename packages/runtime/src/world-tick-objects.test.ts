import { afterAll, describe, expect, it } from "vitest";
import { Actor, ClassRegistry, EngineObject, GameSubsystem, ObjectCollector, World } from "@haptic/object-model";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";

const optimizeAgain = neverOptimize();
afterAll(optimizeAgain);

/** What one call of `run` makes, with who makes it, once everything it keeps is made. */
function madeBy(run: () => void): { count: number; makers: string } {
  for (let call = 0; call < 12; call += 1) run();
  const made = [...tracedAllocations(run, 16).objects].sort((a, b) => b[1] - a[1]);
  return { count: made.reduce((sum, [, count]) => sum + count, 0), makers: made.map(([who, count]) => `${count} ${who}`).join("\n") };
}

describe("what a World makes in a tick", () => {
  it("is the tick's context and little else, however many subsystems and actors tick", () => {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    let ticks = 0;
    const onTick = () => { ticks += 1; };
    world.setGameSubsystems(Array.from({ length: 6 }, (_, index) => new GameSubsystem({ classId: `Subsystem${index}`, guid: `subsystem-${index}`, hooks: { onTick } })));
    for (let index = 0; index < 20; index += 1) world.spawnActor(new Actor({ classId: "Actor", guid: `actor-${index}`, hooks: { onTick } }));
    world.start();
    world.tick();
    const { count, makers } = madeBy(() => { ticks = 0; world.tick(); });
    expect(ticks).toBe(26);
    expect(count, makers).toBeLessThanOrEqual(3);
    world.end();
  });
});

describe("what a collection of unreachable objects makes", () => {
  it("is the same few objects, however many variables it reads", () => {
    const collector = new ObjectCollector();
    const values = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`Value ${index}`, index % 3 ? index : `text ${index}`]));
    const objects = Array.from({ length: 40 }, (_, index) => new EngineObject({ classId: "Thing", guid: `thing-${index}`, variables: { ...values } }));
    for (let index = 1; index < objects.length; index += 1) objects[index - 1]!.setVariable("Next", objects[index]!);
    for (const object of objects) collector.register(object);
    const roots = [objects[0]!];
    const { count, makers } = madeBy(() => {
      collector.begin(roots);
      while (!collector.step(50)) { /* marks on */ }
      collector.finish(roots);
    });
    expect(collector.size).toBe(40);
    expect(count, makers).toBeLessThanOrEqual(16);
  });
});
