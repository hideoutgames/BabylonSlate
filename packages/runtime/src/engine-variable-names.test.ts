import { expect, it } from "vitest";
import { createActor, ENGINE_VARIABLE_NAMES } from "@haptic/core";
import { ENGINE_CLASS_SCRIPT_APIS } from "@haptic/object-model";
import { ACTOR_LAYOUT_VARIABLES } from "./scene-layer-layout-inputs";
import { startGraphScenario } from "./testing/graph-scenario";

// The editor refuses a Class variable of these names (`member.name_used_by_engine`): one the list lacks would be
// overwritten by the engine, and overwrite it.
it("keeps nothing in an object's variables under a name a Class may give its own", async () => {
  const placed = createActor("parent", "Parent", { properties: { actorTags: { Tags: [] } } });
  const scenario = await startGraphScenario({ scripts: [], actors: [placed, { ...createActor("child", "Child"), parentId: "parent" }] });
  const world = scenario.runtime.getWorld();
  const actorKeys = new Set(world.getActors().flatMap((actor) => [...actor.variables.keys()]));
  expect(actorKeys).toContain("visible");
  expect([...actorKeys].filter((key) => !ENGINE_VARIABLE_NAMES.Actor!.includes(key))).toEqual([]);
  const layerNames = [...ENGINE_VARIABLE_NAMES.Actor!, ...ENGINE_VARIABLE_NAMES.SceneLayerActor!];
  expect([...ACTOR_LAYOUT_VARIABLES].filter((key) => !layerNames.includes(key))).toEqual([]);
  // A Scene lists its own as variables scripts read.
  const sceneApi = ENGINE_CLASS_SCRIPT_APIS.find((api) => api.classId === "Scene")!.variables!.map((variable) => variable.propertyKey);
  expect([...world.currentScene!.variables.keys()].filter((key) => !sceneApi.includes(key))).toEqual([]);
  scenario.stop();
});
