import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createDefaultScene } from "../packages/core/src/index";
import { expectAlike, inEveryHost, onEvent, projectFiles } from "./four-hosts";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, openPlayTool } from "./play";
import { expectPlayRefusedUntilTrusted, trustProject } from "./project-trust";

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

test("a Scene that nothing refers to has its Classes when the console enters it in Play", async ({ page }) => {
  const CAVE = "20000000-0000-4000-8000-000000000001", empty = { nodes: [], edges: [] };
  await openMinimalTestProject(page, await projectFiles({
    classes: {
      Starter: { guid: guid(1), graph: onEvent("flow.event.beginPlay", 'say("main", "begins");') },
      // The Bat is Soft, so it is no part of what the Scene loads with.
      Roost: { guid: guid(2), dependencies: [guid(3)], graph: { ...onEvent("flow.event.beginPlay", 'say("bat", (await ctx.spawnActorAsync("Bat")) ? "spawned" : "nothing");'), members: [
        { id: "bat-class", kind: "variable", name: "Bat Class", typeId: "class", typeClassId: "Actor", defaultValue: "Bat", loading: "soft" }] } },
      Bat: { guid: guid(3), graph: empty },
    },
    actors: [createActor("starter", "Starter", { classId: "Starter" })],
    files: async (versions) => ({ "assets/Cave.scene.hasset": await encodeAssetDocument({ guid: CAVE, type: "Scene", name: "Cave", version: versions.currentVersion("Scene"),
      payload: { ...createDefaultScene(), actors: [createActor("roost", "Roost", { classId: "Roost" })] } as unknown as Record<string, unknown> }, { dependencies: [guid(2)] }) }),
  }, false));
  await openMainScene(page);
  await expectPlayRefusedUntilTrusted(page, ["Starter"]);
  await trustProject(page);
  await clickPlayAndWaitForOverlay(page);
  await expect(page.getByTestId("print-overlay").getByText("main: begins")).toBeVisible();
  await openPlayTool(page, "console");
  await page.getByTestId("debug-console-input").fill("changescene Cave");
  await page.getByTestId("debug-console-submit").click();
  await expect(page.getByTestId("print-overlay").getByText(/^bat: /)).toHaveText("bat: spawned", { timeout: 30_000 });
});
