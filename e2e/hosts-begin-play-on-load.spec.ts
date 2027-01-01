import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, type SaveGameDefinition, type SerializedGraph } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";

const SAVE: SaveGameDefinition = { id: "40000000-0000-4000-8000-000000000001", schemaVersion: 1, fields: [{ id: "coins-id", name: "coins", type: "int", defaultValue: 0 }] };
const guid = (index: number) => `30000000-0000-4000-8000-00000000000${index}`;

/** Adds to the one line that the test reads. */
const note = (text: string) => `(globalThis.__told ??= []).push(${text}); say("told", globalThis.__told.join(", "));`;
const variable = (id: string, name: string, defaultValue: number) => ({ id, kind: "variable" as const, name, typeId: "int", defaultValue });
const classes = { id: "made", kind: "variable" as const, name: "Made", typeId: "class", typeClassId: "Actor" };
/** An actor that a save holds with its Team and Health. It tells its team in Begin Play, fills its health up and moves away. */
const fighter = (name: string, extra: Partial<SerializedGraph> = {}): SerializedGraph => ({
  ...onEvent("flow.event.beginPlay", `${note(`"${name} of team " + ctx.self.getVariable("$Team") + (ctx.isLoading() ? " loads" : " begins")`)} ctx.self.setVariable("$Health", 10); ctx.self.setVariable("$Look", ctx.self.getVariable("$Team")); ctx.self.transform.position = { x: 9, y: 9, z: 9 };`),
  members: [variable("team-id", "Team", 0), variable("health-id", "Health", 10), variable("look-id", "Look", 0)],
  components: [{ id: "save", classId: "SaveGameComponent", properties: { saveTransform: true, actorVariables: ["team-id", "health-id"] } }], ...extra,
});
const TELL = ["Guard", "Statue"].map((name) => note(`"${name} " + ctx.getAllActorsOfClass("${name}").map((actor) => [actor.getVariable("$Team"), actor.getVariable("$Health"), actor.getVariable("$Look"), actor.transform.position.x].join("/")).join(" ")`)).join("\n");
const DIRECT = `
await ctx.delayOneTick();
if (!(await ctx.loadGame()).ok) {
  for (const name of ["Guard", "Statue"]) {
    const made = await ctx.spawnActorAsync(name);
    made.setVariable("$Team", 3); made.setVariable("$Health", 4); made.transform.position = { x: 5, y: 0, z: 0 };
  }
  await ctx.saveGame();
  for (const name of ["Guard", "Statue"]) ctx.destroyActor(ctx.getAllActorsOfClass(name)[0]);
  await ctx.delayOneTick();
  await ctx.loadGame();
}
await ctx.delayOneTick();
${TELL}
say("done", "yes");`;

test("an actor that Load Game makes begins play with its saved values and has them after it, and not with Begin Play on Load off, in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  const found = await inEveryHost(page, {
    classes: {
      Director: { guid: guid(1), dependencies: [guid(3), guid(4)], graph: { ...onEvent("flow.event.beginPlay", DIRECT), members: [{ ...classes, defaultValue: "Guard" }, { ...classes, id: "other", name: "Other", defaultValue: "Statue" }] } },
      Game: { guid: guid(2), parentClass: "GameInstance", graph: onEvent("flow.event.gameLoaded", note('"Game loaded"')) },
      Guard: { guid: guid(3), graph: fighter("Guard") },
      Statue: { guid: guid(4), graph: fighter("Statue", { actorDefaults: { beginPlayOnLoad: false } }) },
    },
    trusts: ["Director", "Game", "Guard", "Statue"],
    actors: [createActor("director", "Director", { classId: "Director" })],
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
  const loaded = "Guard of team 3 loads, Game loaded, Guard 3/4/3/5, Statue 3/4/0/5";
  const first = `told: Guard of team 0 begins, Statue of team 0 begins, ${loaded}`;
  expect(found.Play).toEqual([first]);
  expect(found["Preview Build"]).toEqual(found.Play);
  expect(found.package).toEqual([first, `told: ${loaded}`]);
  expectAlike({ ...found, Play: found.package, "Preview Build": found.package });
});
