import { afterEach, expect, it, vi } from "vitest";
import { createDefaultScene } from "@haptic/core";
import { buildBoxGlbFixture, cookComplexCollisionMesh, normalizeModelPayload } from "@haptic/assets";
import type { ControlMessage } from "@haptic/bridge";
import { createInProcessRuntime, type RuntimeDriver } from "./driver";
import { bootRuntimeInProcess } from "./in-process-boot";

let runtime: RuntimeDriver | undefined;
afterEach(() => runtime?.stop());

const box = cookComplexCollisionMesh(buildBoxGlbFixture(1))!;
/** A Class whose prefab Mesh collides with its Model's own triangles, so the one `spawn` asks for needs both the script and the Model. */
const content: ControlMessage[] = [
  { type: "loadScripts", spawn: [{ classId: "Rock" }], scripts: [{ assetGuid: "rock-class", classId: "Rock", parentClassId: "Actor", anchors: [], entryPoints: [], source: "",
    components: [{ id: "mesh", classId: "MeshComponent", properties: { assetGuid: "rock-model", collisionMode: "complex" } }] }] },
  { type: "loadModels", models: [{ guid: "rock-model", document: normalizeModelPayload({}) }],
    complexMeshes: [{ guid: "rock-model", positions: box.positions, indices: box.indices }] },
];

function startWith(controls: readonly ControlMessage[]) {
  runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), playSceneGuid: "scene" });
  return { runtime, ...bootRuntimeInProcess(runtime, controls, () => false) };
}

it("starts a runtime in the page from the controls its worker would have taken, scripts and content before it plays", async () => {
  const { runtime } = startWith([...content, { type: "play" }]);
  await vi.waitFor(() => {
    runtime.tick();
    const rock = runtime.getWorld().getActors().find((actor) => actor.classId === "Rock");
    expect(runtime.getPhysicsSync()!.getBackend().sphereOverlap({ x: 0, y: 0, z: 0 }, 0.2).actorIds).toContain(rock?.guid);
  });
});

it("starts paused when the controls end with a pause", async () => {
  const { runtime } = startWith([...content, { type: "play" }, { type: "setPaused", paused: true }]);
  let requestId = 0;
  await vi.waitFor(async () => {
    const boundary = await runtime.requestSessionBoundary({ sessionGeneration: 0, requestId: ++requestId, action: { kind: "resetInput" } });
    expect(boundary).toMatchObject({ success: true, paused: true, pauseReasons: ["user"] });
  });
});

it.each([[false, 1], [true, 0]])("reports a boot that failed unless its session has stopped (%s)", async (stopped, reports) => {
  const failure = new Error("physics unavailable");
  runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), playSceneGuid: "scene" });
  vi.spyOn(runtime, "loadPhysics").mockRejectedValue(failure);
  const report = vi.spyOn(runtime, "reportError");
  bootRuntimeInProcess(runtime, [{ type: "play" }], () => stopped);
  await vi.waitFor(() => expect(runtime!.loadPhysics).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(report.mock.calls.filter(([error]) => error === failure)).toHaveLength(reports);
});
