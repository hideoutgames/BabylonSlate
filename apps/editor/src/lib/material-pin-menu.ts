/**
 * The Material and Material Function canvases' items in a pin's menu (`GraphEditor.contextMenuItemsForPin`,
 * after the canvas's own Break Links). Picking one builds the whole next document, so the host commits it
 * as one change (one Undo step).
 */
import { useCallback, useRef } from "react";
import type { NestedMenuItem } from "@haptic/editor-kit";
import {
  isMaterialGenericInput,
  materialTypeLabel,
  readMaterialPinType,
  setMaterialPinType,
  type MaterialFunctionDocument,
  type MaterialGraphEdge,
  type MaterialGraphNode,
  type MaterialNumericType,
} from "@haptic/shader-graph";

type MaterialGraph = { nodes: MaterialGraphNode[]; edges: MaterialGraphEdge[] };

/** The types **Convert Pin** offers, in menu order. */
const PIN_TYPES: readonly MaterialNumericType[] = ["float", "vec2", "vec3", "vec4"];

const isPinType = (value: string): value is MaterialNumericType => (PIN_TYPES as readonly string[]).includes(value);

/**
 * A Material pin's host menu items: **Convert Pin** on an unwired generic input (a math node's input, never
 * a Custom GLSL or Material Function call pin, which are declared), its own type checked. The pick sets the
 * pin's own type and re-expresses its default (`setMaterialPinType`); wires and other pins are untouched.
 * Wired, output and declared pins get nothing: a wire decides a wired pin's type.
 */
export function materialPinMenuItems<T extends MaterialGraph>(
  document: T,
  nodeId: string,
  pinId: string,
  commit: (next: T) => void,
  functions: Record<string, MaterialFunctionDocument> = {},
): NestedMenuItem[] {
  const node = document.nodes.find((entry) => entry.id === nodeId);
  if (!node || !isMaterialGenericInput(document, nodeId, pinId, { functions })) return [];
  if (document.edges.some((edge) => edge.targetNodeId === nodeId && edge.targetPinId === pinId)) return [];
  const current = readMaterialPinType(node.properties, pinId);
  return [{
    type: "submenu",
    id: "convert-pin",
    label: "Convert Pin",
    testId: "material-pin-convert",
    items: [{
      type: "radio-group",
      id: "convert-pin-type",
      value: current,
      closeOnClick: true,
      onValueChange: (value) => {
        if (!isPinType(value)) return;
        const next = setMaterialPinType(document, nodeId, pinId, value, { functions });
        if (next) commit(next);
      },
      items: PIN_TYPES.map((type) => ({
        id: type,
        value: type,
        label: materialTypeLabel(type),
        testId: `material-pin-convert-${type}`,
      })),
    }],
  }];
}

/** `GraphEditor.contextMenuItemsForPin` for a Material or Material Function canvas, reading the document as it is when opened. */
export function useMaterialPinMenu<T extends MaterialGraph>(
  document: T,
  commit: (next: T) => void,
  functions: Record<string, MaterialFunctionDocument>,
): (nodeId: string, pinId: string) => NestedMenuItem[] {
  const current = useRef({ document, functions });
  current.current = { document, functions };
  return useCallback(
    (nodeId: string, pinId: string) => materialPinMenuItems(current.current.document, nodeId, pinId, commit, current.current.functions),
    [commit],
  );
}
