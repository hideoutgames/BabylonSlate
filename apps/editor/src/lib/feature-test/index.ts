import {
  createDefaultScene,
  lookAtRotation,
  type ProjectSettings,
  type SerializedScene,
} from "@haptic/core";
import type { NavMeshGenerateInput } from "@haptic/navigation";
import {
  actor,
  comp,
  createFeatureTestContext,
  meshComp,
  SCENE_SAVE_ORDER,
  tf,
  type FeatureTestContext,
  type FeatureTestHost,
} from "./context";
import { FEATURE_TEST_STRESS_CAMERA, metrePoint } from "./layout";
import { loadAhead } from "../load-ahead";
import { FEATURE_TEST_STARTER_FILES, importFeatureTestContent } from "./imports";
import { applyFeatureTestProjectSettings } from "./settings";
import { buildFeatureTestAi, featureTestNavBakeInput, placeFeatureTestAi } from "./ai";
import { buildFeatureTestAnimation, placeFeatureTestAnimation } from "./animation";
import { buildFeatureTestAudio, placeFeatureTestAudio } from "./audio";
import { buildFeatureTestGlobalParameterMaterial, buildFeatureTestMaterials, placeFeatureTestMaterials } from "./materials";
import { buildFeatureTestParticles, placeFeatureTestParticles } from "./particles";
import { buildFeatureTestPhysics, placeFeatureTestPhysics } from "./physics";
import { buildFeatureTestRendering, placeFeatureTestRendering } from "./rendering";
import { buildFeatureTestSceneLayers, placeFeatureTestSceneLayers } from "./scene-layers";
import { buildFeatureTestLayerComponents, placeFeatureTestLayerComponents } from "./layer-components";
import { placeFeatureTestSceneScript } from "./scene-scripts";
import { buildFeatureTestTimeline } from "./timeline";
import {
  buildFeatureTestScripting,
  buildFeatureTestScriptingTypes,
  featureTestGlobalParameterCollection,
  placeFeatureTestScripting,
} from "./scripting";
import { buildFeatureTestCode } from "./code";
import { buildFeatureTestDefaultActorClasses } from "./default-actors";
import { buildFeatureTestTwoD } from "./two-d";
import { buildFeatureTestWorld, placeFeatureTestWorld } from "./world";
import { buildFeatureTestOcclusion } from "./occlusion";
import { buildFeatureTestPortals } from "./portals";
import { buildFeatureTestNavigation } from "./navigation";

export type { FeatureTestHost } from "./context";

interface FeatureTestScaffoldResult {
  /** Apply FeatureTest project settings (class ids, guids, render, tags) to the scaffolded project. */
  applySettings(settings: ProjectSettings): ProjectSettings;
}

/**
 * Build the FeatureTest starter on top of the Basic 3D scaffold: every engine
 * feature in fixed zones of the main scene, plus a 2D scene, a streamed
 * sub-scene and Scene Layers. Assets are created before their referrers so
 * header dependencies resolve; scene documents save last.
 */
export async function applyFeatureTestScaffold(options: {
  host: FeatureTestHost;
  mainScenePath: string;
}): Promise<FeatureTestScaffoldResult> {
  const mainScene = (await options.host.loadDocument("scene", options.mainScenePath)) as SerializedScene;
  const stressScene = createStressScene();
  const ctx = createFeatureTestContext({
    host: { ...options.host, loadBytes: loadAhead(options.host.loadBytes, FEATURE_TEST_STARTER_FILES) },
    mainScene,
    mainScenePath: options.mainScenePath,
    stressScene,
  });
  await ctx.addSceneDocument({
    kind: "scene",
    folder: "Scenes",
    name: "FT_Stress",
    content: stressScene,
    order: SCENE_SAVE_ORDER.scene,
  });

  // Assets, ordered so every reference already exists when its referrer is written.
  await importFeatureTestContent(ctx);
  await buildFeatureTestAudio(ctx);
  await buildFeatureTestMaterials(ctx);
  await buildFeatureTestScriptingTypes(ctx);
  await buildFeatureTestGlobalParameterMaterial(ctx, featureTestGlobalParameterCollection(ctx));
  await buildFeatureTestScripting(ctx);
  await buildFeatureTestDefaultActorClasses(ctx);
  await buildFeatureTestCode(ctx);
  await buildFeatureTestTimeline(ctx);
  await buildFeatureTestRendering(ctx);
  await buildFeatureTestPhysics(ctx);
  await buildFeatureTestWorld(ctx);
  await buildFeatureTestOcclusion(ctx);
  await buildFeatureTestPortals(ctx);
  await buildFeatureTestNavigation(ctx);
  await buildFeatureTestAnimation(ctx);
  await buildFeatureTestParticles(ctx);
  await buildFeatureTestAi(ctx);
  await buildFeatureTestTwoD(ctx);
  await buildFeatureTestSceneLayers(ctx);
  await buildFeatureTestLayerComponents(ctx);

  // Main scene placement, zone by zone.
  placeHub(ctx);
  await placeFeatureTestRendering(ctx);
  await placeFeatureTestMaterials(ctx);
  await placeFeatureTestPhysics(ctx);
  await placeFeatureTestWorld(ctx);
  await placeFeatureTestAnimation(ctx);
  await placeFeatureTestParticles(ctx);
  await placeFeatureTestAudio(ctx);
  await placeFeatureTestAi(ctx);
  await placeFeatureTestScripting(ctx);
  await placeFeatureTestSceneLayers(ctx);
  placeFeatureTestLayerComponents(ctx);
  await placeFeatureTestSceneScript(ctx);

  await saveSceneDocuments(ctx);
  return { applySettings: (settings) => applyFeatureTestProjectSettings(ctx, settings) };
}

/** Hub zone: title, floor and the Basic 3D Mannequin at the origin. */
function placeHub(ctx: FeatureTestContext): void {
  const hub = ctx.zone("hub");
  hub.floor();
  const mannequin = ctx.mainScene.actors.find((actor) => actor.id === ctx.assets.mannequin.actorId);
  if (mannequin) mannequin.folderId = hub.folderId;
}

/** The floor of `FT_Stress`, in metres: its middle along X, and its size (x -64..72, z -20..20). */
const STRESS_FLOOR = { x: 4, width: 136, depth: 40 } as const;

/** Heavy workload scene: default camera re-aimed over the regions, sky, sun and one floor with a rim. */
function createStressScene(): SerializedScene {
  const scene = createDefaultScene("3d");
  scene.name = "FT_Stress";
  const camera = scene.actors.find((entry) => entry.id === scene.settings.defaultCameraActorId);
  if (camera) {
    camera.transform = tf(FEATURE_TEST_STRESS_CAMERA.position, {
      rotation: lookAtRotation(FEATURE_TEST_STRESS_CAMERA.position, FEATURE_TEST_STRESS_CAMERA.target),
    });
  }
  // Basic 3D's empty placeholder actor has no role here.
  scene.actors = scene.actors.filter((entry) => entry.components.length > 0 || entry.id === camera?.id);
  const { x, width, depth } = STRESS_FLOOR;
  scene.actors.push(
    actor("ft-stress-floor", "Stress Floor", tf(metrePoint([x, -0.15, 0]), { scale: [width / 1.5, 0.3 / 1.5, depth / 1.5] }), [
      meshComp("ft-stress-floor-mesh", "box", { collision: "simple" }),
    ]),
    // An invisible rim: what the sweeper pushes over the edge would fall for good, and the load shrink while it is measured.
    ...([
      ["west", x - (width + 1) / 2, 0, 1, depth + 2], ["east", x + (width + 1) / 2, 0, 1, depth + 2],
      ["south", x, -(depth + 1) / 2, width, 1], ["north", x, (depth + 1) / 2, width, 1],
    ] as const).map(([side, at, z, across, along]) =>
      actor(`ft-stress-rim-${side}`, `Stress Rim ${side[0]!.toUpperCase()}${side.slice(1)}`, tf(metrePoint([at, 5, z]), { scale: [across, 10, along] }), [
        comp(`ft-stress-rim-${side}-volume`, "BlockingVolumeComponent"),
      ])),
  );
  return scene;
}

async function saveSceneDocuments(ctx: FeatureTestContext): Promise<void> {
  for (const entry of [...ctx.sceneDocuments].sort((a, b) => a.order - b.order)) {
    await ctx.host.saveDocument(entry.kind, entry.path, entry.content);
    if (entry.navBake) await bakeSceneNavMesh(ctx, entry.path, entry.content, entry.navBake);
  }
  await ctx.host.saveDocument("scene", ctx.mainScenePath, ctx.mainScene);
  const bake = featureTestNavBakeInput(ctx.mainScene);
  if (bake) await bakeSceneNavMesh(ctx, ctx.mainScenePath, ctx.mainScene, bake);
}

async function bakeSceneNavMesh(
  ctx: FeatureTestContext,
  path: string,
  scene: FeatureTestContext["sceneDocuments"][number]["content"],
  input: NavMeshGenerateInput,
): Promise<void> {
  const bytes = await ctx.host.generateNavMesh(input);
  await ctx.host.writeSceneNavmeshChunk(path, bytes, scene as unknown as Record<string, unknown>);
}
