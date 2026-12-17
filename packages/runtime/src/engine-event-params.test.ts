import { describe, expect, it } from "vitest";
import { ENGINE_CLASS_SCRIPT_APIS, type EngineScriptEvent } from "@haptic/object-model";
import { pinTypeForVariable } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";

/**
 * An engine event's `params` feed its default actor's dispatcher inputs (so Assign's custom event outputs and the
 * values forwarded to it) and a Code class's method parameters. They must be what the event node outputs and what
 * the runtime passes in `ctx.args`, or those values are lost.
 */
const registry = createDefaultNodeRegistry();

function engineEvents(): EngineScriptEvent[] {
  const byType = new Map<string, EngineScriptEvent>();
  for (const api of ENGINE_CLASS_SCRIPT_APIS) {
    for (const event of [...api.events ?? [], ...api.nativeEvents ?? []]) byType.set(event.eventType, event);
  }
  return [...byType.values()];
}

describe("engine event params", () => {
  it("equal every event node's value outputs, by id and type", () => {
    const mismatched: string[] = [];
    for (const event of engineEvents()) {
      const definition = registry.get(event.eventType);
      if (!definition) continue;
      const outputs = definition.pins({}).filter((pin) => pin.direction === "out" && pin.kind !== "exec")
        .map((pin) => [pin.id, pin.type]);
      const params = (event.params ?? []).map((pin) => [pin.name, pinTypeForVariable(pin)]);
      try {
        expect(params).toEqual(outputs);
      } catch {
        mismatched.push(`${event.eventType}: params ${JSON.stringify(params.map(([name]) => name))}, node ${JSON.stringify(outputs.map(([id]) => id))}`);
      }
    }
    expect(mismatched).toEqual([]);
  });

  // The `ctx.args` keys each runtime family passes, read from its dispatch code (cited per row).
  const dispatchKeys: Array<[string, string[], string]> = [
    ["flow.event.uiValueChanged", ["value"], "ui-controls2d-runtime.ts notify"],
    ["flow.event.uiRangeChanged", ["lowerValue", "upperValue"], "ui-controls2d-runtime.ts notify"],
    ["flow.event.uiCheckedChanged", ["checked"], "ui-controls2d-runtime.ts notify"],
    ["flow.event.uiTextChanged", ["text"], "ui-controls2d-runtime.ts notify"],
    ["flow.event.uiTextSubmitted", ["text"], "ui-controls2d-runtime.ts input"],
    ["flow.event.uiSelectionChanged", ["index", "value"], "ui-controls2d-runtime.ts notify"],
    ["flow.event.textChanged", ["text"], "script-host.ts text write"],
    ["flow.event.richTextLetterShown", ["index", "character"], "text2d-appear-runtime.ts queue"],
    ["flow.event.particlesFinished", ["reason"], "driver.ts particles finished"],
    ["flow.event.hit", ["hitResult", "otherActor", "location", "normal"], "runtime-physics-worlds.ts dispatchHit"],
    ["flow.event.beginOverlap", ["instigator"], "runtime-physics-worlds.ts dispatchOverlap"],
    ["flow.event.endOverlap", ["instigator"], "runtime-physics-worlds.ts dispatchOverlap"],
    ...["movementStarted", "movementStopped", "movementJumped", "movementLeftGround", "movementLanded"]
      .map((id): [string, string[], string] => [`flow.event.${id}`, ["velocity", "speed"], "movement.ts transitions"]),
  ];
  it.each(dispatchKeys)("name %s's params by the keys the runtime passes", (eventType, keys) => {
    const event = engineEvents().find((entry) => entry.eventType === eventType);
    expect((event?.params ?? []).map((pin) => pin.name)).toEqual(keys);
  });
});
