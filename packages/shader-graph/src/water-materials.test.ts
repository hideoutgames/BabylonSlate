import { expect, it } from "vitest";
import { createWaterMaterialDocument } from "./water-materials";

it("lays the water Material's nodes out apart, each left of what it feeds", () => {
  const { nodes, edges } = createWaterMaterialDocument("Sea");
  const at = (id: string) => nodes.find((node) => node.id === id)!.position;
  for (const edge of edges) expect(at(edge.sourceNodeId).x, edge.id).toBeLessThan(at(edge.targetNodeId).x);
  for (const [index, a] of nodes.entries()) for (const b of nodes.slice(index + 1)) {
    const apart = Math.abs(a.position.x - b.position.x) >= 400 || Math.abs(a.position.y - b.position.y) >= 140;
    expect(apart, `${a.id} and ${b.id}`).toBe(true);
  }
});
