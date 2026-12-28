import { strayReferences } from "@haptic/editor-kit/test-support/stray-references";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SerializedGraph } from "@haptic/core";
import { MathExpressionDetails } from "./inspector-math-expression";
import { commitMathExpressionFormula } from "../lib/math-expression-edit";
import { LOGIC_GRAPH_LOCATION } from "../lib/graph-location";
import type { TextField } from "../services/text-editor-bindings";
import type { OpenDocument } from "../services/document-service";

const harness = vi.hoisted(() => ({
  openDocuments: [] as unknown[],
  applyGraphChange: vi.fn(async () => true),
}));
vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: "graph:assets/Test.class.hasset" }),
}));
vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => harness),
);

const FIELD: TextField = { kind: "graph-node", property: "formula", location: LOGIC_GRAPH_LOCATION, functionId: null, nodeId: "mx" };

afterEach(() => {
  cleanup();
  harness.openDocuments = [];
  harness.applyGraphChange.mockClear();
});

describe("Math Expression Details", () => {
  it("edits the formula inline and commits it once to the node, when focus leaves the field", () => {
    harness.openDocuments = [{
      id: "graph:assets/Test.class.hasset",
      ref: { kind: "graph", path: "assets/Test.class.hasset", label: "Test Class" },
      content: { nodes: [{ id: "mx", type: "math.expression", position: { x: 0, y: 0 }, data: { formula: "y = a * 2" } }], edges: [] },
      layout: null,
      dirty: false,
    } satisfies OpenDocument];
    render(<MathExpressionDetails nodeId="mx" data={{ formula: "y = a * 2" }} formulaField={FIELD} onPatch={() => {}} />);
    const editor = screen.getByTestId("math-expression-formula-field-editor") as HTMLTextAreaElement;
    expect(editor.value).toBe("y = a * 2");
    expect(screen.getByLabelText("Formula")).toBe(editor);
    fireEvent.change(editor, { target: { value: "y = a * 3" } });
    fireEvent.change(editor, { target: { value: "y = b * 3" } });
    expect(harness.applyGraphChange).not.toHaveBeenCalled();
    fireEvent.blur(editor, { relatedTarget: document.body });
    expect(harness.applyGraphChange).toHaveBeenCalledTimes(1);
    const [id, graph] = harness.applyGraphChange.mock.calls[0] as unknown as [string, SerializedGraph];
    expect(id).toBe("graph:assets/Test.class.hasset");
    expect(graph.nodes[0]!.data.formula).toBe("y = b * 3");
  });

  it("shows the formula's error with its position", () => {
    render(<MathExpressionDetails nodeId="mx" data={{ formula: "y = (a", pinFormula: "y = a" }} formulaField={FIELD} onPatch={() => {}} />);
    expect(screen.getByTestId("math-expression-formula-error").textContent).toBe("Line 1, column 7: Expected ')' but found the end of the formula");
  });

  it("gives each input a type row that follows its wire (Auto) until a type is chosen", async () => {
    const onPatch = vi.fn();
    render(<MathExpressionDetails nodeId="mx" data={{ formula: "y = p * s", wiredInputTypes: { p: "vec3" }, "default:in_s": 2 }} formulaField={FIELD} onPatch={onPatch} />);
    expect(screen.getByTestId("property-math-input-type-p").textContent).toContain("Auto");
    expect(screen.getByText("Vector3")).toBeTruthy();
    fireEvent.click(screen.getByTestId("property-math-input-type-s"));
    const option = await screen.findByRole("option", { name: "Vector2" });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    expect(onPatch.mock.calls).toEqual([[{ inputTypes: { s: "vec2" }, "default:in_s": undefined }]]);
  });

  it("shows no type rows for a formula without inputs", () => {
    render(<MathExpressionDetails nodeId="mx" data={{ formula: "y = pi" }} formulaField={FIELD} onPatch={() => {}} />);
    expect(screen.queryByTestId("property-math-input-type-pi")).toBeNull();
  });
});

describe("commitMathExpressionFormula", () => {
  const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
  const graph: SerializedGraph = {
    nodes: [node("src", "variables.get"), node("mx", "math.expression", { formula: "y = a + b" })],
    edges: [
      { id: "ea", source: "src", target: "mx", sourceHandle: "value", targetHandle: "in_a" },
      { id: "eb", source: "src", target: "mx", sourceHandle: "value", targetHandle: "in_b" },
    ],
  };

  it("renames the wire of a renamed input and drops the wire of a removed one in the same change", () => {
    const renamed = commitMathExpressionFormula(graph, "mx", "y = speed + b", null);
    expect(renamed.edges.map((edge) => edge.targetHandle)).toEqual(["in_speed", "in_b"]);
    const removed = commitMathExpressionFormula(graph, "mx", "y = a", null);
    expect(removed.edges.map((edge) => edge.targetHandle)).toEqual(["in_a"]);
    expect(removed.nodes[1]!.data.formula).toBe("y = a");
  });

  it("edits the open function's slice", () => {
    const withFunction: SerializedGraph = { nodes: [], edges: [], functionGraphs: { fn: { nodes: graph.nodes, edges: graph.edges } } };
    const next = commitMathExpressionFormula(withFunction, "mx", "y = b", "fn");
    expect(next.functionGraphs!.fn!.edges.map((edge) => edge.targetHandle)).toEqual(["in_b"]);
    expect(next.nodes).toEqual([]);
  });
});

it("labels its Formula while another tab shows a Math Expression", () => {
  const details = <MathExpressionDetails nodeId="mx" data={{ formula: "y = a * 2" }} formulaField={FIELD} onPatch={() => {}} />;
  render(<><div>{details}</div><div data-testid="shown">{details}</div></>);
  expect(strayReferences(screen.getByTestId("shown"))).toEqual([]);
});
