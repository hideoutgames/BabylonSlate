import { expect, test } from "@playwright/test";
import { createActor } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent } from "./four-hosts";

const guid = (index: number) => `30000000-0000-4000-8000-00000000000${index}`;
const DIRECT = `
const told = async (name) => { try { return (await ctx.spawnActorAsync(name)) ? "spawned" : "nothing"; } catch (error) { return error.message; } };
say("Held", await told("Held"));
say("Crate", await told("Crate"));
say("done", "yes");`;

test("a Class that a script names only by text is missing in Play too, as in a Preview Build and both packages, and one that the script's Class refers to is not", async ({ page }) => {
  test.setTimeout(300_000);
  const empty = { nodes: [], edges: [] };
  const found = await inEveryHost(page, {
    classes: {
      Director: { guid: guid(1), dependencies: [guid(2)], graph: { ...onEvent("flow.event.beginPlay", DIRECT), members: [
        { id: "held-class", kind: "variable", name: "Held Class", typeId: "class", typeClassId: "Actor", defaultValue: "Held" }] } },
      Held: { guid: guid(2), graph: empty },
      Crate: { guid: guid(3), graph: empty },
    },
    trusts: ["Director"],
    actors: [createActor("director", "Director", { classId: "Director" })],
  }, async ({ said }) => {
    await expect(said("done")).toBeVisible({ timeout: 60_000 });
    return [await said("Held").innerText(), await said("Crate").innerText()];
  });
  expect(found.Play).toEqual(["Held: spawned", "Crate: Class Crate is missing from the asset catalog"]);
  expectAlike(found);
});
