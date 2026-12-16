import { describe, expect, it } from "vitest";
import { graphToolbarOverflow, type GraphToolbarAction } from "./graph-toolbar-layout";

const ALL: GraphToolbarAction[] = ["copy", "paste", "duplicate", "delete", "breakLinks", "format"];

// Widths by hand from the island's box model: 8px of padding and border, 28px buttons, 2px gaps
// between items, 7px separators between groups. All six actions in three groups:
// 8 + 6*28 + 2*7 + 7*2 = 204.
describe("graphToolbarOverflow", () => {
  it("keeps every action when the island fits, or when the width is not known yet", () => {
    expect(graphToolbarOverflow(ALL, 204)).toEqual([]);
    expect(graphToolbarOverflow(ALL, 0)).toEqual([]);
    expect(graphToolbarOverflow(ALL, -40)).toEqual([]);
  });

  it("moves Format, Break Links, Duplicate, then Delete into More, and Copy and Paste last", () => {
    // Format alone in More saves nothing (More takes its place), so Break Links follows:
    // Copy, Paste, Duplicate | Delete | More = 8 + 5*28 + 2*7 + 6*2 = 174.
    expect(graphToolbarOverflow(ALL, 203)).toEqual(["format", "breakLinks"]);
    expect(graphToolbarOverflow(ALL, 174)).toEqual(["format", "breakLinks"]);
    // Copy, Paste | Delete | More = 8 + 4*28 + 2*7 + 5*2 = 144.
    expect(graphToolbarOverflow(ALL, 173)).toEqual(["format", "breakLinks", "duplicate"]);
    expect(graphToolbarOverflow(ALL, 144)).toEqual(["format", "breakLinks", "duplicate"]);
    // Copy, Paste | More = 8 + 3*28 + 7 + 3*2 = 105.
    expect(graphToolbarOverflow(ALL, 143)).toEqual(["format", "breakLinks", "duplicate", "delete"]);
    expect(graphToolbarOverflow(ALL, 105)).toEqual(["format", "breakLinks", "duplicate", "delete"]);
    // Copy | More = 8 + 2*28 + 7 + 2*2 = 75.
    expect(graphToolbarOverflow(ALL, 104)).toEqual(["format", "breakLinks", "duplicate", "delete", "paste"]);
    expect(graphToolbarOverflow(ALL, 75)).toEqual(["format", "breakLinks", "duplicate", "delete", "paste"]);
    expect(graphToolbarOverflow(ALL, 74)).toEqual(["format", "breakLinks", "duplicate", "delete", "paste", "copy"]);
    expect(graphToolbarOverflow(ALL, 20)).toEqual(["format", "breakLinks", "duplicate", "delete", "paste", "copy"]);
  });

  it("counts the host's extras, which always stay", () => {
    // 204 + a 7px separator and the 60px extras, with a 2px gap before each: 275.
    expect(graphToolbarOverflow(ALL, 275, 60)).toEqual([]);
    expect(graphToolbarOverflow(ALL, 274, 60)).toEqual(["format", "breakLinks"]);
  });

  it("collapses only the actions the host shows", () => {
    // A Behaviour Tree shows Delete and Format: 8 + 2*28 + 7 + 2*2 = 75.
    expect(graphToolbarOverflow(["delete", "format"], 75)).toEqual([]);
    expect(graphToolbarOverflow(["delete", "format"], 74)).toEqual(["format", "delete"]);
  });
});
