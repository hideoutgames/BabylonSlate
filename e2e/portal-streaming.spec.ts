import { expect, test, type Locator, type Page } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { createSceneStreamingActor, PROJECT_FILE, type SerializedActor, type SerializedGraph } from "../packages/core/src/index";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded, waitForPreviewBuildBoot } from "./play";
import { addScene, collectErrors, cube, expectThrough, linkPortal, placed, portal, projectWith } from "./portal-project";
import { expectPlayRefusedUntilTrusted, trustProject } from "./project-trust";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const ROOM = "00000000-0000-4000-8000-000000000058", CELLAR = "00000000-0000-4000-8000-000000000057";
const HOSTS = ["Play", "a Preview Build"] as const;
type Host = (typeof HOSTS)[number];

/** Starts the open project; where it draws. */
async function start(page: Page, host: Host): Promise<Locator> {
  if (host === "Play") {
    await clickPlayAndWaitForOverlay(page);
    await waitForPlayLoaded(page);
    return page.getByTestId("play-canvas");
  }
  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  await page.getByTestId("play-preview").click();
  await waitForPreviewBuildBoot(page);
  return page.frameLocator('[data-testid="preview-build-iframe"]').getByTestId("player-canvas");
}

/** A Scene that only the view asks for: its bounds are far from the camera. */
function stream(id: string, guid: string, name: string, x: number): SerializedActor {
  const actor = createSceneStreamingActor(id, guid, name, placed([x, 0, 0]));
  Object.assign(actor.components[0]!.properties, { autoLoad: true, boundsSize: [1000, 1000, 2000], loadDistance: 100, unloadDistance: 100, unloadDelay: 0.2 });
  return actor;
}

for (const host of HOSTS) test(`Portals in view bring the Scenes behind them by Auto Load, a room behind a room too, in ${host}`, async ({ page }) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  const files = await projectWith((camera) => {
    camera.transform = placed([0, 200, -500]);
    return [
      camera, portal("door", "Door", [0, 200, 0], [0, 0, 0], "exit"), portal("exit", "Exit", [9000, 200, 0], [0, 0, 0], null), stream("room", ROOM, "Room", 9000),
      // Seen through the first one only, and gray until its own Scene is there.
      portal("hatch", "Hatch", [9000, 200, -200], [0, 180, 0], "cellar-exit"), portal("cellar-exit", "Cellar Exit", [18_000, 200, 0], [0, 0, 0], null), stream("cellar", CELLAR, "Cellar", 18_000),
    ];
  });
  await addScene(files, ROOM, "Room", [cube("red", "Red Wall", [0, 200, -700], [1200, 1200, 20], "Red")]);
  await addScene(files, CELLAR, "Cellar", [cube("green", "Green Wall", [0, 200, -700], [1200, 1200, 20], "Green")]);
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await expectThrough(await start(page, host), "Green", "cellar");
  expect(errors).toEqual([]);
});

/**
 * Links the door into the room's copy once, and looks away from it and at it: each time the room goes and comes back.
 * The screen has one line of what happened.
 */
const PILOT = `
const game = ctx.getGameInstance(), eye = ctx.getActorOfClass("Eye"), door = ctx.getActorOfClass("Door"), room = ctx.getActorOfClass("SceneStreamingActor");
const say = (text) => {
  ctx.setVariableOn(game, "Transcript", ctx.getVariableFrom(game, "Transcript") + text + "; ");
  ctx.print(ctx.getVariableFrom(game, "Transcript"), "transcript", 300, { x: 1, y: 1, z: 1, w: 1 });
};
const look = (away) => ctx.setActorRotation(eye, { pitch: 0, yaw: away ? 180 : 0, roll: 0 });
const until = async (loaded) => { while (ctx.isSceneLoaded(room) !== loaded) await ctx.delay(0.05); };
const opening = (actor) => actor.components.find((component) => component.classId === "PortalComponent");
ctx.loadSceneAsync(room);
await until(true);
ctx.callComponentFunction(opening(door), "linkPortal", { linkTo: opening(ctx.getActorOfClass("Inner")) });
say("linked");
await ctx.delay(1);
look(true);
ctx.unloadSceneAsync(room);
await until(false);
for (const visit of ["first", "second"]) {
  await ctx.delay(0.5);
  say(visit + " away " + !ctx.isSceneLoaded(room));
  look(false);
  await until(true);
  await ctx.delay(1);
  say(visit + " back");
  look(true);
  await until(false);
}
// Nothing brings it now: the door shows what it showed last.
ctx.setVariableOn(room.components[0], "autoLoad", false);
look(false);
await ctx.delay(1);
say("closed " + !ctx.isSceneLoaded(room) + " done");
`;

for (const host of HOSTS) test(`a door that a script linked into a streamed Scene brings it back each time it is looked at, and shows its last image meanwhile, in ${host}`, async ({ page }) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page), versions = createDefaultMigrationRegistry();
  const as = (classId: string, actor: SerializedActor): SerializedActor => ({ ...actor, classId });
  const files = await projectWith((camera) => {
    camera.transform = placed([0, 200, -500]);
    return [as("Eye", camera), as("Door", portal("door", "Door", [0, 200, 0], [0, 0, 0], null)), stream("room", ROOM, "Room", 9000), cube("blue", "Blue Wall", [0, 200, -1500], [3000, 3000, 20], "Blue")];
  });
  await addScene(files, ROOM, "Room", [as("Inner", portal("inner", "Inner", [0, 200, 0], [0, 0, 0], null)), cube("red", "Red Wall", [0, 200, -700], [1200, 1200, 20], "Red")]);
  const flow: SerializedGraph = {
    nodes: [
      { id: "start", type: "flow.event.firstSceneLoaded", position: { x: 0, y: 0 }, data: {} },
      { id: "run", type: "debug.executeScript", position: { x: 300, y: 0 }, data: { async: true, body: PILOT } },
    ],
    edges: [{ id: "edge", source: "start", sourceHandle: "execOut", target: "run", targetHandle: "execIn" }],
    members: [{ id: "transcript", kind: "variable", name: "Transcript", typeId: "string", defaultValue: "" }],
  };
  const classes: [string, string, SerializedGraph][] = [["Flow", "GameInstance", flow], ...["Eye", "Door", "Inner"].map((name): [string, string, SerializedGraph] => [name, "Actor", { nodes: [], edges: [] }])];
  for (const [index, [name, parentClass, payload]] of classes.entries()) files.set(`assets/${name}.class.hasset`, await encodeAssetDocument({
    guid: `30000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, type: "Class", name, version: versions.currentVersion("Class"), payload: payload as unknown as Record<string, unknown>,
  }, { parentClass }));
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!));
  project.settings.gameInstanceClass = "Flow";
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await expectPlayRefusedUntilTrusted(page, ["Flow"]);
  await trustProject(page);
  const canvas = await start(page, host);
  const overlay = (host === "Play" ? page : page.frameLocator('[data-testid="preview-build-iframe"]')).getByTestId("print-overlay");
  await expect(overlay).toContainText("done", { timeout: 90_000 });
  expect((await overlay.innerText()).trim()).toBe("linked; first away true; first back; second away true; second back; closed true done;");
  await expectThrough(canvas, "Red", "last-image");
  expect(errors).toEqual([]);
});

test("a Portal is linked in the Inspector with one of a streamed Scene, and the link and Link Back are one step each to undo and redo", async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  const files = await projectWith((camera) => [camera, portal("door", "Door", [0, 200, 0], [0, 0, 0], null), { ...stream("room", ROOM, "Room", 9000), name: "Room Stream" }]);
  await addScene(files, ROOM, "Room", [portal("inner", "Inner Door", [0, 200, 0], [0, 0, 0], null)]);
  await openMinimalTestProject(page, files);
  await openMainScene(page);
  await linkPortal(page, "door", /^Room Stream: Inner Door/);
  const details = page.getByTestId("scene-details-panel"), back = details.getByRole("checkbox", { name: "Link Back" });
  const undo = page.getByTestId("undo-document"), redo = page.getByTestId("redo-document");
  /** What the Inspector shows: whether the door is linked, and Link Back where it has one. */
  const shows = (linked: boolean, leadsBack?: boolean) => expect.poll(async () => [
    await details.getByText("Room Stream: Inner Door").count(), await back.count() ? await back.isChecked() : undefined,
  ]).toEqual([linked ? 1 : 0, leadsBack]);
  await shows(true, true);
  await back.click();
  await shows(true, false);
  await undo.click();
  await shows(true, true);
  await undo.click();
  await shows(false);
  await redo.click();
  await shows(true, true);
  await redo.click();
  await shows(true, false);
  // The other Portal is in another Scene, which the link leaves as it is.
  await expect(page.getByTestId("editor-status-bar")).toContainText("1 Unsaved Document");
  expect(errors).toEqual([]);
});
