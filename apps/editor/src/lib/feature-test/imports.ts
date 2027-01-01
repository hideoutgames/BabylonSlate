import {
  createSkyboxFaceTextureResult,
  encodeGlbJsonBin,
  newAssetGuid,
  normalizeAnimationPayload,
  normalizeFontPayload,
  normalizeModelPayload,
  splitGlbJsonBin,
} from "@haptic/assets";
import { SKYBOX_FACE_KEYS, UNITS_PER_METRE } from "@haptic/core";
import { bundledAsciiTypeFace } from "@haptic/render/default-typeface";
import { encodeRgbaPng } from "@haptic/render/png-encode";
import { MANNEQUIN_ACTOR_ID, MANNEQUIN_ASSET_FOLDER, MANNEQUIN_CLASS_FILE, MANNEQUIN_CLASS_ID } from "../scaffold-empty-3d";
import type { FeatureTestContext } from "./context";
import {
  ARK_PIXEL_FONTS,
  FEATURE_TEST_HOLIDAY_MODELS,
  FEATURE_TEST_OPTIONAL_SLOTS,
  ONEST_FONT_PATH,
  ONEST_MSDF_JSON_PATH,
  ONEST_MSDF_PNG_PATH,
  HOLIDAY_COLORMAP_PATH,
  KAYKIT_FILES,
  PLATFORMER_TILESHEET_PATH,
  QUATERNIUS_VELOCIRAPTOR_PATH,
  ROBOT_FRAMES,
  SKYBOX_NET_PATH,
  holidayModelPath,
  robotFramePath,
  type KayKitFile,
} from "./engine-content-files";

const TEXTURES = "Textures";
const SKY = "Sky";
const MODELS = "Models";
const CHARACTERS = "Characters";
const FONTS = "Fonts";

/** The generated sprite sheet's grid: Columns × Rows cells of `cell` pixels. */
export const FEATURE_TEST_SPRITE_SHEET = { columns: 4, rows: 4, cell: 16 } as const;

/**
 * The sprite sheet's RGBA pixels, computed from numbers (no artwork): cell c (from the top
 * left, row by row) is a disc whose hue steps around the colour wheel and whose radius grows
 * with c % 4, on a transparent background, so each frame of a flipbook reads differently.
 */
export function featureTestSpriteSheetPixels(): { width: number; height: number; rgba: Uint8Array } {
  const { columns, rows, cell } = FEATURE_TEST_SPRITE_SHEET;
  const width = columns * cell;
  const height = rows * cell;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = Math.floor(y / cell) * columns + Math.floor(x / cell);
      const dx = (x % cell) + 0.5 - cell / 2;
      const dy = (y % cell) + 0.5 - cell / 2;
      const radius = 3 + (index % 4) * 1.5;
      const inside = Math.hypot(dx, dy) <= radius;
      // Hue sextants: full saturation and value.
      const hue = (index / (columns * rows)) * 6;
      const fall = 1 - Math.abs((hue % 2) - 1);
      const [r, g, b] = [[1, fall, 0], [fall, 1, 0], [0, 1, fall], [0, fall, 1], [fall, 0, 1], [1, 0, fall]][Math.floor(hue) % 6]!;
      const offset = (y * width + x) * 4;
      rgba[offset] = Math.round(r * 255);
      rgba[offset + 1] = Math.round(g * 255);
      rgba[offset + 2] = Math.round(b * 255);
      rgba[offset + 3] = inside ? 255 : 0;
    }
  }
  return { width, height, rgba };
}

/** Engine billboard PNGs (already published) reused as UI icons. */
const UI_ICON_STEMS = ["camera", "audio", "particles", "point_light", "spot_light", "navmesh", "default"] as const;

const uiIconPath = (stem: (typeof UI_ICON_STEMS)[number]) => `engine-content/billboards/${stem}.png`;
const skyboxFacePath = (key: (typeof SKYBOX_FACE_KEYS)[number]) => `engine-content/skybox/${key}.png`;

/** Every required file the starter loads, in the order it asks for them, so they are loaded ahead (`loadAhead`). */
export const FEATURE_TEST_STARTER_FILES: readonly string[] = [
  QUATERNIUS_VELOCIRAPTOR_PATH,
  HOLIDAY_COLORMAP_PATH,
  PLATFORMER_TILESHEET_PATH,
  ...ROBOT_FRAMES.map(robotFramePath),
  ...UI_ICON_STEMS.map(uiIconPath),
  ...SKYBOX_FACE_KEYS.map(skyboxFacePath),
  SKYBOX_NET_PATH,
  ...FEATURE_TEST_HOLIDAY_MODELS.map(holidayModelPath),
  KAYKIT_FILES.knight, KAYKIT_FILES.rogueHooded, KAYKIT_FILES.mannequinLarge,
  KAYKIT_FILES.rigMediumGeneral, KAYKIT_FILES.rigMediumMovement, KAYKIT_FILES.rigLargeMovement,
  ONEST_FONT_PATH,
  ONEST_MSDF_JSON_PATH,
  ONEST_MSDF_PNG_PATH,
  ARK_PIXEL_FONTS[0].path,
];

/**
 * Import every source file FeatureTest needs: Textures (albedo + KTX2 encode,
 * pixel art, Kenney platformer tiles and robot frames, UI, skybox faces,
 * Skybox Creator net, optional LUT), Holiday Pack
 * Models (the door brings rigid node Animations, the fence its own collision), and Fonts
 * (bundled ASCII facetype + Onest). Also records the Basic 3D Mannequin.
 */
export async function importFeatureTestContent(ctx: FeatureTestContext): Promise<void> {
  const { host, assets } = ctx;
  recordMannequin(ctx);

  // Converts while the files before it import. An import that fails first ends the starter with its own error.
  const velociraptorGlb = convertVelociraptor(ctx);
  velociraptorGlb.catch(() => {});

  const colormap = await host.loadBytes(HOLIDAY_COLORMAP_PATH);
  // File names choose the usage: plain → compressed albedo, `_tileset` → pixel art, `ui_` → UI.
  const colormapAssets = await ctx.importFile(TEXTURES, "FT_Colormap.png", colormap);
  assets.textures.colormap = single(colormapAssets, "Texture").header.guid;
  // The lit decal reads it at twice its UV, so its other three quarters are mirror images.
  await changeTextures(ctx, colormapAssets, { wrapU: "mirror", wrapV: "mirror" }, TEXTURES);
  assets.textures.colormapPixelArt = single(
    await ctx.importFile(TEXTURES, "FT_Colormap_tileset.png", colormap),
    "Texture",
  ).header.guid;
  // A normal map marked `dx`: Import turns Flip Green Channel on.
  assets.textures.colormapNormal = single(await ctx.importFile(TEXTURES, "FT_Colormap_normal_dx.png", colormap), "Texture").header.guid;
  // `_tileset` / `_sprite` names select uncompressed Pixel Art usage.
  assets.textures.platformerTiles = single(
    await ctx.importFile(TEXTURES, "FT_PlatformerTiles_tileset.png", await host.loadBytes(PLATFORMER_TILESHEET_PATH)),
    "Texture",
  ).header.guid;
  for (const frame of ROBOT_FRAMES) {
    assets.textures.robotFrames[frame] = single(
      await ctx.importFile(TEXTURES, `FT_Robot_${frame}_sprite.png`, await host.loadBytes(robotFramePath(frame))),
      "Texture",
    ).header.guid;
  }
  for (const stem of UI_ICON_STEMS) {
    const bytes = await host.loadBytes(uiIconPath(stem));
    assets.textures.ui[stem] = single(await ctx.importFile(TEXTURES, `ui_${stem}.png`, bytes), "Texture").header.guid;
  }

  // Skybox faces stay uncompressed (`skybox` usage); the net is the Skybox Creator source.
  for (const key of SKYBOX_FACE_KEYS) {
    const guid = newAssetGuid();
    await ctx.createImportResult(
      SKY,
      `FT_Sky_${key}.hasset`,
      createSkyboxFaceTextureResult({
        name: `FT_Sky_${key}`,
        guid,
        pngBytes: await host.loadBytes(skyboxFacePath(key)),
      }),
    );
    assets.textures.skyFaces[key] = guid;
  }
  const netGuid = newAssetGuid();
  await ctx.createImportResult(
    SKY,
    "FT_Sky_Net.hasset",
    createSkyboxFaceTextureResult({ name: "FT_Sky_Net", guid: netGuid, pngBytes: await host.loadBytes(SKYBOX_NET_PATH) }),
  );
  assets.textures.skyboxNet = netGuid;

  const sheet = featureTestSpriteSheetPixels();
  assets.textures.spriteSheet = single(
    await ctx.importFile(TEXTURES, "FT_SpriteSheet_sprite.png", encodeRgbaPng(sheet.width, sheet.height, sheet.rgba)),
    "Texture",
  ).header.guid;

  const lut = await host.loadOptional(FEATURE_TEST_OPTIONAL_SLOTS.colorGradingLut);
  assets.textures.colorGradingLut = lut
    ? single(await ctx.importFile(TEXTURES, "FT_Grade_lut.png", lut.bytes), "Texture").header.guid
    : null;

  // Holiday Pack GLBs reference Textures/colormap.png; embed it so materials keep their albedo.
  const sidecars = { "Textures/colormap.png": colormap, "colormap.png": colormap };
  for (const stem of FEATURE_TEST_HOLIDAY_MODELS) {
    const source = withLinearTextures(await host.loadBytes(holidayModelPath(stem)));
    const glb = stem === "cabin-fence"
      ? withCollisionCopies(source, (name) => ({ name: `${name} Collision`, extras: { collision: "convex" } }))
      : source;
    const created = await ctx.importFile(MODELS, `${stem}.glb`, glb, {
      modelImportScale: host.modelImportScale,
      sidecars,
    });
    assets.models[stem] = single(created, "Model").header.guid;
    await changeTextures(ctx, created, { downsample: 8 });
    if (stem === "cabin-door-rotate") {
      // A rigid node animation (no Skeleton): the door swings open and closed.
      for (const animation of created.filter((asset) => asset.header.type === "Animation")) {
        assets.doorAnimations[normalizeAnimationPayload(animation.header.payload).clipName] = animation.header.guid;
      }
    }
  }

  const present = withCollisionCopies(await host.loadBytes(holidayModelPath("present-a-cube")), (name) => ({ name: `UBX_${name}` }));
  const presentAssets = await ctx.importFile(MODELS, "FT_CollisionPresent.glb", present, {
    modelImportScale: host.modelImportScale,
    sidecars,
  });
  assets.collisionPresent = single(presentAssets, "Model").header.guid;
  // As the pack made it, asking for hard texels, which its Texture's Smooth Filtering overrules.
  await changeTextures(ctx, presentAssets, { smoothFiltering: true, mipmaps: "off" });

  await importKayKit(ctx);
  await importVelociraptor(ctx, await velociraptorGlb);

  const facetype = await ctx.importFile(
    FONTS,
    "FT_Ascii.facetype.json",
    new TextEncoder().encode(JSON.stringify(bundledAsciiTypeFace)),
  );
  assets.fonts.facetype = single(facetype, "Font").header.guid;
  assets.fonts.onest = single(
    await ctx.importFile(FONTS, "FT_Onest.woff2", await host.loadBytes(ONEST_FONT_PATH)),
    "Font",
  ).header.guid;
  // Its committed MSDF atlas attaches as an imported pair does, so MSDF 2D Text draws Onest's distance field.
  await ctx.importFile(FONTS, "Onest-msdf.json", await host.loadBytes(ONEST_MSDF_JSON_PATH), {
    sidecars: { "Onest-msdf.png": await host.loadBytes(ONEST_MSDF_PNG_PATH) },
    attachToGuid: assets.fonts.onest,
  });
  // A pixel Font: an imported source Font given its Pixel Size, as Pixel Art Optimized projects set it.
  const ark = ARK_PIXEL_FONTS[0];
  const arkFont = single(await ctx.importFile(FONTS, "FT_ArkPixel.woff2", await host.loadBytes(ark.path)), "Font");
  await ctx.saveDocument("font", FONTS, arkFont.path.slice(arkFont.path.lastIndexOf("/") + 1), {
    ...normalizeFontPayload(arkFont.header.payload, ark.name),
    family: ark.name,
    pixelSize: ark.pixelSize,
  });
  assets.fonts.arkPixel = arkFont.header.guid;
}

/**
 * A Holiday Pack GLB with its texture filtered between texels, stored as a compressed Albedo Texture. The pack asks for
 * the nearest texel, so each row of its colour ramps shows as a line around a tree seen close. The rows also alternate
 * between two shades, which an eighth of the size evens out.
 */
function withLinearTextures(glb: Uint8Array): Uint8Array {
  const split = splitGlbJsonBin(glb);
  if (!split) throw new Error("FeatureTest Holiday Pack source is not a GLB.");
  // glTF's LINEAR and LINEAR_MIPMAP_LINEAR.
  split.json.samplers = ((split.json.samplers ?? []) as object[]).map((sampler) => ({ ...sampler, magFilter: 9729, minFilter: 9987 }));
  return encodeGlbJsonBin(split.json, split.bin);
}

/** Saves the Textures among `created` with `settings` changed. */
async function changeTextures(
  ctx: FeatureTestContext, created: Awaited<ReturnType<FeatureTestContext["importFile"]>>, settings: Record<string, unknown>, folder = MODELS,
): Promise<void> {
  for (const texture of created.filter((asset) => asset.header.type === "Texture"))
    await ctx.saveDocument("texture", folder, texture.path.slice(texture.path.lastIndexOf("/") + 1), { ...texture.header.payload, ...settings });
}

/**
 * A GLB whose every mesh node gets a second one with the same mesh, which `mark` makes a collision mesh: by the name an
 * artist gives one, or by the `extras.collision` Tile3D writes. The import makes Colliders of the second and draws only
 * the first. No geometry is made.
 */
function withCollisionCopies(glb: Uint8Array, mark: (name: string | undefined) => { name: string; extras?: Record<string, unknown> }): Uint8Array {
  const split = splitGlbJsonBin(glb);
  if (!split) throw new Error("FeatureTest collision source is not a GLB.");
  const nodes = split.json.nodes as Array<{ name?: string; mesh?: number; children?: number[] }>;
  for (const node of [...nodes]) {
    if (node.mesh === undefined) continue;
    node.children = [...(node.children ?? []), nodes.length];
    nodes.push({ ...mark(node.name), mesh: node.mesh });
  }
  return encodeGlbJsonBin(split.json, split.bin);
}

/**
 * KayKit skinned characters, then their rigs' animation libraries. Knight and Rogue Hooded have the same Rig_Medium
 * bones and rest pose, so the second joins the first's Skeleton, and the libraries' clips land on it too; Mannequin
 * Large and its library share a Rig_Large Skeleton of the same bone names at another size.
 */
async function importKayKit(ctx: FeatureTestContext): Promise<void> {
  const kaykit = ctx.assets.kaykit;
  const importRig = async (file: KayKitFile) => {
    const path = KAYKIT_FILES[file];
    return ctx.importFile(CHARACTERS, path.slice(path.lastIndexOf("/") + 1), await ctx.host.loadBytes(path), {
      modelImportScale: ctx.host.modelImportScale,
    });
  };
  const skeletonOf = (created: Awaited<ReturnType<typeof importRig>>, file: KayKitFile) => {
    const skeleton = normalizeModelPayload(single(created, "Model").header.payload).skeletonGuid;
    if (!skeleton) throw new Error(`FeatureTest KayKit ${file} imported without a Skeleton.`);
    return skeleton;
  };
  const characters = [
    ["knight", "mediumSkeleton"],
    ["rogueHooded", "mediumSkeleton"],
    ["mannequinLarge", "largeSkeleton"],
  ] as const;
  for (const [file, skeletonKey] of characters) {
    const created = await importRig(file);
    kaykit[file] = single(created, "Model").header.guid;
    const skeleton = skeletonOf(created, file);
    if (kaykit[skeletonKey] && kaykit[skeletonKey] !== skeleton) {
      throw new Error(`FeatureTest KayKit ${file} did not join the Skeleton its rig shares.`);
    }
    kaykit[skeletonKey] = skeleton;
  }
  const libraries = [
    ["rigMediumGeneral", "mediumSkeleton", "mediumAnimations"],
    ["rigMediumMovement", "mediumSkeleton", "mediumAnimations"],
    ["rigLargeMovement", "largeSkeleton", "largeAnimations"],
  ] as const;
  for (const [file, skeletonKey, animationsKey] of libraries) {
    const created = await importRig(file);
    for (const animation of created.filter((asset) => asset.header.type === "Animation")) {
      const payload = normalizeAnimationPayload(animation.header.payload);
      if (payload.skeletonGuid !== kaykit[skeletonKey]) {
        throw new Error(`FeatureTest KayKit ${file} clip "${payload.clipName}" is not on its rig's Skeleton.`);
      }
      kaykit[animationsKey][payload.clipName] = animation.header.guid;
    }
  }
}

/** The Velociraptor FBX is about 12 units long: imported at this scale it is a 1.8 m raptor (180 units). */
const VELOCIRAPTOR_IMPORT_SCALE = 0.15 * UNITS_PER_METRE;

const VELOCIRAPTOR_FILE = QUATERNIUS_VELOCIRAPTOR_PATH.slice(QUATERNIUS_VELOCIRAPTOR_PATH.lastIndexOf("/") + 1);

async function convertVelociraptor({ host }: FeatureTestContext): Promise<Uint8Array> {
  return host.convertFbx({ name: VELOCIRAPTOR_FILE, bytes: await host.loadBytes(QUATERNIUS_VELOCIRAPTOR_PATH) });
}

/**
 * The Quaternius Velociraptor, imported from FBX as the Content Browser imports it: converted to GLB, then a Model with
 * its own Skeleton and an Animation per clip, keyed by the clip's name after its last `_` (`Run`, `Idle`, ...).
 */
async function importVelociraptor(ctx: FeatureTestContext, glb: Uint8Array): Promise<void> {
  const created = await ctx.importFile(CHARACTERS, VELOCIRAPTOR_FILE.replace(/\.fbx$/i, ".glb"), glb, { modelImportScale: VELOCIRAPTOR_IMPORT_SCALE });
  const model = single(created, "Model");
  const skeleton = normalizeModelPayload(model.header.payload).skeletonGuid;
  if (!skeleton) throw new Error("FeatureTest Velociraptor imported without a Skeleton.");
  const raptor = ctx.assets.velociraptor;
  raptor.model = model.header.guid;
  raptor.skeleton = skeleton;
  for (const animation of created.filter((asset) => asset.header.type === "Animation")) {
    const clipName = normalizeAnimationPayload(animation.header.payload).clipName;
    raptor.animations[clipName.slice(clipName.lastIndexOf("_") + 1)] = animation.header.guid;
  }
}

function single<T extends { header: { type: string } }>(created: readonly T[], type: string): T {
  const found = created.find((asset) => asset.header.type === type);
  if (!found) throw new Error(`FeatureTest import did not create a ${type}.`);
  return found;
}

/** Basic 3D already imported the Mannequin; FeatureTest reuses it instead of importing again. */
function recordMannequin(ctx: FeatureTestContext): void {
  const inFolder = ctx.registry
    .list()
    .filter((asset) => asset.rootId === "project" && asset.path.startsWith(`assets/${MANNEQUIN_ASSET_FOLDER}/`));
  const model = inFolder.find((asset) => asset.header.type === "Model");
  const skeleton = inFolder.find((asset) => asset.header.type === "Skeleton");
  const graph = inFolder.find((asset) => asset.header.type === "AnimationGraph3D");
  const classAsset = ctx.registry.getByPath(`assets/${MANNEQUIN_CLASS_FILE}`);
  if (!model || !skeleton || !graph || !classAsset) {
    throw new Error("FeatureTest needs the Basic 3D Mannequin scaffold first.");
  }
  const animations: Record<string, string> = {};
  for (const animation of inFolder.filter((asset) => asset.header.type === "Animation")) {
    animations[normalizeAnimationPayload(animation.header.payload).clipName] = animation.header.guid;
  }
  Object.assign(ctx.assets.mannequin, {
    modelGuid: model.header.guid,
    skeletonGuid: skeleton.header.guid,
    animations,
    idleGraphGuid: graph.header.guid,
    classId: MANNEQUIN_CLASS_ID,
    classPath: classAsset.path,
    actorId: MANNEQUIN_ACTOR_ID,
  });
}
