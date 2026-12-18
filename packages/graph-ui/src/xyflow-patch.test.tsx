import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { act, cleanup, render } from "@testing-library/react";
import { useStoreApi } from "@xyflow/react";
import { afterEach, describe, expect, it } from "vitest";
import { GraphEditor } from "./graph-editor";
import type { GraphDocument } from "./graph-types";

afterEach(cleanup);

// The canvas relies on `patches/@xyflow__react@12.12.1.patch`; these fail if an XYFlow upgrade drops it.
describe("patched XYFlow", () => {
  it("is the module the editor and the tests load", () => {
    // The UMD entry `require` resolves sits beside the ESM builds that Vite (index.js) and Node (index.mjs) load.
    const umd = createRequire(import.meta.url).resolve("@xyflow/react");
    const esm = join(dirname(dirname(umd)), "esm");
    for (const file of ["index.js", "index.mjs"]) {
      expect(readFileSync(join(esm, file), "utf8"), file).toContain("[haptic] Update keys");
    }
  });

  const pins = [
    { id: "execIn", name: "exec", kind: "exec" as const, direction: "in" as const, type: { kind: "exec" } },
    { id: "execOut", name: "then", kind: "exec" as const, direction: "out" as const, type: { kind: "exec" } },
  ];
  const graph: GraphDocument = {
    nodes: Array.from({ length: 6 }, (_, index) => ({
      id: `n${index}`,
      type: "debug.log",
      position: { x: index * 400, y: 0 },
      data: { __pins: pins },
    })),
    edges: Array.from({ length: 5 }, (_, index) => ({
      id: `w${index}`, source: `n${index}`, sourceHandle: "execOut", target: `n${index + 1}`, targetHandle: "execIn",
    })),
  };

  function renderCanvas() {
    let store!: ReturnType<typeof useStoreApi>;
    function Probe() {
      store = useStoreApi();
      return null;
    }
    render(<GraphEditor initialGraph={graph} sessionViewport={{ x: 0, y: 0, zoom: 1 }} toolbarExtra={<Probe />} />);
    // Every mounted node's and wire's selector looks its nodes up; count the lookups an update causes.
    const { nodeLookup } = store.getState();
    const get = nodeLookup.get.bind(nodeLookup);
    let lookups = 0;
    nodeLookup.get = (id: string) => {
      lookups += 1;
      return get(id);
    };
    return { store, lookups: () => lookups, reset: () => { lookups = 0; } };
  }

  it("runs no node or wire selector for a pan or zoom", () => {
    const canvas = renderCanvas();
    expect(canvas.store.getState().nodeLookup.size).toBe(6);
    // Control: an update the nodes do read runs their selectors.
    act(() => canvas.store.setState({ elevateEdgesOnSelect: !canvas.store.getState().elevateEdgesOnSelect }));
    expect(canvas.lookups()).toBeGreaterThanOrEqual(6);
    canvas.reset();
    act(() => canvas.store.setState({ transform: [120, -40, 0.5] }));
    expect(canvas.lookups()).toBe(0);
  });

  it("runs no node or wire selector while a dragged wire moves", () => {
    const canvas = renderCanvas();
    const fromHandle = { id: "execOut", nodeId: "n0", type: "source" as const, position: "right" as const, x: 0, y: 0, width: 10, height: 10 };
    act(() => canvas.store.getState().updateConnection({
      inProgress: true, isValid: null, from: { x: 0, y: 0 }, fromHandle, fromPosition: "right",
      fromNode: canvas.store.getState().nodeLookup.get("n0")!, to: { x: 50, y: 50 }, toHandle: null, toPosition: "left", toNode: null, pointer: { x: 50, y: 50 },
    } as never));
    canvas.reset();
    act(() => canvas.store.getState().updateConnection({ ...canvas.store.getState().connection, to: { x: 90, y: 60 }, pointer: { x: 90, y: 60 } } as never));
    expect(canvas.lookups()).toBe(0);
  });
});
