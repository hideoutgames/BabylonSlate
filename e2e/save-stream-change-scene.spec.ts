import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import {
  createActor, createDefaultScene, createMeshComponent, createSceneStreamingActor, identitySerializedTransform, MAIN_SCENE_FILE, PROJECT_FILE,
  type GraphClassMember, type SaveGameDefinition, type SerializedActor, type SerializedGraph,
} from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultAudioChannelPayload, createDefaultAudioPayload } from "../packages/assets/src/audio-payload";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPreviewBuildBoot } from "./play";
import { expectPlayRefusedUntilTrusted, trustProject } from "./project-trust";

const HUB = "00000000-0000-4000-8000-000000000001";
const CAVE = "20000000-0000-4000-8000-000000000001";
const ROOM = "20000000-0000-4000-8000-000000000002";
const MUSIC = "20000000-0000-4000-8000-000000000003", MIXER = "60000000-0000-4000-8000-000000000001", SONGS = "60000000-0000-4000-8000-000000000002";
const variable = (id: string, name: string, typeId: string, defaultValue: unknown): GraphClassMember => ({ id, kind: "variable", name, typeId, defaultValue });

/** Runs `body` on `event`. */
const script = (event: string, body: string, y = 0): Pick<SerializedGraph, "nodes" | "edges"> => ({
  nodes: [
    { id: event, type: event, position: { x: 0, y }, data: {} },
    { id: `${event}-run`, type: "debug.executeScript", position: { x: 300, y }, data: { async: true, body } },
  ],
  edges: [{ id: `${event}-edge`, source: event, sourceHandle: "execOut", target: `${event}-run`, targetHandle: "execIn" }],
});

/** Adds to the game's transcript, which the screen shows as one line. */
const SAY = `const game = ctx.getGameInstance();
const say = (text) => {
  ctx.setVariableOn(game, "Transcript", ctx.getVariableFrom(game, "Transcript") + text + "; ");
  ctx.print(ctx.getVariableFrom(game, "Transcript"), "transcript", 300, { x: 1, y: 1, z: 1, w: 1 });
};
const count = (classId) => ctx.getAllActorsOfClass(classId).length;
const place = (actor) => ((at) => [at.x, at.y])(ctx.getActorWorldLocation(actor)).map(Math.round).join(" ");
const outcome = (result) => result.ok ? "ok" : result.error.code;
`;

/**
 * The first start has no save: it streams a room in and out, goes to the Cave, saves there, spoils what it saved and
 * loads. The next start finds the save in the Hub, goes to the Cave it was made in, loads again and deletes it.
 */
const FLOW: SerializedGraph = {
  ...((parts) => ({ nodes: parts.flatMap((part) => part.nodes), edges: parts.flatMap((part) => part.edges) }))([
    script("flow.event.firstSceneLoaded", `${SAY}
ctx.setGlobalVolume(0.5);
ctx.setChannelVolume(ctx.getVariableFrom(game, "Songs"), 0.4);
ctx.setVariableOn(game, "Playing", ctx.playSound2D(ctx.getVariableFrom(game, "Music"), 1).Id);
const loaded = await ctx.loadGame();
if (loaded.ok) {
  say("found a save with " + ctx.getSaveData().coins + " coins, actors restored " + loaded.value.actorsRestored);
  ctx.setVariableOn(game, "Resuming", true);
  ctx.changeScene(loaded.value.savedScene);
  return;
}
say("no save: " + loaded.error.code);
await ctx.newGame();
const door = ctx.getActorOfClass("SceneStreamingActor");
say("rooms " + count("Chair"));
await ctx.loadSceneBlocking(door);
say("streamed in " + count("Chair") + " at " + place(ctx.getActorOfClass("Chair")));
await ctx.unloadSceneBlocking(door);
say("streamed out " + count("Chair"));
ctx.changeScene(ctx.getVariableFrom(game, "Cave"));
`),
    script("flow.event.sceneFinishLoading", `${SAY}
const hero = ctx.getActorOfClass("Hero");
if (!hero) return;
const keeper = ctx.getActorOfClass("NightKeeper");
say("in the Cave, keeper awake " + ctx.getVariableFrom(keeper, "Awake") + " with a " + ctx.getVariableFrom(keeper, "Lamp") + ", chairs " + count("Chair"));
const show = (when) => say(when + ": hero at " + place(hero) + " health " + ctx.getVariableFrom(hero, "Health") + ", gems " + ctx.getAllActorsOfClass("Gem").map((gem) => ctx.getVariableFrom(gem, "Worth") + " at " + place(gem)).join(" and ") + ", coins " + ctx.getSaveData().coins);
if (ctx.getVariableFrom(game, "Resuming")) {
  const loaded = await ctx.loadGame();
  say("resumed " + outcome(loaded) + ", actors restored " + loaded.value?.actorsRestored);
  show("back");
  say("deleted " + outcome(await ctx.deleteSave()));
  say("done");
  return;
}
ctx.setActorLocation(hero, { x: 120, y: 40, z: 0 });
ctx.setVariableOn(hero, "Health", 35);
ctx.setVariableOn(ctx.spawnActor(ctx.getVariableFrom(game, "Gem"), { position: { x: 300, y: 0, z: 0 } }), "Worth", 9);
ctx.getSaveData().coins = 7;
say("saved " + outcome(await ctx.saveGame()));
ctx.setActorLocation(hero, { x: -500, y: 0, z: 0 });
ctx.setVariableOn(hero, "Health", 1);
ctx.destroyActor(ctx.getActorOfClass("Gem"));
ctx.getSaveData().coins = 0;
say("loaded " + outcome(await ctx.loadGame()));
show("restored");
say("done");
`, 400),
  ]),
  members: [
    variable("transcript", "Transcript", "string", ""), variable("resuming", "Resuming", "bool", false),
    // What the scripts name reaches the game through these: a Preview Build holds only what something refers to.
    { ...variable("cave", "Cave", "asset", CAVE), typeClassId: "Scene" }, { ...variable("gem", "Gem", "class", "Gem"), typeClassId: "Actor" },
    { ...variable("music", "Music", "asset", MUSIC), typeClassId: "Audio" }, variable("playing", "Playing", "int", 0),
    { ...variable("songs", "Songs", "asset", SONGS), typeClassId: "AudioChannel" },
  ],
};

const FIRST = "no save: missing; rooms 0; streamed in 1 at 200 50; streamed out 0; in the Cave, keeper awake true with a lantern, chairs 0; saved ok; loaded ok; restored: hero at 120 40 health 35, gems 9 at 300 0, coins 7; done; ";
const SECOND = "found a save with 7 coins, actors restored false; in the Cave, keeper awake true with a lantern, chairs 0; resumed ok, actors restored true; back: hero at 120 40 health 35, gems 9 at 300 0, coins 7; deleted ok; done; ";

async function gameFiles() {
  const files = await minimalProjectFiles(), versions = createDefaultMigrationRegistry();
  const definition: SaveGameDefinition = { id: "50000000-0000-4000-8000-000000000001", schemaVersion: 1, fields: [{ id: "coins", name: "coins", type: "int", defaultValue: 0 }] };
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!));
  project.settings.gameInstanceClass = "Flow";
  project.settings.saveGame = { definitionGuid: definition.id, defaultSlot: "default", defaultProfile: "default", wipeOnPlay: false };
  project.settings.audio = { ...project.settings.audio, audioMixerGuid: MIXER };
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  files.set("assets/Progress.savegame.hasset", await encodeAssetDocument({ guid: definition.id, name: "Progress", type: "SaveGame", version: 1, payload: { ...definition } }));
  const saved = (...variables: string[]) => ({ id: "save", classId: "SaveGameComponent", properties: { saveTransform: true, persistDestruction: true, actorVariables: variables } });
  const classes: Array<[string, string, SerializedGraph]> = [
    ["Flow", "GameInstance", FLOW],
    ["Hero", "Actor", { nodes: [], edges: [], members: [variable("health", "Health", "int", 100)], components: [saved("health")] }],
    ["Gem", "Actor", { nodes: [], edges: [], members: [variable("worth", "Worth", "int", 1)], components: [saved("worth")] }],
    ["Keeper", "Actor", { ...script("flow.event.beginPlay", `ctx.setVariable("Awake", true);`), members: [variable("awake", "Awake", "bool", false)] }],
    // Nothing but a variable: it runs its parent's event.
    ["NightKeeper", "Keeper", { nodes: [], edges: [], members: [variable("lamp", "Lamp", "string", "lantern")] }],
    ["Chair", "Actor", { nodes: [], edges: [] }],
  ];
  for (const [index, [name, parentClass, graph]] of classes.entries()) {
    files.set(`assets/${name}.class.hasset`, await encodeAssetDocument({
      guid: `30000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, type: "Class", name, version: versions.currentVersion("Class"), payload: graph as unknown as Record<string, unknown>,
    }, { parentClass }));
  }
  const at = (x: number, y = 0) => ({ ...identitySerializedTransform(), position: [x, y, 0] as [number, number, number] });
  const scene = async (path: string, guid: string, name: string, actors: SerializedActor[]) => {
    const document = createDefaultScene();
    document.name = name;
    document.settings.environmentSource = "none";
    document.settings.shadowOverrides = { enabled: false };
    document.actors = [...document.actors.filter((actor) => actor.id === document.settings.defaultCameraActorId), ...actors];
    files.set(path, await encodeAssetDocument({ guid, type: "Scene", name, version: versions.currentVersion("Scene"), payload: document as unknown as Record<string, unknown> }));
  };
  const box = (id: string) => createMeshComponent(id, "box");
  files.set("assets/Mixer.audiomixer.hasset", await encodeAssetDocument({
    guid: MIXER, type: "AudioMixer", name: "Mixer", version: versions.currentVersion("AudioMixer"), payload: { globalVolume: 1, channels: [{ channelGuid: SONGS, volume: 1 }] },
  }, { dependencies: [SONGS] }));
  files.set("assets/Songs.audiochannel.hasset", await encodeAssetDocument({
    guid: SONGS, type: "AudioChannel", name: "Songs", version: versions.currentVersion("AudioChannel"), payload: { ...createDefaultAudioChannelPayload() },
  }));
  files.set("assets/Music.audio.hasset", await encodeAssetDocument({
    guid: MUSIC, type: "Audio", name: "Music", version: versions.currentVersion("Audio"),
    payload: { ...createDefaultAudioPayload(), loop: true, audioChannelGuid: SONGS, clips: [{ chunkId: "source", name: "beep", weight: 1 }] },
  }, { dependencies: [SONGS], extraChunks: [{ id: "source", kind: "audio", mime: "audio/wav", data: new Uint8Array(await readFile(new URL("./fixtures/beep.wav", import.meta.url))) }] }));
  // The Hub hums while it is there; the music of the Game Instance goes on in the Cave.
  await scene(MAIN_SCENE_FILE, HUB, "Hub", [
    createSceneStreamingActor("door", ROOM, "Room", at(150)),
    createActor("hum", "Hum", { classId: "Actor", components: [{ id: "hum-sound", classId: "AudioComponent", properties: { audioAssetGuid: MUSIC, playOnStart: true, loop: true } }] }),
  ]);
  await scene("assets/Room.scene.hasset", ROOM, "Room", [createActor("chair", "Chair", { classId: "Chair", transform: at(50, 50), components: [box("chair-mesh")] })]);
  await scene("assets/Cave.scene.hasset", CAVE, "Cave", [
    createActor("hero", "Hero", { classId: "Hero", components: [{ ...saved("health"), id: "hero-save", sourceId: "save" }] }),
    createActor("keeper", "Keeper", { classId: "NightKeeper", transform: at(0, 200), components: [box("keeper-mesh")] }),
  ]);
  return files;
}

async function expectTranscript(page: Page, preview: boolean, transcript: string) {
  const overlay = (preview ? page.frameLocator('[data-testid="preview-build-iframe"]') : page).getByTestId("print-overlay");
  await expect(overlay).toContainText("done; ", { timeout: 60_000 });
  expect((await overlay.innerText()).trim()).toBe(transcript.trim());
}

/** In the Cave the music plays, and the hum of the Hub no longer does: one sound, once a click has let it out, at the volumes set in the Hub. */
async function expectMusicAlone(page: Page, preview: boolean) {
  const root = (preview ? page.frameLocator('[data-testid="preview-build-iframe"]') : page).locator("body");
  await (preview ? root.locator("canvas").first() : page.getByTestId("play-overlay").locator("canvas").first()).click({ position: { x: 40, y: 200 } });
  await expect.poll(() => root.evaluate(() => {
    const { unlocked, queued, voices, lastGain } = (window as Window & { __hapticAudioStats?: { unlocked: boolean; queued: number; voices: number; lastGain: number | null } }).__hapticAudioStats!;
    return { unlocked, queued, voices, gain: Math.round((lastGain ?? 0) * 100) };
  })).toEqual({ unlocked: true, queued: 0, voices: 1, gain: 20 });
}

test("a game streams a room, changes Scene, saves and comes back to its save the same in Play and in a Preview Build", async ({ page }) => {
  test.setTimeout(240_000);
  await openMinimalTestProject(page, await gameFiles());
  await openMainScene(page);
  await expectPlayRefusedUntilTrusted(page, ["Flow", "Keeper"]);
  await trustProject(page);
  for (const transcript of [FIRST, SECOND]) {
    await clickPlayAndWaitForOverlay(page);
    await expectTranscript(page, false, transcript);
    await expectMusicAlone(page, false);
    await page.getByTestId("play-overlay-close").click();
  }
  await page.getByTestId("debug-menu").click();
  await page.getByTestId("preview-build-toggle").click();
  for (const transcript of [FIRST, SECOND]) {
    await page.getByTestId("play-preview").click();
    await waitForPreviewBuildBoot(page);
    await expectTranscript(page, true, transcript);
    await expectMusicAlone(page, true);
    await page.getByTestId("preview-build-close").click();
  }
});
