/** How a graph goes on after a Set Material Instance that a later one replaces: with the Material the mesh has then. */
import { expect, it } from "vitest";
import { createActor } from "@haptic/core";
import { beginPlay, callEvent, customEvent, link, node, type ClassDoc } from "../testing/class-model-kit";
import { COMPILE_MODES, flowGraph, ticks } from "../testing/flow-graph-kit";

it("lets a parameter node behind the replaced one work on the newer Material, without an error", async () => {
  const set = (id: string, guid: string) => node(id, "material.setMaterialInstance", { "default:instance": guid });
  const mesh = node("mesh", "component.getNamed", { componentClassId: "MeshComponent", implicitSelf: true });
  const [red, blue] = [set("red", "red"), set("blue", "blue")], glow = (id: string) => node(id, "material.setFloatParameter", { "default:name": "Glow", "default:value": 1 });
  const [redGlow, blueGlow] = [glow("red-glow"), glow("blue-glow")];
  const doc: ClassDoc = { name: "Main", parent: "Actor", graph: { members: [], ...flowGraph(["begin call-one call-two", "one red red-glow RED", "two blue blue-glow BLUE"],
    [beginPlay(), customEvent("one", "One"), customEvent("two", "Two"), callEvent("call-one", "one", "One", "Main"), callEvent("call-two", "two", "Two", "Main"), mesh, red, blue, redGlow, blueGlow],
    [link(mesh, "out", red, "target"), link(mesh, "out", blue, "target"), link(red, "Material", redGlow, "material"), link(blue, "Material", blueGlow, "material")]) } };
  const actors = [createActor("main", "Main", { classId: "Main", components: [{ id: "mesh", classId: "MeshComponent", properties: {} }] })];
  for (const [mode, compile] of COMPILE_MODES) {
    const asked: Array<{ preloadId: string; assetGuids: readonly string[] }> = [];
    const run = await ticks([doc], 6, compile, async (tick, runtime) => {
      // Both load for a while; then the replaced one is answered first.
      for (const { preloadId, assetGuids } of tick < 3 ? [] : asked.splice(0)) {
        runtime.setAssetLoadStates(assetGuids.map((guid) => ({ guid, state: "ready" })));
        runtime.notifyAssetPreloadResult({ preloadId, success: true });
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }, { actors, options: { classAssetGuids: {}, onCommand: (command) => { if (command.type === "assetPreload") asked.push(command); } } });
    expect([mode, run.problems, run.lines.join(" ").replace(/\d /g, "")]).toEqual([mode, [], "BLUE RED"]);
  }
});
