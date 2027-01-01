import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createDefaultScene, createMeshComponent, createSceneStreamingActor } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";

const ROOM = "20000000-0000-4000-8000-000000000002";
const guid = (index: number) => `30000000-0000-4000-8000-00000000000${index}`;
const TELL = `const told = (globalThis.__told ??= []); const tell = (text) => { told.push(text); say("told", told.join(", ")); };`;

/** A gate that begins closed and puts a Rat in its Scene. */
const gate = () => {
  const begin = onEvent("flow.event.beginPlay", `${TELL} tell("gate begins " + (ctx.self.getVariable("$Open") ? "open" : "closed") + (ctx.isLoading() ? " again" : "")); ctx.self.setVariable("$Open", false); await ctx.spawnActorAsync("Rat");`);
  const back = onEvent("flow.event.stateRestored", `${TELL} tell("gate is " + (ctx.self.getVariable("$Open") ? "open" : "closed"));`);
  return {
    nodes: [...begin.nodes, ...back.nodes.map((node) => ({ ...node, id: `back-${node.id}` }))],
    edges: [...begin.edges, ...back.edges.map((edge) => ({ ...edge, id: `back-${edge.id}`, source: `back-${edge.source}`, target: `back-${edge.target}` }))],
    members: [{ id: "open-id", kind: "variable" as const, name: "Open", typeId: "bool", defaultValue: false }, { id: "rat-class", kind: "variable" as const, name: "Rat Class", typeId: "class", typeClassId: "Actor", defaultValue: "Rat" }],
  };
};
const DIRECT = `${TELL}
const door = ctx.getAllActorsOfClass("SceneStreamingActor")[0], one = (id) => ctx.getAllActorsOfClass(id)[0];
const room = (when) => { const gate = one("Gate"); tell(when + ": " + [gate.getVariable("$Open") ? "open" : "closed", Math.round(gate.transform.position.y), gate.components[0].getVariable("visible") === false ? "hidden" : "shown",
  ctx.getAllActorsOfClass("Crate").length + " crates", ctx.getAllActorsOfClass("Rat").length + " rats at " + ctx.getAllActorsOfClass("Rat").map((rat) => Math.round(rat.transform.position.x)).join("/")].join(" ")); };
await ctx.loadSceneBlocking(door);
await ctx.delayOneTick();
room("first");
one("Gate").setVariable("$Open", true);
one("Gate").transform.position = { x: 0, y: 300, z: 0 };
ctx.setComponentVisible(one("Gate").components[0], false, false);
one("Rat").transform.position = { x: 70, y: 0, z: 0 };
ctx.destroyActor(one("Crate"));
await ctx.delayOneTick();
await ctx.unloadSceneBlocking(door);
await ctx.delayOneTick();
tell(ctx.getAllActorsOfClass("Gate").length + " gates");
ctx.loadSceneAsync(door);
while (!ctx.isSceneLoaded(door)) await ctx.delayOneTick();
await ctx.delayOneTick();
room("back");
await ctx.unloadSceneBlocking(door);
ctx.clearPersistentState(door);
await ctx.loadSceneBlocking(door);
await ctx.delayOneTick();
room("cleared");
say("done", "yes");`;

test("a streamed Scene with Persistent State comes back as it was, until Clear Persistent State, in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const door = createSceneStreamingActor("room-door", ROOM, "Room");
  Object.assign(door.components[0]!.properties, { persistentState: true });
  const found = await inEveryHost(page, {
    trusts: ["Director"],
    classes: {
      Director: { guid: guid(1), graph: onEvent("flow.event.beginPlay", DIRECT) },
      Gate: { guid: guid(2), dependencies: [guid(3)], graph: gate() },
      Rat: { guid: guid(3), graph: { nodes: [], edges: [], components: [createMeshComponent("rat-mesh", "box")] } },
      Crate: { guid: guid(4), graph: { nodes: [], edges: [] } },
    },
    actors: [createActor("director", "Director", { classId: "Director" }), door],
    files: async (versions) => ({ "assets/Room.scene.hasset": await encodeAssetDocument({ guid: ROOM, type: "Scene", name: "Room", version: versions.currentVersion("Scene"),
      payload: { ...createDefaultScene(), actors: [createActor("gate", "Gate", { classId: "Gate", components: [createMeshComponent("gate-mesh", "box")] }), createActor("crate", "Crate", { classId: "Crate" })] } as unknown as Record<string, unknown> }, { dependencies: [guid(2), guid(4)] }) }),
  }, async ({ said }) => {
    await expect(said("done")).toBeVisible({ timeout: 60_000 });
    return said("told").innerText();
  });
  expect(found.Play).toBe("told: " + ["gate begins closed", "first: closed 0 shown 1 crates 1 rats at 0", "0 gates", "gate begins open again", "gate is open", "back: open 300 hidden 0 crates 1 rats at 70",
    "gate begins closed", "cleared: closed 0 shown 1 crates 1 rats at 0"].join(", "));
  expectAlike(found);
});
