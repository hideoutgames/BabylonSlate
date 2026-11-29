import {
  uniqueGlobalEventFieldNames,
  type GlobalEventField,
  type GlobalEventPayload,
} from "@haptic/core";
import type { PinListRow } from "@haptic/editor-kit";
import type { GraphDocument } from "@haptic/graph-ui";
import { GLOBAL_EVENT_EVENT_TYPE } from "@haptic/scripting";
import { globalEventNodeTitle } from "@haptic/scripting-nodes";
import { defaultNodeRegistry, hydrateSerializedGraphForEditor } from "../services/graph-hydration";
import { globalEventNodePins } from "./global-event-catalog";

/** The read-only graph of a Global Event: its event node, with one output pin per field, as graphs show it. */
export function globalEventPreviewGraph(guid: string, payload: GlobalEventPayload): GraphDocument {
  const title = globalEventNodeTitle("event", payload.name);
  const graph = hydrateSerializedGraphForEditor(
    {
      nodes: [{
        id: "global-event",
        type: GLOBAL_EVENT_EVENT_TYPE,
        position: { x: 160, y: 80 },
        data: {
          __nodeType: GLOBAL_EVENT_EVENT_TYPE,
          globalEventGuid: guid,
          globalEventName: payload.name,
          pins: globalEventNodePins(payload.fields),
          title,
        },
      }],
      edges: [],
    },
    defaultNodeRegistry(),
    { globalEvents: [{ guid, name: payload.name, fields: payload.fields }] },
  );
  return { nodes: graph.nodes, edges: graph.edges } as GraphDocument;
}

/** A field as a Fields list row: the row id is the field's stable id. */
export function globalEventFieldRow(field: GlobalEventField): PinListRow {
  return {
    id: field.id,
    name: field.name,
    type: field.typeId,
    ...(field.container ? { container: field.container } : {}),
    ...(field.typeClassId ? { typeClassId: field.typeClassId } : {}),
    ...(field.keyTypeId ? { keyTypeId: field.keyTypeId } : {}),
    ...(field.keyTypeClassId ? { keyTypeClassId: field.keyTypeClassId } : {}),
    ...(field.typeId === "delegate" ? { signature: (field.signature ?? []) as PinListRow["signature"] } : {}),
  };
}

/**
 * The edited rows as fields, in order, each keeping its row id as its stable id (a new row's is the one the list
 * made), with names made unique (`uniqueGlobalEventFieldNames`).
 */
export function globalEventFieldsFromRows(rows: readonly PinListRow[]): GlobalEventField[] {
  const names = uniqueGlobalEventFieldNames(rows.map((row) => row.name));
  return rows.map((row, index) => {
    const container = row.container === "array" || row.container === "map" ? row.container : undefined;
    return {
      id: row.id,
      name: names[index]!,
      typeId: String(row.type),
      ...(row.typeClassId?.trim() ? { typeClassId: row.typeClassId.trim() } : {}),
      ...(container ? { container } : {}),
      ...(container === "map" && row.keyTypeId ? { keyTypeId: row.keyTypeId } : {}),
      ...(container === "map" && row.keyTypeClassId ? { keyTypeClassId: row.keyTypeClassId } : {}),
      ...(row.type === "delegate" ? { signature: (row.signature ?? []).map((input) => ({ ...input })) } : {}),
    };
  });
}

/** Fields of `before` that `after` no longer holds, by stable id: a removal goes through the reference check. */
export function removedGlobalEventFields(before: readonly GlobalEventField[], after: readonly GlobalEventField[]): GlobalEventField[] {
  const kept = new Set(after.map((field) => field.id));
  return before.filter((field) => !kept.has(field.id));
}
