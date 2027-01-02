import { expect, it } from "vitest";
import type { Rolldown } from "vite";
import { dynamicNavMeshFile, dynamicNavMeshFileProblems } from "./vite-dynamic-navmesh-file";

const DRIVER = "/repo/packages/runtime/src/driver.ts", GROUND = "/repo/packages/runtime/src/navigation-ground.ts";
const problems = (files: Record<string, { modules: string[]; imports?: string[] }>) => dynamicNavMeshFileProblems(Object.fromEntries(Object.entries(files).map(([fileName, { modules, imports = [] }]) =>
  [fileName, { type: "chunk", fileName, imports, modules: Object.fromEntries(modules.map((id) => [id, {}])) }])) as unknown as Rolldown.OutputBundle);

it("takes the builder in a file of its own, which only import() leads to, and a worker without the game's runtime", () => {
  expect(problems({ "assets/worker-start-a.js": { modules: [DRIVER] }, "assets/navigation-ground-b.js": { modules: [GROUND], imports: ["assets/worker-start-a.js"] } })).toEqual([]);
  expect(problems({ "assets/decode-a.js": { modules: ["/repo/packages/assets/src/decode.ts"] } })).toEqual([]);
});

it("fails a whole build in which no worker held the runtime that it goes by", () => {
  const bundle = (id: string) => ({ "assets/worker-start-a.js": { type: "chunk", fileName: "assets/worker-start-a.js", imports: [], modules: { [id]: {} } }, "assets/navigation-ground-b.js": { type: "chunk", fileName: "assets/navigation-ground-b.js", imports: [], modules: { [GROUND]: {} } } });
  const build = (id: string) => {
    const state = { runtime: false }, errors: string[] = [];
    for (const whole of [false, true]) (dynamicNavMeshFile(state, { whole }).generateBundle as unknown as (this: unknown, options: unknown, bundle: unknown) => void).call({ error: (message: string) => { errors.push(message); } }, {}, whole ? {} : bundle(id));
    return errors;
  };
  expect(build(DRIVER)).toEqual([]);
  expect(build("/repo/packages/runtime/src/moved/driver.ts")).toEqual([expect.stringContaining("No worker of this build holds packages/runtime/src/driver.ts")]);
});

it("refuses a build whose games would all ship the builder, or would miss a file they start with", () => {
  expect(problems({ "assets/worker-start-a.js": { modules: [DRIVER, GROUND] } })).toHaveLength(2);
  expect(problems({ "assets/worker-start-a.js": { modules: [DRIVER] }, "assets/ground-b.js": { modules: [GROUND] } })).toHaveLength(2);
  expect(problems({ "assets/worker-start-a.js": { modules: [DRIVER], imports: ["assets/navigation-ground-b.js"] }, "assets/navigation-ground-b.js": { modules: [GROUND] } }))
    .toEqual(["assets/worker-start-a.js needs assets/navigation-ground-b.js at start, which a game without a Dynamic NavMesh does not ship."]);
});
