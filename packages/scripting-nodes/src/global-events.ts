import {
  EXEC,
  pinTypeForVariable,
  GLOBAL_EVENT_CALL_TYPE,
  GLOBAL_EVENT_EVENT_TYPE,
  globalEventGuidOf,
  pin,
  type NodeDefinition,
} from "@haptic/scripting";
import { EXEC_PIN_IDS, memberArgPinId, memberPinRows, objectLiteralKey, type MemberPinRow } from "./member-pins";
import { shareIfContainerType } from "./cow-helpers";

/** Add Node category of the Global Event rows. */
export const GLOBAL_EVENT_CATEGORY = "globalEvents";

/** Catalog ids of the two nodes bound to one Global Event asset. */
export const GLOBAL_EVENT_NODE_TYPE_IDS = {
  call: GLOBAL_EVENT_CALL_TYPE,
  event: GLOBAL_EVENT_EVENT_TYPE,
} as const;

export type GlobalEventNodeAction = keyof typeof GLOBAL_EVENT_NODE_TYPE_IDS;

export function isGlobalEventNodeType(typeId: string): boolean {
  return typeId === GLOBAL_EVENT_CALL_TYPE || typeId === GLOBAL_EVENT_EVENT_TYPE;
}

/** Canvas title of a Global Event node: `Global Score Changed`, `Call Global Score Changed`. */
export function globalEventNodeTitle(action: GlobalEventNodeAction, eventName: string): string {
  const name = eventName.trim() || "Event";
  return action === "call" ? `Call Global ${name}` : `Global ${name}`;
}

/** A field row as the nodes keep it: a signature row with the field's stable `id`. */
type FieldRow = MemberPinRow & { id?: string };

/** The field's stable id, the pin id and value key of its pin on both nodes. */
export function globalEventFieldPinId(id: string): string {
  return memberArgPinId(id, EXEC_PIN_IDS);
}

/** One data pin per field row with an id and a name, in field order, named after the field. */
function fieldPins(properties: Record<string, unknown>, direction: "in" | "out") {
  return (memberPinRows(properties) as FieldRow[]).flatMap((row) => {
    if (!row || typeof row.id !== "string" || !row.id || typeof row.name !== "string" || !row.name) return [];
    if (row.typeId === "exec") return [];
    return [pin(globalEventFieldPinId(row.id), row.name, direction, pinTypeForVariable(row))];
  });
}

/**
 * Node properties of both nodes: `globalEventGuid` (the asset), `globalEventName` (its event name,
 * for the title) and `pins`, the event's fields as signature rows, which hydration refreshes from
 * the asset. A field is an output of the event node and an input of the call node, in field order, with the field's
 * stable id as its pin id and value key, so a renamed or moved field keeps its wires and defaults.
 */
export const globalEventNodes: NodeDefinition[] = [
  {
    id: GLOBAL_EVENT_EVENT_TYPE,
    title: "Global Event",
    category: GLOBAL_EVENT_CATEGORY,
    description: "Runs when any graph calls this Global Event.",
    pure: true,
    pins: (properties) => [
      pin("execOut", "then", "out", EXEC),
      ...fieldPins(properties, "out"),
    ],
    codegen: (ctx) => {
      const out: Record<string, string> = {};
      for (const pinDef of ctx.node.pins) {
        if (pinDef.kind === "exec" || pinDef.direction !== "out") continue;
        // The call passes each field under its id; every receiver reads the same shared value.
        out[pinDef.id] = `(ctx.commandArgs[${JSON.stringify(pinDef.id)}])`;
      }
      if (Object.keys(out).length === 0) return;
      return out;
    },
  },
  {
    id: GLOBAL_EVENT_CALL_TYPE,
    title: "Call Global Event",
    category: GLOBAL_EVENT_CATEGORY,
    description: "Runs the Global Event on every object that receives it, in the order they began, then continues.",
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      ...fieldPins(properties, "in"),
    ],
    codegen: (ctx) => {
      const args: string[] = [];
      for (const pinDef of ctx.node.pins) {
        if (pinDef.direction !== "in" || pinDef.kind === "exec") continue;
        // Every receiver gets the same value, so an array or Map is shared among them.
        args.push(`${objectLiteralKey(pinDef.id)}: ${shareIfContainerType(ctx, pinDef.type, ctx.input(pinDef.id))}`);
      }
      const guid = globalEventGuidOf(ctx.node.properties);
      ctx.emit(`ctx.callGlobalEvent(${JSON.stringify(guid)}, { ${args.join(", ")} });`);
    },
  },
];
