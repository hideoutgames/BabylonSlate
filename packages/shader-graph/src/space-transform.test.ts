import { expect, it } from "vitest";
import { createDefaultMaterialDocument } from "./document";
import type { MaterialDomain } from "./catalog";
import { materialNodeTitle, materialPaletteNodes } from "./serialize-material";
import { materialSpacesOf } from "./space-transform";
import { validateMaterialDocument } from "./validate";

it("names the spaces in the node's title, as it starts and as they are set", () => {
  const title = (type: string, properties = {}) => materialNodeTitle({ type, properties });
  expect(title("space.transformVector")).toBe("Vector Transform (Tangent to World)");
  expect(title("space.transformVector", { source: "world", destination: "view" })).toBe("Vector Transform (World to View)");
  expect(title("space.transformPosition")).toBe("Position Transform (Local to World)");
  // A place has no tangent space: the node keeps the space it starts with.
  expect(title("space.transformPosition", { source: "tangent", destination: "local" })).toBe("Position Transform (Local to Local)");
});

it("offers a Post-Process Material the world and the view alone, and says so of another space", () => {
  expect(materialSpacesOf("space.transformVector", "postProcess")).toEqual(["world", "view"]);
  const problems = (domain: MaterialDomain, properties: Record<string, unknown>) => {
    const doc = createDefaultMaterialDocument("Spaces", domain);
    doc.nodes.push({ id: "turn", type: "space.transformVector", position: { x: 0, y: 0 }, properties });
    return validateMaterialDocument(doc).filter((entry) => entry.nodeId === "turn").map((entry) => entry.message);
  };
  expect(problems("postProcess", { source: "world", destination: "view" })).toEqual([]);
  expect(problems("postProcess", {})).toEqual(['"Vector Transform (Tangent to World)" uses tangent space, which a Post-Process Material does not have. Choose World or View in the Inspector.']);
  for (const domain of ["surface", "landscape", "decal"] as const) expect(problems(domain, {}), domain).toEqual([]);
  // So the Add Node menu adds one that works there.
  const added = materialPaletteNodes("postProcess").find((row) => row.id === "space.transformVector")!;
  expect([added.title, added.defaultData]).toEqual(["Vector Transform (World to View)", { source: "world", destination: "view", __material: true }]);
});
