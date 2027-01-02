import { expect, test } from "@playwright/test";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createActor, createMeshComponent, parseMirrorProperties, type ProjectSettings, type SerializedActor } from "../packages/core/src/index";
import { createDefaultMaterialDocument, DEFAULT_MATERIAL_EMIT_LIGHT, type MaterialEmitLight } from "../packages/shader-graph/src/index";
import { expectAlike, type GameHost, inEveryHost, inPlay, onEvent, type TestGame } from "./four-hosts";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const LAMP = "40000000-0000-4000-8000-000000000001";

/** A box of `size` at a place, in metres. */
function box(id: string, position: [number, number, number], size: [number, number, number], materialGuid: string | null = null): SerializedActor {
  const mesh = createMeshComponent(`${id}-mesh`, "box");
  mesh.properties.materialGuid = materialGuid;
  return createActor(id, id, { transform: { position: position.map((value) => value * 100) as [number, number, number], rotation: [0, 0, 0, 1], scale: size }, components: [mesh] });
}

/** A floor and a wall behind it in the dark, and a lamp on the left whose Material gives off green light. */
function darkRoom(light: Partial<MaterialEmitLight> | null, { script = "say(\"ready\", \"yes\");", settings }: { script?: string; settings?: (settings: ProjectSettings) => void } = {}): TestGame {
  return {
    classes: { Lights: { guid: "30000000-0000-4000-8000-000000000001", graph: onEvent("flow.event.beginPlay", script) } },
    actors: [
      createActor("lights", "Lights", { classId: "Lights" }),
      box("floor", [0, -1, 6], [20, 0.5, 12]), box("lamp", [-3, 0, 5], [0.8, 0.8, 0.8], LAMP),
    ],
    scene: (scene) => {
      const camera = scene.actors.find(({ id }) => id === scene.settings.defaultCameraActorId)!;
      camera.transform = { position: [0, 250, -300], rotation: [Math.sin(0.2), 0, 0, Math.cos(0.2)], scale: [1, 1, 1] };
    },
    settings,
    files: async (versions) => {
      const document = createDefaultMaterialDocument("Lamp");
      const output = document.nodes.find(({ type }) => type === "output.surface")!.id;
      document.nodes.push({ id: "glow", type: "param.color", position: { x: -300, y: 300 }, properties: { name: "Glow", value: [0, 1, 0, 1] } });
      document.edges.push({ id: "glow", sourceNodeId: "glow", sourcePinId: "rgb", targetNodeId: output, targetPinId: "emissive" });
      if (light) document.emitLight = { ...DEFAULT_MATERIAL_EMIT_LIGHT, enabled: true, intensity: 4, ...light };
      return { "assets/Lamp.material.hasset": await encodeAssetDocument({ guid: LAMP, type: "Material", name: "Lamp", version: versions.currentVersion("Material"), payload: document as unknown as Record<string, unknown> }) };
    },
  };
}

type Seen = { near: number[]; far: number[]; lamp: number[]; mirrored: number[] };
/** The picture's mean red, green and blue at the lamp, on the floor beside it, on the floor far from it, and where a low Mirror shows the floor under a lamp that hangs above its view. */
async function look({ page, canvas }: GameHost): Promise<Seen> {
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const draw = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    draw.drawImage(image, 0, 0);
    const mean = (x: number, y: number) => {
      const { data: pixels } = draw.getImageData(Math.round(image.width * x) - 6, Math.round(image.height * y) - 6, 12, 12), sum = [0, 0, 0];
      for (let at = 0; at < pixels.length; at++) if (at % 4 < 3) sum[at % 4]! += pixels[at]! / 144;
      return sum.map(Math.round);
    };
    return { near: mean(0.3, 0.54), far: mean(0.8, 0.55), lamp: mean(0.32, 0.42), mirrored: mean(0.409, 0.325) };
  }, (await canvas.screenshot()).toString("base64"));
}
/** Waits until the game is `ready`, shows what `wanted` says and holds still, and returns what it shows then. */
const shows = (wanted: (seen: Seen) => boolean) => async (host: GameHost): Promise<Seen> => {
  await expect(host.said("ready")).toBeVisible({ timeout: 60_000 });
  let last = "", seen!: Seen;
  await expect.poll(async () => {
    seen = await look(host);
    const now = JSON.stringify(seen), still = now === last;
    last = now;
    return still && wanted(seen) ? "as wanted" : now;
  }, { timeout: 30_000 }).toBe("as wanted");
  await test.info().attach(host.name, { body: await host.canvas.screenshot(), contentType: "image/png" });
  return seen;
};
const GREEN = 1, RED = 0;
/** Lit by the lamp's color alone beside it, and dark far from it. */
const lit = (color: 0 | 1) => ({ near, far }: Seen) => near[color]! > 60 && near[color]! - near[1 - color]! > 40 && Math.max(...far) < 10;
/** The lamp glows, and the floor beside it is as dark as the rest. */
const unlit = ({ near, lamp }: Seen) => lamp[GREEN]! > 150 && Math.max(...near) < 10;
const RECOLOR = `
for (const actor of ctx.getAllActorsOfClass("Actor")) {
  const mesh = ctx.getComponentById(actor, "lamp-mesh");
  if (mesh) ctx.setMaterialColorParameter(ctx.$getVariableFrom(mesh, "materialObject"), "Glow", { x: 1, y: 0, z: 0, w: 1 });
}`;

test("a glowing object lights the floor beside it alike in Play, a Preview Build and both packages", async ({ page }) => {
  test.setTimeout(300_000);
  expectAlike(await inEveryHost(page, darkRoom({}), shows(lit(GREEN))));
});

test("without Emit Light the same object glows and lights nothing", async ({ page }) => {
  test.setTimeout(120_000);
  await inPlay(page, darkRoom(null), shows(unlit));
});

test("the light takes CEL's bands", async ({ page }) => {
  test.setTimeout(120_000);
  await inPlay(page, darkRoom({}, { settings: (settings) => { settings.render.mode = "cel"; } }), shows(({ near, far }) => near[GREEN]! - near[RED]! > 40 && far[GREEN]! - far[RED]! < 10));
});

test("the light follows the parameter its color comes from, and goes with the quality level", async ({ page }) => {
  test.setTimeout(180_000);
  await inPlay(page, darkRoom({}, { script: `await ctx.delay(1);${RECOLOR}\nsay("ready", "yes");` }), shows(lit(RED)));
  await inPlay(page, darkRoom({}, { script: "await ctx.executeConsoleCommandAsync(\"quality lighting low\");\nsay(\"ready\", \"yes\");" }), shows(unlit));
});

test("a still Mirror shows the light as it is now, though nothing else in its picture changed", async ({ page }) => {
  test.setTimeout(120_000);
  const room = darkRoom({}, { script: `await ctx.delay(2);${RECOLOR}\nsay("ready", "yes");` });
  const wall = createActor("mirror", "Mirror", { transform: { position: [0, 0, 900], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }, components: [
    { id: "mirror-surface", classId: "MirrorComponent", parentId: null, properties: { ...parseMirrorProperties({ width: 1200, height: 120 }) } } as SerializedActor["components"][number],
  ] });
  // The Mirror is too low to show the lamp, so nothing in its picture changed but the light on the floor.
  const actors = [...room.actors.filter(({ id }) => id !== "lamp"), box("lamp", [-3, 1.6, 5], [0.8, 0.8, 0.8], LAMP), wall];
  await inPlay(page, { ...room, actors }, shows(({ mirrored }) => mirrored[RED]! > 40 && mirrored[GREEN]! < 15));
});
