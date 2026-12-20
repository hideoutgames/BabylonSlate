import { describe, expect, it } from "vitest";
import { RENDER_EFFECTS_SEARCH_TEXT } from "./render-effects-fields";

describe("Post-Processing effect hints", () => {
  it("name the lowest quality level whose Post-Processing runs each effect", () => {
    expect(RENDER_EFFECTS_SEARCH_TEXT).toContain(
      "Darkens creases and contact points between visible PBR surfaces. Runs where Post-Processing quality allows it (Medium and above by default).",
    );
    expect(RENDER_EFFECTS_SEARCH_TEXT).toContain(
      "in PBR and CEL. Runs where Post-Processing quality allows it (Medium and above by default).",
    );
    expect(RENDER_EFFECTS_SEARCH_TEXT).toContain(
      "enable light shadows for occluded beams. Runs where Post-Processing quality allows it (High and above by default);",
    );
  });
});
