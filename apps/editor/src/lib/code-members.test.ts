import { describe, expect, it } from "vitest";
import { codeBaseMembersFor } from "@haptic/object-model";
import { defaultNodeRegistry } from "../services/graph-validation";
import { ENGINE_BASE_CLASSES } from "./class-asset-lookup";
import { nativeEventStubs } from "./class-event-catalog";

/**
 * The member table is the engine's own description of each base: its events are the native events a graph Class of
 * that base starts from, and each event's parameters are its node's data outputs, by the key the engine passes.
 */
describe("the engine base member table", () => {
  it.each([...ENGINE_BASE_CLASSES])("gives %s the native events a graph Class of it has", (base) => {
    const events = codeBaseMembersFor(base).members.flatMap((member) => member.eventType ? [member.eventType] : []);
    expect(events).toEqual(nativeEventStubs({ parentClass: base, assetType: "Class" }).map((stub) => stub.eventType));
  });

  it("passes each event's values as its node's data outputs", () => {
    const registry = defaultNodeRegistry();
    const checked = new Set<string>();
    for (const base of ENGINE_BASE_CLASSES) {
      for (const member of codeBaseMembersFor(base).members) {
        // A Debug Command's arguments are its own; a Behaviour Tree tick's delta is the call's, as for Event Tick.
        if (!member.eventType || member.eventType === "flow.event.commandRun" || checked.has(member.eventType)) continue;
        checked.add(member.eventType);
        const node = registry.get(member.eventType);
        expect(node, member.eventType).toBeDefined();
        const outputs = node!.pins({}).filter((pin) => pin.direction === "out" && pin.kind === "data").map((pin) => pin.id);
        const params = member.params.filter((param) => member.eventType !== "bt.event.tick" || param.source.kind !== "deltaSeconds");
        expect(params.map((param) => param.source.kind === "arg" ? param.source.key : param.name), member.eventType).toEqual(outputs);
      }
    }
    expect(checked.size).toBeGreaterThan(30);
  });
});
