import { describe, expect, it } from "vitest";
import { SessionDiagnosticAggregator, type RuntimeDiagnostic } from "./diagnostics";

const thrown = (over: Partial<RuntimeDiagnostic>): RuntimeDiagnostic =>
  ({ code: "runtime.uncaught", message: "boom", severity: "error", assetGuid: "deep", frameId: 1, ...over });

describe("SessionDiagnosticAggregator", () => {
  it("keeps errors on different lines of one Code asset apart and counts a repeat on its line", () => {
    const report = new SessionDiagnosticAggregator();
    // Every error of a Code asset names the node that holds its source.
    report.push(thrown({ nodeId: "source", bodyLine: 2, bodyColumn: 76, message: "null" }));
    report.push(thrown({ nodeId: "source", bodyLine: 2, bodyColumn: 76, message: "null" }));
    report.push(thrown({ nodeId: "source", bodyLine: 5, message: "stack" }));
    expect(report.entries().map(({ message, count }) => [message, count])).toEqual([["null", 2], ["stack", 1]]);
  });

  it("merges a graph node's repeats, whatever they say", () => {
    const report = new SessionDiagnosticAggregator();
    report.push(thrown({ nodeId: "move", message: "a" }));
    report.push(thrown({ nodeId: "move", message: "b" }));
    report.push(thrown({ nodeId: "turn", message: "a" }));
    expect(report.entries().map(({ nodeId, count }) => [nodeId, count])).toEqual([["move", 2], ["turn", 1]]);
  });
});
