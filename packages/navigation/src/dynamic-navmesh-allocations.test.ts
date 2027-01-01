import { expect, it } from "vitest";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { DynamicNavMesh } from "./dynamic-navmesh";
import { createNavigationBackend, initNavigation } from "./recast-backend";
import { NavTriangleSource } from "./tile-sources";

it("does nothing and makes nothing in a tick with nothing to build", async () => {
  await initNavigation();
  const nav = createNavigationBackend(), mesh = new DynamicNavMesh(nav, {}, () => {});
  let written = 0;
  const floor = new NavTriangleSource([0, 0, 0, 3000, 0, 0, 3000, 0, 3000, 0, 0, 3000], [0, 3, 2, 0, 2, 1]);
  const write = floor.write.bind(floor);
  mesh.add(Object.assign(floor, { write: (...args: Parameters<typeof write>) => { written += 1; write(...args); } }));
  mesh.build(Infinity);
  const before = [mesh.built, written, nav.navMeshRevision()];
  expect(mesh.built).toBeGreaterThan(20);
  expect(allocatedBytesPerCall(() => { mesh.build(); })).toBeLessThan(1);
  expect([mesh.built, written, nav.navMeshRevision()]).toEqual(before);
  mesh.dispose();
  nav.dispose();
});
