import { describe, expect, it } from "vitest";
import { ENGINE_BASE_CLASSES, codeBaseMembersFor, engineClassAncestry, engineEventTypeClassIds } from "@haptic/object-model";
import { defaultNodeRegistry } from "../services/graph-validation";
import { nativeEventStubs } from "./class-event-catalog";

/**
 * The member table is the engine's own description of each base: its events are the native events a graph Class of
 * that base starts from, and each event's parameters are its node's data outputs, by the key the engine passes.
 */
describe("the engine base member table", () => {
  it.each([...ENGINE_BASE_CLASSES])("gives %s the native events a graph Class of it has", (base) => {
    // Component events and Event On Save Migration are events a graph Class adds itself, not native stubs.
    const events = codeBaseMembersFor(base).members.flatMap((member) => member.eventType && !member.componentEvent && member.eventType !== "flow.event.saveMigration" ? [member.eventType] : []);
    expect(events).toEqual(nativeEventStubs({ parentClass: base, assetType: "Class" }).map((stub) => stub.eventType));
  });

  it.each([...ENGINE_BASE_CLASSES])("gives %s every component event of the catalog only when it is an Actor or Actor Component", (base) => {
    const receives = engineClassAncestry(base).some((id) => id === "Actor" || id === "ActorComponent");
    const members = codeBaseMembersFor(base).members.filter((member) => member.componentEvent);
    expect(members.map((member) => member.eventType)).toEqual(receives ? Object.keys(engineEventTypeClassIds()) : []);
    // The sending component is the last parameter, after the event's values; none is in a new asset's template.
    // Only a Scene Layer actor's pointer events also arrive with no component, so only theirs may be null.
    const unbound = ["mouseEnter", "mouseLeave", "click", "pressStart", "pressEnd"];
    for (const member of members) {
      const type = unbound.includes(member.name) ? "ActorComponent | null" : "ActorComponent";
      expect(member.params.at(-1), member.name).toEqual({ name: "component", type, source: { kind: "component" } });
      expect(member.unboundToo === true, member.name).toBe(unbound.includes(member.name));
      expect(member.template, member.name).toBe(false);
    }
  });

  it("names each component event's method after its export, a leading acronym lowered", () => {
    const names = Object.fromEntries(codeBaseMembersFor("Actor").members.filter((member) => member.componentEvent).map((member) => [member.entry, member.name]));
    expect(names).toMatchObject({
      onHit: "hit", onBeginOverlap: "beginOverlap", onClick: "click", onMouseEnter: "mouseEnter", onTextChanged: "textChanged",
      onUIValueChanged: "uiValueChanged", onUITextChanged: "uiTextChanged", onLetterShown: "letterShown", onMovementLanded: "movementLanded",
    });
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
        // A component event's last parameter is the sending component, which no event node outputs.
        const params = member.params.filter((param) => (member.eventType !== "bt.event.tick" || param.source.kind !== "deltaSeconds") && param.source.kind !== "component");
        expect(params.map((param) => param.source.kind === "arg" ? param.source.key : param.name), member.eventType).toEqual(outputs);
      }
    }
    expect(checked.size).toBeGreaterThan(30);
  });
});
