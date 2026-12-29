import { describe, expect, it } from "vitest";
import { renderNodePreviews } from "./node-previews/render";

describe("node previews", () => {
  it("leaves no style on a drawing's svg, which Vue would not compile to a static string", () => {
    const previews = renderNodePreviews();
    const styled = Object.entries(previews)
      .filter(([, preview]) => /<svg [^>]* style="/.test(preview.html ?? ""))
      .map(([id]) => id);
    expect(styled).toEqual([]);
    // An Array pin's glyph keeps its colour on its handle and takes its size from the docs theme.
    const array = previews["class/flow.event.richTextUpdateLetters"]?.html ?? "";
    expect(array).toMatch(/color:var\(--pin-object\);?"[^>]*><svg [^>]*class="[^"]*graph-pin-visual/);
    // Every node's preview is rendered, which takes longer with each node added and several times longer under coverage.
  }, 40_000);
});
