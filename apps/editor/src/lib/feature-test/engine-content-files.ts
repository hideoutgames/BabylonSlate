/**
 * Repository `engine-content/` files the FeatureTest starter imports. Node-free so the Vite copy plugin and the
 * browser scaffold share one list. Every project also has these fonts as built-in Engine Content
 * (`ENGINE_BUILT_IN_FONTS` in `@haptic/assets`); Feature Test imports its own copies to cover Font import.
 */

/** Curated Kenney Holiday Pack models (CC0). Each one references `Textures/colormap.png`. */
export const FEATURE_TEST_HOLIDAY_MODELS = [
  "cabin-door-rotate",
  "cabin-doorway",
  "hanukkah-menorah-candles",
  "lantern",
  "present-a-cube",
  "rocks-medium",
  "snow-pile",
  "snowman",
  "train-locomotive",
  "tree-snow-a",
] as const;

export type FeatureTestHolidayModel = (typeof FEATURE_TEST_HOLIDAY_MODELS)[number];

const HOLIDAY_PACK_DIR = "engine-content/kenney-assets/Holiday Pack";
export const HOLIDAY_COLORMAP_PATH = `${HOLIDAY_PACK_DIR}/Textures/colormap.png`;
/** Onest (SIL OFL 1.1); `OFL.txt` ships beside it. */
export const ONEST_FONT_PATH = "engine-content/fonts/Onest/Onest-Latin-Variable.woff2";
/**
 * Onest's MSDF atlas (msdf-bmfont JSON naming its PNG page), made from the font by Haptic's own generator with the
 * default options at weight 400 (`Source.txt`).
 */
export const ONEST_MSDF_JSON_PATH = "engine-content/fonts/Onest/Onest-msdf.json";
export const ONEST_MSDF_PNG_PATH = "engine-content/fonts/Onest/Onest-msdf.png";
const ONEST_LICENSE_PATH = "engine-content/fonts/Onest/OFL.txt";

/**
 * Ark Pixel Font (SIL OFL 1.1), Latin flavor with every character, built from source at 10 and 12 px
 * (`Source.txt`); `OFL.txt` ships beside it. Feature Test imports the first as `FT_ArkPixel`.
 */
export const ARK_PIXEL_FONTS = [
  { name: "Ark Pixel 12px Proportional", path: "engine-content/fonts/ArkPixel/ark-pixel-12px-proportional-latin.woff2", pixelSize: 12 },
  { name: "Ark Pixel 12px Monospaced", path: "engine-content/fonts/ArkPixel/ark-pixel-12px-monospaced-latin.woff2", pixelSize: 12 },
  { name: "Ark Pixel 10px Proportional", path: "engine-content/fonts/ArkPixel/ark-pixel-10px-proportional-latin.woff2", pixelSize: 10 },
  { name: "Ark Pixel 10px Monospaced", path: "engine-content/fonts/ArkPixel/ark-pixel-10px-monospaced-latin.woff2", pixelSize: 10 },
] as const;
const ARK_PIXEL_LICENSE_PATH = "engine-content/fonts/ArkPixel/OFL.txt";
export const SKYBOX_NET_PATH = "engine-content/skybox/cubemap_layout.png";

/** Kenney Platformer Pack Redux tilesheet: 13 × 12 tiles of 128 px (CC0). */
export const PLATFORMER_TILESHEET_PATH = "engine-content/kenney-assets/Platformer/tiles.png";
export const PLATFORMER_TILE_PX = 128;

/** Kenney toon robot animation frames, 96 × 128 px each (CC0). The idle frame is also the Basic 2D starter's Sprite. */
export const ROBOT_FRAMES = [
  "idle",
  "jump",
  "fall",
  "walk0",
  "walk1",
  "walk2",
  "walk3",
  "walk4",
  "walk5",
  "walk6",
  "walk7",
] as const;

export type RobotFrame = (typeof ROBOT_FRAMES)[number];

export function robotFramePath(frame: RobotFrame): string {
  return `engine-content/kenney-assets/Platformer/Robot/robot_${frame}.png`;
}

export function holidayModelPath(stem: FeatureTestHolidayModel): string {
  return `${HOLIDAY_PACK_DIR}/${stem}.glb`;
}

/**
 * KayKit skinned characters and rig animation libraries (CC0, `License.txt` and `Source.txt` beside them): Knight and
 * Rogue Hooded share the Rig_Medium rig and its libraries; Mannequin Large is on Rig_Large. Textures are embedded.
 */
const KAYKIT_ADVENTURERS_DIR = "engine-content/kaykit-assets/Adventurers";
const KAYKIT_ANIMATIONS_DIR = "engine-content/kaykit-assets/Character Animations";
export const KAYKIT_FILES = {
  knight: `${KAYKIT_ADVENTURERS_DIR}/Knight.glb`,
  rogueHooded: `${KAYKIT_ADVENTURERS_DIR}/Rogue_Hooded.glb`,
  rigMediumGeneral: `${KAYKIT_ADVENTURERS_DIR}/Rig_Medium_General.glb`,
  rigMediumMovement: `${KAYKIT_ADVENTURERS_DIR}/Rig_Medium_MovementBasic.glb`,
  mannequinLarge: `${KAYKIT_ANIMATIONS_DIR}/Mannequin_Large.glb`,
  rigLargeMovement: `${KAYKIT_ANIMATIONS_DIR}/Rig_Large_MovementBasic.glb`,
} as const;

export type KayKitFile = keyof typeof KAYKIT_FILES;

/**
 * Quaternius Velociraptor (CC0, `License.txt` and `Source.txt` beside it): a skinned binary FBX with its clips, which
 * the starter imports through FBX conversion as the Content Browser does.
 */
export const QUATERNIUS_VELOCIRAPTOR_PATH = "engine-content/quaternius-assets/Dinosaurs/Velociraptor.fbx";

/** Required repository files that the editor build must publish. */
export const FEATURE_TEST_ENGINE_CONTENT: readonly string[] = [
  ...FEATURE_TEST_HOLIDAY_MODELS.map(holidayModelPath),
  HOLIDAY_COLORMAP_PATH,
  PLATFORMER_TILESHEET_PATH,
  ...ROBOT_FRAMES.map(robotFramePath),
  ONEST_FONT_PATH,
  ONEST_MSDF_JSON_PATH,
  ONEST_MSDF_PNG_PATH,
  ONEST_LICENSE_PATH,
  ...ARK_PIXEL_FONTS.map((font) => font.path),
  ARK_PIXEL_LICENSE_PATH,
  SKYBOX_NET_PATH,
  ...Object.values(KAYKIT_FILES),
  QUATERNIUS_VELOCIRAPTOR_PATH,
];

/**
 * Optional CC0 media slots (the repository ships Kenney sounds for the audio
 * slots and no LUT). A missing slot leaves the matching feature authored but
 * silent or ungraded. Each slot lists accepted file names in priority order.
 */
export const FEATURE_TEST_OPTIONAL_SLOTS = {
  /** Looping sound for spatial Audio Components. */
  loopAudio: [
    "engine-content/feature-test/audio/FT_Loop.ogg",
    "engine-content/feature-test/audio/FT_Loop.wav",
    "engine-content/feature-test/audio/FT_Loop.mp3",
  ],
  /** Short one-shot sound for UI and gameplay cues. */
  oneShotAudio: [
    "engine-content/feature-test/audio/FT_OneShot.ogg",
    "engine-content/feature-test/audio/FT_OneShot.wav",
    "engine-content/feature-test/audio/FT_OneShot.mp3",
  ],
  /** Color grading LUT strip: width = size × size, height = size (for example 256 × 16). */
  colorGradingLut: ["engine-content/feature-test/lut/FT_Grade_lut.png"],
} as const satisfies Record<string, readonly string[]>;

/** Published list of optional files present at build time (written by the copy plugin). */
export const FEATURE_TEST_SLOTS_MANIFEST = "engine-content/feature-test/slots.json";
