import { expect, test } from "@playwright/test";
import { createActor, createSkyboxComponent } from "../packages/core/src/index";
import { inEveryHost, onEvent, type TestGame } from "./four-hosts";
import { graph, materialFile, put, shape, sun } from "./host-game-parts";
import { expectSameShown, showStages, STAGES } from "./host-pictures";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const guid = (index: number) => `56000000-0000-4000-8000-00000000000${index}`;
const DIRECTOR = guid(1), POLISHED = guid(2), BRUSHED = guid(3);

const DIRECT = `
await frozenAt(0.505);
await stage("start");
await quality({ kind: "preset", preset: "ultra" });
await stage("ultra");
await quality({ kind: "reset" });
await stage("back");
say("stage", "done");`;

/** The default Skybox, which is the Atmosphere, as it is, mirrored in a polished ball, blurred in a brushed one and as the light on what is matt. */
const game: TestGame = {
  classes: { Director: { guid: DIRECTOR, graph: onEvent("flow.event.beginPlay", `${STAGES}${DIRECT}`) } },
  actors: [
    createActor("director", "Director", { classId: "Director" }), sun(), put("sky", [0, 0, 0], [createSkyboxComponent("sky-box")]),
    shape("floor", "ground", [0, 0, 0], [3, 1, 3]), shape("polished", "sphere", [-180, 90, 0], [1.2, 1.2, 1.2], POLISHED), shape("brushed", "sphere", [20, 90, 0], [1.2, 1.2, 1.2], BRUSHED), shape("matt", "sphere", [220, 90, 0], [1.2, 1.2, 1.2]),
  ],
  scene: (scene) => {
    scene.settings.environmentSource = "skybox";
    const camera = scene.actors.find(({ id }) => id === scene.settings.defaultCameraActorId)!;
    camera.transform = { position: [0, 150, -560], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  },
  files: async (versions) => Object.fromEntries(await Promise.all(([["Polished", POLISHED, 0], ["Brushed", BRUSHED, 0.5]] as const).map(async ([name, id, roughness]) => [`assets/${name}.hasset`,
    await materialFile(versions, id, graph(name, ({ nodes }) => { Object.assign(nodes[0]!.properties, { "default:baseColor": [0.9, 0.9, 0.9], "default:metallic": [1], "default:roughness": [roughness] }); }, {}, []))]))),
};

test("the default sky, its reflections and its light are the same in Play, a Preview Build and both packages, and again after the quality level was changed and put back", async ({ page }, info) => {
  test.setTimeout(400_000);
  const found = await inEveryHost(page, game, (host) => showStages(host, ["start", "ultra", "back"], { keys: ["refused"], sizes: [[640, 360]] }));
  await expectSameShown(page, info, found);
  const { start, ultra, back } = found.Play.pictures;
  expect(back!.equals(start!)).toBe(true);
  expect(ultra!.equals(start!)).toBe(false);
});
