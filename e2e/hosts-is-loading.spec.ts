import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, type SaveGameDefinition, type SerializedGraph } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";

const SAVE: SaveGameDefinition = { id: "40000000-0000-4000-8000-000000000001", schemaVersion: 1, fields: [{ id: "coins-id", name: "coins", type: "int", defaultValue: 0 }] };
const saver = { id: "save", classId: "SaveGameComponent", properties: { saveTransform: true } };

/** Adds to the one line that the test reads. */
const note = (text: string) => `(globalThis.__told ??= []).push(${text}); say("told", globalThis.__told.join(", "));`;
/** The graph of `event`, then Is Loading, with a script on each output. */
function asks(event: string, whenFalse: string, whenTrue: string): SerializedGraph {
  const base = onEvent(event, whenFalse), run = base.nodes.find((node) => node.id === "run")!, other = onEvent(event, whenTrue).nodes.find((node) => node.id === "run")!;
  const edge = (source: string, sourceHandle: string, target: string) => ({ id: `${source}-${sourceHandle}`, source, sourceHandle, target, targetHandle: "execIn" });
  return { nodes: [base.nodes.find((node) => node.id === "event")!, { id: "ask", type: "saveGame.isLoading", position: { x: 200, y: 0 }, data: {} }, { ...run, id: "no", position: { x: 500, y: 0 } }, { ...other, id: "yes", position: { x: 500, y: 200 } }],
    edges: [edge("event", "execOut", "ask"), edge("ask", "false", "no"), edge("ask", "true", "yes")] };
}
const DIRECT = `
await ctx.delayOneTick();
const loaded = await ctx.loadGame();
if (!loaded.ok) { await ctx.saveGame(); ${note('"saved"')} await ctx.loadGame(); }
await ctx.delayOneTick();
${note('"helpers " + ctx.getAllActorsOfClass("Helper").length')}
say("done", "yes");`;

test("Is Loading runs True in On Game Loaded alone, and a helper that a Begin Play spawns behind False is there once after each load, in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const found = await inEveryHost(page, {
    classes: {
      Director: { guid: "30000000-0000-4000-8000-000000000001", graph: onEvent("flow.event.beginPlay", DIRECT) },
      Game: { guid: "30000000-0000-4000-8000-000000000002", parentClass: "GameInstance", graph: asks("flow.event.gameLoaded", note('"loaded: no"'), note('"loaded: yes"')) },
      Helper: { guid: "30000000-0000-4000-8000-000000000003", graph: { nodes: [], edges: [], components: [saver] } },
      Spawner: { guid: "30000000-0000-4000-8000-000000000004", dependencies: ["30000000-0000-4000-8000-000000000003"], graph: { ...asks("flow.event.beginPlay", `${note('"begins: no"')} await ctx.spawnActorAsync("Helper");`, note('"begins: yes"')), members: [
        { id: "helper-class", kind: "variable", name: "Helper Class", typeId: "class", typeClassId: "Actor", defaultValue: "Helper" }] } },
    },
    trusts: ["Director", "Game", "Spawner"],
    actors: [createActor("spawner", "Spawner", { classId: "Spawner", components: [{ ...saver, id: "spawner-save" }] }), createActor("director", "Director", { classId: "Director" })],
    settings: (settings) => {
      settings.gameInstanceClass = "Game";
      settings.saveGame = { definitionGuid: SAVE.id, defaultSlot: "one", defaultProfile: "default", wipeOnPlay: true };
    },
    files: async () => ({ "assets/Progress.savegame.hasset": await encodeAssetDocument({ guid: SAVE.id, name: "Progress", type: "SaveGame", version: 1, payload: { ...SAVE } }) }),
  }, async ({ name, said, restart }) => {
    await expect(said("done")).toBeVisible({ timeout: 60_000 });
    const first = await said("told").innerText();
    // Play and a Preview Build forget their saves at each start here, so only a package has one for a new session.
    if (!name.startsWith("package")) return [first];
    await restart();
    await expect(said("done")).toBeVisible({ timeout: 60_000 });
    return [first, await said("told").innerText()];
  });
  const first = "told: begins: no, saved, loaded: yes, helpers 1";
  expect(found.Play).toEqual([first]);
  expect(found["Preview Build"]).toEqual(found.Play);
  expect(found.package).toEqual([first, "told: begins: no, loaded: yes, helpers 1"]);
  expectAlike({ ...found, Play: found.package, "Preview Build": found.package });
});
