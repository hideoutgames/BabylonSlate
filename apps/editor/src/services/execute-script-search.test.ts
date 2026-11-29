import { describe, expect, it } from "vitest";
import { searchPaletteNodes } from "@haptic/graph-ui";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { scriptPaletteNodes } from "./graph-validation";

describe("Add Node search for Execute Script", () => {
  // The Class graph palette as the editor builds it from the real node catalog, searched as Add Node searches it.
  const nodes = scriptPaletteNodes(createDefaultNodeRegistry(), { parentClass: "Actor", classId: "Hero" });

  it.each(["TypeScript", "JavaScript", "JS", "TS", "Script", "Code", "typescript", "execute script"])("finds it by %j", (query) => {
    expect(searchPaletteNodes(nodes, query).map((node) => node.id)).toContain("debug.executeScript");
  });
});
