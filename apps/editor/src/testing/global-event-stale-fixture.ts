import type { SerializedGraph } from "@haptic/core";
import type { ScriptBundleEntry } from "@haptic/bridge";

/**
 * A Global Event changed after the graphs using it were saved. Saved with fields Points (Int, id `a`), Who (String,
 * `b`) and Extra (Int, `c`); now Label (String, `b`, renamed and moved first), Points (Float, `a`, retyped) and
 * Bonus (Int, `d`, added), with Extra removed.
 */
export const STALE_GLOBAL_EVENT_GUID = "ge-ping";

export const SAVED_FIELDS = [
  { id: "a", name: "Points", typeId: "int", direction: "in" },
  { id: "b", name: "Who", typeId: "string", direction: "in" },
  { id: "c", name: "Extra", typeId: "int", direction: "in" },
];

export const CURRENT_PAYLOAD = {
  name: "Ping",
  fields: [
    { id: "b", name: "Label", typeId: "string" },
    { id: "a", name: "Points", typeId: "float" },
    { id: "d", name: "Bonus", typeId: "int" },
  ],
};

const saved = { globalEventGuid: STALE_GLOBAL_EVENT_GUID, globalEventName: "Ping", pins: SAVED_FIELDS };
const at = (x: number) => ({ x, y: 0 });
const exec = (id: string, source: string, target: string) => ({ id, source, target, sourceHandle: "execOut", targetHandle: "execIn" });
const value = (id: string, source: string, field: string, target: string) => ({ id, source, target, sourceHandle: field, targetHandle: "value" });

/** Hero (saved before the change): Begin Play calls Ping with Points 4, Who "hero" and Extra 9. */
export const STALE_CALLER: SerializedGraph = {
  nodes: [
    { id: "begin", type: "flow.event.beginPlay", position: at(0), data: {} },
    { id: "call", type: "globalEvent.call", position: at(200), data: { ...saved, "default:a": 4, "default:b": "hero", "default:c": 9 } },
  ],
  edges: [exec("e", "begin", "call")],
};

/** Fan (saved before the change): Global Ping prints Points, then Who, then Extra, keyed Fan. */
export const STALE_RECEIVER: SerializedGraph = {
  nodes: [
    { id: "ping", type: "globalEvent.event", position: at(0), data: saved },
    { id: "log-a", type: "debug.print", position: at(200), data: { "default:key": "Fan", enabledState: "enabled" } },
    { id: "log-b", type: "debug.print", position: at(400), data: { "default:key": "Fan", enabledState: "enabled" } },
    { id: "log-c", type: "debug.print", position: at(600), data: { "default:key": "Fan", enabledState: "enabled" } },
  ],
  edges: [
    exec("e1", "ping", "log-a"), exec("e2", "log-a", "log-b"), exec("e3", "log-b", "log-c"),
    value("w-a", "ping", "a", "log-a"), value("w-b", "ping", "b", "log-b"), value("w-c", "ping", "c", "log-c"),
  ],
};

/** Bonus (saved after the change): Global Ping prints Bonus, keyed Bonus. */
export const CURRENT_RECEIVER: SerializedGraph = {
  nodes: [
    { id: "ping", type: "globalEvent.event", position: at(0), data: { ...saved, pins: CURRENT_PAYLOAD.fields.map((field) => ({ ...field, direction: "in" })) } },
    { id: "log", type: "debug.print", position: at(200), data: { "default:key": "Bonus", enabledState: "enabled" } },
  ],
  edges: [exec("e1", "ping", "log"), value("w", "ping", "d", "log")],
};

/**
 * Runs `scripts` in a Play session with a Fan, a Bonus and then a Hero, and returns what the Fan and Bonus printed:
 * what the Hero's call delivered.
 */
export async function runStaleGlobalEventScripts(scripts: readonly ScriptBundleEntry[]): Promise<string[]> {
  const { createInProcessRuntime } = await import("@haptic/runtime");
  const commands: Array<{ type: string; key?: string; message?: string }> = [];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command as never) });
  try {
    await runtime.loadScripts(scripts.filter((script) => ["Hero", "Fan", "Bonus"].includes(script.classId)));
    runtime.start();
    for (const classId of ["Fan", "Bonus", "Hero"]) runtime.spawnScriptedActor({ classId });
    return commands.flatMap((command) =>
      command.type === "print" && (command.key === "Fan" || command.key === "Bonus") ? [`${command.key}: ${command.message}`] : []);
  } finally {
    runtime.stop();
  }
}

/** What the Hero's stale call delivers: the renamed and retyped fields by id, the added one's default, the removed one's wire dropped. */
export const STALE_DELIVERY = ["Fan: 4", "Fan: hero", "Fan: ", "Bonus: 0"];
