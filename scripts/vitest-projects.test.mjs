import { test } from "node:test";
import assert from "node:assert/strict";

const project = async (name) =>
  (await import(new URL(`../vitest.projects.${name}.ts`, import.meta.url))).default.test;

test("only the jsdom project processes stylesheets, since only its tests read computed styles", async () => {
  // Role queries and components read the stylesheets' hiding and overflow rules in jsdom.
  assert.equal((await project("jsdom")).css, true);
  // The node project has no DOM to read them, so its stylesheet imports stay Vitest's empty stub.
  assert.equal((await project("node")).css, undefined);
  assert.equal((await project("babylon")).css, undefined);
});

test("a unit test has 15 seconds on CI, whose runners' speed varies, and 5 elsewhere", async () => {
  const { unitTestTimeout } = await import("../vitest.environments.ts");
  for (const CI of ["true", "1"]) assert.equal(unitTestTimeout({ CI }), 15_000);
  for (const env of [{}, { CI: "" }, { CI: "false" }]) assert.equal(unitTestTimeout(env), 5_000);
  // Every project, since none inherits it from the workspace, and none of the workspace's projects sets another.
  for (const name of ["node", "jsdom", "babylon"]) assert.equal((await project(name)).testTimeout, unitTestTimeout(process.env), name);
  const { projects } = (await import("../vitest.workspace.ts")).default.test;
  assert.deepEqual(projects.map((entry) => [entry.extends, entry.test.testTimeout]), ["node", "jsdom", "babylon"].map((name) => [`./vitest.projects.${name}.ts`, undefined]));
});
