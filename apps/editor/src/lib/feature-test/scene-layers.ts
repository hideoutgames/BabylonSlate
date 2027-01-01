import {
  createActor,
  createDefaultSceneLayer,
  placedActorClassId,
  createTimelineClip,
  OVERLAY_SURFACE_SIZE,
  customEasingCurve,
  renderTransformOf,
  text2DCustomAppearMode,
  type AxisBinding,
  type PainterCommand,
  type SceneLayerSpawnEntry,
  type SerializedActor,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedSceneLayer,
  type SerializedTransform,
  OVERLAY_BUTTON_MATERIAL_KEYS,
  OVERLAY_BUTTON_STATES,
  type OverlayButtonState,
} from "@haptic/core";
import {
  engineScriptApiFor, RICH_TEXT_2D_APPEAR_MODE_CLASS_ID, RICH_TEXT_2D_DECORATOR_CLASS_ID, RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID,
  RICH_TEXT_2D_LETTER_CLASS_ID, RICH_TEXT_DECORATE_FUNCTION, RICH_TEXT_GET_KEYS_FUNCTION, RICH_TEXT_GET_TAG_FUNCTION,
  type EngineOverridableFunction, type EngineScriptFunction,
} from "@haptic/object-model";
import { ENGINE_FONT_ARK_PIXEL_10_MONOSPACED_GUID } from "@haptic/assets";
import { OWNED_COMPONENT_GET_NODE_ID, ownedGetNodeProperties } from "@haptic/scripting-nodes";
import {
  comp,
  requireRef,
  SCENE_SAVE_ORDER,
  tf,
  type FeatureTestClassRef,
  type FeatureTestContext,
} from "./context";
import { classGraph, fnGraph, gChain, getVar, gExec, gNode, gWire, printString, setVar, varMember, type GraphNode } from "./graph";
import { FEATURE_TEST_MATERIAL_NAMES, featureTestMaterialAssetGuid } from "./materials";
import { FEATURE_TEST_FRAME_METER_FORMULA, FEATURE_TEST_FRAME_METER_RATE } from "./physics";
import { defaultActorWrapperCall, defaultActorWrapperGet, ownedActorProbeScript } from "./scene-scripts";
import { FEATURE_TEST_EASING_CURVE_CLASS, featureTestCameraShakes } from "./scripting";
import { withFeatureTestHudPulse } from "./timeline";
import { FEATURE_TEST_TWO_D_SCENE_NAME } from "./two-d";

/** The Entry ID of the Project Settings Scene Layer post-processing pass the HUD layers share. */
export const FEATURE_TEST_SCENE_LAYER_POST_PROCESS_ENTRY_ID = "ft-scene-layer-post-grade";

/** Folder under `assets/FeatureTest/` for the Scene Layers and their SceneLayerActor Classes. */
const FEATURE_TEST_SCENE_LAYERS_FOLDER = "SceneLayers";

/** Asset names (Classes are `FT_UI*`, so their class ids never collide with other areas). */
const FEATURE_TEST_SCENE_LAYER_NAMES = {
  /** Every 2D overlay widget, spawned over the main scene at z-order 10. */
  hud: "FT_HUD",
  /** Small physics-enabled layer (own 2D world), spawned over the main scene at z-order 5. */
  overlayPhysics: "FT_OverlayPhysics",
  /** A Desired canvas at True Pixel Size, its top right in the screen's, spawned over the main scene at z-order 15. */
  badge: "FT_Badge",
  /** The Multiply showcase over `FT_2D` at z-order 10, where Scene Layer post-processing runs, so it darkens by grey. */
  layerGrade: "FT_LayerGrade",
  listItem: "FT_UIListItem",
  gridItem: "FT_UIGridItem",
  cardA: "FT_UICardA",
  cardB: "FT_UICardB",
  switcher: "FT_UICardSwitcher",
  clickButton: "FT_UIClickButton",
  /** A 2D Text Input that Begin Editing opens when it is activated and End Editing confirms once it is full. */
  textField: "FT_UITextField",
  pitCounter: "FT_UIPitCounter",
  cameraRig: "FT_UICameraRig",
  /** A Progress Bar Event Tick sweeps from Delta Seconds, as `FT_PhysTickMeter` sweeps its glow. */
  frameMeter: "FT_UIFrameMeter",
  /** An Overlay Box at Opacity 0.5 whose Begin Play fades it there from 1 with Tween 2D Opacity: its content fades with it. */
  fader: "FT_UIFader",
  /** Rich Text 2D Appear Mode: each letter's Opacity and Tint follow its reveal Alpha. */
  richTextMode: "FT_RichTextRiseMode",
  /** Rich Text 2D Letter Effect: tilts the letters inside its `[fx]` tag by the tag's own `tilt` keyword. */
  richTextEffect: "FT_RichTextTiltEffect",
  /** Rich Text 2D Decorator: its `[hint=<color> size=<n>]…[/hint]` tag colours and sizes what it wraps. */
  richTextDecorator: "FT_RichTextHintTag",
  /** The HUD's rich text: notes when its reveal finishes (Event On Appear Finished). */
  richTextLabel: "FT_UIRichText",
  /** A framed card with a header and a 2D Named Slot "Content", placed twice in FT_HUD with different content in the slot. */
  slotCard: "FT_UISlotCard",
} as const;

/**
 * Workload knobs. Virtualized containers only realize visible rows plus
 * overscan (about 10 list rows and 24 grid cells), so the item counts change
 * scroll range rather than per-frame cost.
 */
const FEATURE_TEST_SCENE_LAYER_KNOBS = {
  listItemCount: 10_000,
  gridItemCount: 400,
  scrollRows: 10,
  overlayPhysicsBoxes: 8,
  /** Seconds between Card Switcher swaps. */
  switchIntervalSeconds: 2.5,
  /** The Painter canvas's texels per layer pixel: 192 × 120 px at 1.07 keep its 205 × 128 texels. */
  painterPixelsPerUnit: 1.07,
  hudZOrder: 10,
  badgeZOrder: 15,
  layerGradeZOrder: 10,
  overlayPhysicsZOrder: 5,
  /** Seconds each FT_UICameraRig tween takes. */
  cameraTweenSeconds: 1.5,
} as const;

const NAMES = FEATURE_TEST_SCENE_LAYER_NAMES;
const KNOBS = FEATURE_TEST_SCENE_LAYER_KNOBS;
const FOLDER = FEATURE_TEST_SCENE_LAYERS_FOLDER;

/**
 * Layer units are design pixels: FT_HUD is laid out for the default Fullscreen canvas, the project's
 * 1920 × 1080 Custom Resolution (x −960..960, y −540..540). Positions, sizes, paddings, margins, gaps and offsets are
 * all pixels, as 2D Text sizes and wrap boxes are; a scale-sized visual's scale multiplies its 100-pixel square
 * (`OVERLAY_SURFACE_SIZE`).
 * Everything sits at Z-Order 0: a background draws beneath what comes after it
 * in the Outliner and beneath its own children and later components.
 */

const LIST = { width: 246, height: 102, itemHeight: 20.4, gap: 3.6, overscan: 2 } as const;
const GRID = { width: 246, height: 96, item: 36, gap: 4.8, overscan: 1 } as const;
const CARD = { width: 168, height: 51 } as const;
const BUTTON = { width: 156, height: 42 } as const;
const FADER_SIZE = { width: 240, height: 120 } as const;
const FADER_POSITION: [number, number] = [0, -60];

/** Guids and Classes the layers are written from. */
interface LayerRefs {
  font: string;
  /** Ark Pixel 12px Proportional, a pixel Font. */
  pixelFont: string;
  textMaterial: string;
  overlayMaterial: string;
  /** Multiply: the User Interface stain (`FT_MatUiMultiply`) and the Text ink (`FT_MatTextMultiply`). */
  multiplyMaterial: string;
  textMultiplyMaterial: string;
  /** The User Interface showcase Materials, and the Instance the Progress Bar's track draws. */
  uiMaterials: Record<"roundedPanel" | "roundedPanelInstance" | "healthBar" | "cooldown", string>;
  /** A solid colour Material Instance per 2D Button state. */
  buttonStates: Record<OverlayButtonState, string>;
  /** The post-process grade, which the Texture Icon's Post-Processing Panel names, switched off. */
  postProcessMaterial: string;
  panelTexture: string;
  /** The optional one-shot Audio asset, which the rich text's reveal plays. */
  sound: string | null;
  /** Class ids of the custom Appear Mode and Letter Effect the rich text uses, and the rich text's own Class. */
  richText: { mode: string; effect: string; label: PlacedClass };
  icons: Record<"camera" | "audio" | "particles" | "point_light" | "spot_light" | "navmesh" | "default", string>;
  classes: Record<"listItem" | "gridItem" | "cardA" | "cardB" | "switcher" | "clickButton" | "textField" | "pitCounter" | "cameraRig" | "frameMeter" | "fader" | "slotCard", PlacedClass>;
  /** FT_Timeline and its FT_HudPulse clip asset, which FT_HUD's script plays. */
  timeline: { timeline: string; hudPulse: string };
}

/** A Class plus the prefab components its layer instances copy. */
interface PlacedClass {
  ref: FeatureTestClassRef;
  components: SerializedComponent[];
}

const layerGuidsByContext = new WeakMap<FeatureTestContext, { hud: string; overlayPhysics: string; badge: string; layerGrade: string }>();
const layerClassesByContext = new WeakMap<FeatureTestContext, { clickButton: FeatureTestClassRef; cardA: FeatureTestClassRef; overlayMaterial: string; font: string }>();

/** The Scene Layer Actor Classes and assets the Layer Components zone shows (`layer-components.ts`). */
export function featureTestSceneLayerClasses(ctx: FeatureTestContext): { clickButton: FeatureTestClassRef; cardA: FeatureTestClassRef; overlayMaterial: string; font: string } {
  const classes = layerClassesByContext.get(ctx);
  if (!classes) throw new Error("FeatureTest Scene Layers were not built before the Layer Components zone.");
  return classes;
}

/**
 * SceneLayerActor Classes (list and grid items, two switchable cards, a click
 * counter button) and a SceneLayerActorSwitcher Class, then the `FT_HUD` layer
 * with every 2D overlay widget and the physics-enabled `FT_OverlayPhysics`
 * layer. Also binds the 2D Joystick to the Basic 3D Move axis (touch rows)
 * and routes focus activation to the Confirm action.
 */
export async function buildFeatureTestSceneLayers(ctx: FeatureTestContext): Promise<void> {
  const font = requireRef(ctx.assets.fonts.onest, "the Onest Font");
  const overlayMaterial = requireRef(ctx.assets.materials.overlayUnlit, "the overlay unlit Material");
  const icon = (stem: keyof LayerRefs["icons"]) => requireRef(ctx.assets.textures.ui[stem], `the ui_${stem} Texture`);
  const base = {
    font,
    pixelFont: requireRef(ctx.assets.fonts.arkPixel, "the Ark Pixel Font"),
    textMaterial: featureTestMaterialAssetGuid(ctx, "Material", FEATURE_TEST_MATERIAL_NAMES.text),
    overlayMaterial,
    multiplyMaterial: featureTestMaterialAssetGuid(ctx, "Material", FEATURE_TEST_MATERIAL_NAMES.uiMultiply),
    textMultiplyMaterial: featureTestMaterialAssetGuid(ctx, "Material", FEATURE_TEST_MATERIAL_NAMES.textMultiply),
    uiMaterials: {
      roundedPanel: featureTestMaterialAssetGuid(ctx, "Material", FEATURE_TEST_MATERIAL_NAMES.uiRoundedPanel),
      roundedPanelInstance: featureTestMaterialAssetGuid(ctx, "MaterialInstance", FEATURE_TEST_MATERIAL_NAMES.uiRoundedPanelInstance),
      healthBar: featureTestMaterialAssetGuid(ctx, "Material", FEATURE_TEST_MATERIAL_NAMES.uiHealthBar),
      cooldown: featureTestMaterialAssetGuid(ctx, "Material", FEATURE_TEST_MATERIAL_NAMES.uiCooldown),
    },
    buttonStates: {
      normal: featureTestMaterialAssetGuid(ctx, "MaterialInstance", FEATURE_TEST_MATERIAL_NAMES.uiButtonNormal),
      hovered: featureTestMaterialAssetGuid(ctx, "MaterialInstance", FEATURE_TEST_MATERIAL_NAMES.uiButtonHovered),
      pressed: featureTestMaterialAssetGuid(ctx, "MaterialInstance", FEATURE_TEST_MATERIAL_NAMES.uiButtonPressed),
      disabled: featureTestMaterialAssetGuid(ctx, "MaterialInstance", FEATURE_TEST_MATERIAL_NAMES.uiButtonDisabled),
      focused: featureTestMaterialAssetGuid(ctx, "MaterialInstance", FEATURE_TEST_MATERIAL_NAMES.uiButtonFocused),
    },
    postProcessMaterial: requireRef(ctx.assets.materials.postProcess, "the post-process Material"),
    panelTexture: requireRef(ctx.assets.textures.colormapPixelArt, "the pixel art colormap Texture"),
    sound: ctx.assets.audio.oneShot,
    icons: {
      camera: icon("camera"),
      audio: icon("audio"),
      particles: icon("particles"),
      point_light: icon("point_light"),
      spot_light: icon("spot_light"),
      navmesh: icon("navmesh"),
      default: icon("default"),
    },
  };

  // Card A is listed by Class alone, so it keeps the default Emphasis; Card B's entry starts it at its own value.
  const cardA = await saveCard(ctx, base, NAMES.cardA, "Card A", [0.3, 0.55, 1, 0.95], CARD_EMPHASIS.default);
  const cardB = await saveCard(ctx, base, NAMES.cardB, "Card B", [1, 0.55, 0.25, 0.95], CARD_EMPHASIS.cardB);
  const refs: LayerRefs = {
    ...base,
    classes: {
      listItem: await saveListItem(ctx, base),
      gridItem: await saveGridItem(ctx, base),
      cardA,
      cardB,
      switcher: await saveSwitcher(ctx, base),
      clickButton: await saveClickButton(ctx, base),
      textField: await saveTextField(ctx),
      pitCounter: await savePitCounter(ctx, base),
      cameraRig: await saveCameraRig(ctx),
      frameMeter: await saveFrameMeter(ctx, base),
      fader: await saveFader(ctx),
      slotCard: await saveSlotCard(ctx, base),
    },
    timeline: { timeline: requireRef(ctx.assets.timeline, "FT_Timeline"), hudPulse: requireRef(ctx.assets.hudPulse, "FT_HudPulse") },
    richText: await saveRichTextClasses(ctx, base),
  };

  const hud = await ctx.addSceneDocument({
    kind: "scene-layer",
    folder: FOLDER,
    name: NAMES.hud,
    content: hudLayer(refs),
    order: SCENE_SAVE_ORDER.sceneLayer,
  });
  const overlayPhysics = await ctx.addSceneDocument({
    kind: "scene-layer",
    folder: FOLDER,
    name: NAMES.overlayPhysics,
    content: overlayPhysicsLayer(refs),
    order: SCENE_SAVE_ORDER.sceneLayer,
  });
  const badge = await ctx.addSceneDocument({
    kind: "scene-layer",
    folder: FOLDER,
    name: NAMES.badge,
    content: badgeLayer(refs),
    order: SCENE_SAVE_ORDER.sceneLayer,
  });
  const gradeLayer = await ctx.addSceneDocument({
    kind: "scene-layer",
    folder: FOLDER,
    name: NAMES.layerGrade,
    content: layerGradeLayer(refs),
    order: SCENE_SAVE_ORDER.sceneLayer,
  });
  layerGuidsByContext.set(ctx, { hud: hud.guid, overlayPhysics: overlayPhysics.guid, badge: badge.guid, layerGrade: gradeLayer.guid });
  layerClassesByContext.set(ctx, { clickButton: refs.classes.clickButton.ref, cardA: refs.classes.cardA.ref, overlayMaterial, font });

  await bindJoystickToMove(ctx);
  const confirm = ctx.registry
    .list()
    .find((asset) => asset.rootId === "project" && asset.header.type === "InputAction" && asset.header.name === "Confirm");
  const activateInputGuid = requireRef(confirm?.header.guid, "the Basic 3D Confirm Input Action");
  // Scene Layer post-processing: authored but off. Main is the performance benchmark, and an enabled pass adds a
  // full-screen target, copy, pass and blend per frame (every layer drawn into one target the pass grades before it is
  // blended over the world). Switched on, it is a slight desaturation without the vignette, which would fade the HUD's
  // edges. See the Feature Test reference's Known gaps for how to turn it on.
  const layerGrade = requireRef(ctx.assets.materials.postProcess, "the post-process Material");
  // Enter / Face Button Right activate HUD focus; Space stays Jump.
  ctx.patchSettings((settings) => ({
    ...settings,
    focusNavigation: { ...settings.focusNavigation, enabled: true, activateInputGuid, wrap: true },
    sceneLayerPostProcessStack: [{
      id: FEATURE_TEST_SCENE_LAYER_POST_PROCESS_ENTRY_ID, materialGuid: layerGrade, enabled: false,
      parameters: { Desaturation: { kind: "float", value: 0.15 }, Vignette: { kind: "float", value: 0 } },
    }],
  }));
}

/**
 * Spawn `FT_OverlayPhysics` (z 5), `FT_HUD` (z 10) and `FT_Badge` (z 15) over the main scene, and the post-processed
 * `FT_LayerGrade` (z 10) over `FT_2D`, so its target, passes and blit stay out of the main scene's workload.
 */
export async function placeFeatureTestSceneLayers(ctx: FeatureTestContext): Promise<void> {
  const guids = layerGuidsByContext.get(ctx);
  if (!guids) throw new Error("FeatureTest Scene Layers were not built before placement.");
  const spawn = (settings: { sceneLayers: SceneLayerSpawnEntry[] }, entries: SceneLayerSpawnEntry[]) => {
    settings.sceneLayers = [
      ...settings.sceneLayers.filter((entry) => !entries.some((next) => next.assetGuid === entry.assetGuid)),
      ...entries,
    ];
  };
  spawn(ctx.mainScene.settings, [
    { assetGuid: guids.overlayPhysics, zOrder: KNOBS.overlayPhysicsZOrder, enabled: true },
    { assetGuid: guids.hud, zOrder: KNOBS.hudZOrder, enabled: true },
    { assetGuid: guids.badge, zOrder: KNOBS.badgeZOrder, enabled: true },
  ]);
  const twoD = ctx.sceneDocuments.find((entry) => entry.kind === "scene" && entry.content.name === FEATURE_TEST_TWO_D_SCENE_NAME);
  if (!twoD || !("viewportMode" in twoD.content)) throw new Error(`FeatureTest Scene Layers need the ${FEATURE_TEST_TWO_D_SCENE_NAME} scene.`);
  spawn(twoD.content.settings, [{ assetGuid: guids.layerGrade, zOrder: KNOBS.layerGradeZOrder, enabled: true }]);
}

// ---------------------------------------------------------------------------
// FT_HUD

type Rgba = [number, number, number, number];

/**
 * Every overlay widget, kept to the screen edges so the 3D view stays
 * visible: title bar on top, form controls on the left with the User Interface
 * Material showcase under them, containers on the right, a widget row and a
 * Class row at the bottom, joystick and painter in the bottom corners.
 */
function hudLayer(refs: LayerRefs): SerializedSceneLayer {
  const layer: SerializedSceneLayer = { ...createDefaultSceneLayer(), name: NAMES.hud };
  // The HUD and its Scene Layer Script stay live while `ft_system pause` pauses the game.
  layer.settings.tickOnPause = true;
  layer.folders = [
    { id: "ft-ui-folder-header", name: "Header", parentFolderId: null },
    { id: "ft-ui-folder-forms", name: "Form Controls", parentFolderId: null },
    { id: "ft-ui-folder-containers", name: "Containers", parentFolderId: null },
    { id: "ft-ui-folder-widgets", name: "Widget Row", parentFolderId: null },
    { id: "ft-ui-folder-classes", name: "Class Row", parentFolderId: null },
    { id: "ft-ui-folder-input", name: "Joystick and Painter", parentFolderId: null },
    { id: "ft-ui-folder-multiply", name: "Multiply", parentFolderId: null },
    { id: "ft-ui-folder-ui-materials", name: "User Interface Materials", parentFolderId: null },
    { id: "ft-ui-folder-button-states", name: "Button States", parentFolderId: null },
    { id: "ft-ui-folder-slots", name: "Slots", parentFolderId: null },
    { id: "ft-ui-folder-clipping", name: "Clipping", parentFolderId: null },
    { id: "ft-ui-folder-layout-boxes", name: "Layout Boxes", parentFolderId: null },
    { id: "ft-ui-folder-opacity", name: "Inherited Opacity", parentFolderId: null },
    { id: "ft-ui-folder-named-slots", name: "Named Slots", parentFolderId: null },
  ];
  const add = (actor: SerializedActor) => addLayerActor(layer, actor);
  addHeader(refs, add);
  addForms(refs, add);
  addContainers(refs, add);
  addWidgetRow(refs, add);
  addClassRow(refs, add);
  addJoystickAndPainter(add);
  addMultiply(refs, add, "ft-ui-multiply", "Multiply", [-490, -240], "ft-ui-folder-multiply");
  addUserInterfaceMaterials(refs, add);
  addButtonStates(refs, add);
  addSlots(refs, add);
  addClipping(refs, add);
  addLayoutBoxes(refs, add);
  addNamedSlots(refs, add);
  addInheritedOpacity(refs, add);
  // The SceneLayerScript of every FT_HUD instance probes its own title.
  const title = layer.actors.find((actor) => actor.id === "ft-ui-title");
  if (!title) throw new Error("FT_HUD has no title for its Scene Layer Script.");
  // Scene Layers keep Timeline Clips too; each FT_HUD instance plays its own Reveal.
  const reveal = createTimelineClip("ft-timeline-clip-hud-reveal", "Reveal");
  layer.timelineClips = [reveal];
  const joystick = layer.actors.find((actor) => actor.id === "ft-ui-joystick");
  if (!joystick) throw new Error("FT_HUD has no joystick for its Scene Layer Script.");
  layer.script = withTitleWrapperProbe(withJoystickVectorReport(withScalabilityReport(
    withFeatureTestHudPulse(ownedActorProbeScript("FT_HUD", title, { clip: reveal }), refs.timeline, "report", "get-component"),
  ), joystick), title);
  return layer;
}

/** The line FT_HUD's Scene Layer Script prints once Get Text read back what Set Text wrote (the gate requires it). */
const FEATURE_TEST_HUD_TITLE_LINE = "FT_HUD script set its title through its 2D Text Actor and read it back";

/**
 * After the HUD pulse: Set Text and Get Text called straight on the title's Get <Title> reference (a 2D Text Actor),
 * without Get Component, and an assert that the text reads back. It writes the title it already shows, so the HUD
 * looks the same.
 */
function withTitleWrapperProbe(graph: SerializedGraph, title: SerializedActor): SerializedGraph {
  const text = title.components.find((component) => component.classId === "2DTextComponent")?.properties.text;
  if (title.classId !== "2DTextActor" || typeof text !== "string") throw new Error("FT_HUD's title is no 2D Text Actor.");
  const y = 3400;
  return {
    ...graph,
    nodes: [
      ...graph.nodes,
      defaultActorWrapperCall("title-set", 1300, y, "2DTextActor", "Set Text", { "default:text": text }),
      defaultActorWrapperGet("title-get", 1560, y + 180, "2DTextActor", "text"),
      gNode("title-assert", "debug.assertEqual", 1560, y, {
        "default:expected": text, "default:message": "Set Text on FT_HUD's 2D Text Actor did not reach its 2D Text",
      }),
      printString("title-heard", 1820, y, FEATURE_TEST_HUD_TITLE_LINE),
    ],
    edges: [
      ...graph.edges,
      // Set Text is a Call: its exec pins are `exec` and `then`.
      gWire("pulse-report", "execOut", "title-set", "exec"),
      gWire("title-set", "then", "title-assert", "execIn"),
      gExec("title-assert", "title-heard"),
      gWire("get-actor", "actor", "title-set", "target"),
      gWire("get-actor", "actor", "title-get", "target"),
      gWire("title-get", "value", "title-assert", "actual"),
    ],
  };
}

/**
 * Event Tick reads the joystick's Movement Vector 2D (the stick as a 2D Input Axis reports it) and, while the stick
 * is pushed, prints it under one key, so the line follows the stick and clears soon after release.
 */
function withJoystickVectorReport(graph: SerializedGraph, joystick: SerializedActor): SerializedGraph {
  const stick = joystick.components.find((component) => component.classId === "2DJoystickComponent");
  const variable = engineScriptApiFor("2DJoystickComponent")?.variables?.find((entry) => entry.propertyKey === "movementVector2D");
  if (!stick || !variable) throw new Error("FT_HUD's joystick has no Movement Vector 2D.");
  const y = 2800;
  return {
    ...graph,
    nodes: [
      ...graph.nodes,
      gNode("stick-tick", "flow.event.tick", 0, y),
      gNode("stick-component", OWNED_COMPONENT_GET_NODE_ID, 0, y + 180, ownedGetNodeProperties({
        actorId: joystick.id, actorName: joystick.name, actorClassId: joystick.classId ?? "SceneLayerActor",
        componentId: stick.id, componentName: stick.name || "2D Joystick", componentClassId: stick.classId,
      })),
      gNode("stick-vector", "variables.get", 260, y + 180, {
        variableName: variable.name,
        variableId: `engine:2DJoystickComponent:var:${variable.propertyKey}`,
        scope: "member",
        typeId: variable.typeId,
        classId: "2DJoystickComponent",
        propertyKey: variable.propertyKey,
        getOnly: true,
      }),
      gNode("stick-length", "vector.length2", 520, y + 180),
      gNode("stick-pushed", "math.greater", 780, y + 180, { "default:b": 0 }),
      gNode("stick-branch", "flow.branch", 1040, y),
      gNode("stick-axes", "vector.break2", 520, y + 360),
      gNode("stick-text", "string.format", 1040, y + 360, { "default:format": "FT_HUD joystick Movement Vector 2D ({x}, {y})" }),
      gNode("stick-print", "debug.printString", 1300, y, { "default:key": "ft-hud-joystick", "default:duration": 0.25 }),
    ],
    edges: [
      ...graph.edges,
      gWire("stick-tick", "execOut", "stick-branch", "execIn"),
      gWire("stick-branch", "true", "stick-print", "execIn"),
      gWire("stick-component", "component", "stick-vector", "target"),
      gWire("stick-vector", "value", "stick-length", "v"),
      gWire("stick-length", "out", "stick-pushed", "a"),
      gWire("stick-pushed", "out", "stick-branch", "condition"),
      gWire("stick-vector", "value", "stick-axes", "in"),
      gWire("stick-axes", "x", "stick-text", "arg:x"),
      gWire("stick-axes", "y", "stick-text", "arg:y"),
      gWire("stick-text", "out", "stick-print", "inString"),
    ],
  };
}

/**
 * Event On Scalability Changed on the Scene Layer itself: each FT_HUD prints the
 * status of the renderer's answer to a quality request, such as `ft_cel` or
 * `quality low`.
 */
function withScalabilityReport(graph: SerializedGraph): SerializedGraph {
  const y = 2400;
  return {
    ...graph,
    nodes: [
      ...graph.nodes,
      gNode("scalability-changed", "flow.event.scalabilityChanged", 0, y),
      gNode("scalability-result", "struct.break", 260, y + 180, {
        structGuid: "engine:ScalabilitySnapshot", fields: [{ name: "result", typeId: "struct", typeClassId: "engine:ScalabilityResult" }],
      }),
      gNode("scalability-status", "struct.break", 520, y + 180, {
        structGuid: "engine:ScalabilityResult", fields: [{ name: "status", typeId: "enum", typeClassId: "engine:ScalabilityStatus" }],
      }),
      gNode("scalability-status-text", "enum.toString", 780, y + 180, { enumGuid: "engine:ScalabilityStatus" }),
      gNode("scalability-text", "string.format", 1040, y + 180, { "default:format": "FT_HUD heard Scalability Changed ({status})" }),
      gNode("scalability-print", "debug.printString", 1300, y, { "default:key": "ft-hud-scalability", "default:duration": 6 }),
    ],
    edges: [
      ...graph.edges,
      gWire("scalability-changed", "execOut", "scalability-print", "execIn"),
      gWire("scalability-changed", "settings", "scalability-result", "in"),
      gWire("scalability-result", "result", "scalability-status", "in"),
      gWire("scalability-status", "status", "scalability-status-text", "in"),
      gWire("scalability-status-text", "out", "scalability-text", "arg:status"),
      gWire("scalability-text", "out", "scalability-print", "inString"),
    ],
  };
}

type AddActor = (actor: SerializedActor) => void;

/** Size of each Multiply demo quad, in layer units (pixels); its quads take it as scale over `OVERLAY_SURFACE_SIZE`. */
const MULTIPLY_QUAD = { width: 160, height: 70 } as const;

/**
 * The Multiply showcase around `center`: a translucent backdrop drawn first (behind), the `FT_MatUiMultiply`
 * stain overlapping its right half and the world beside it, and a `FT_MatTextMultiply` label above. On a direct layer
 * (FT_HUD) the stain tints both and the ink darkens the world by its blue; with Scene Layer post-processing on (FT_LayerGrade in FT_2D) both
 * darken by their grey.
 */
function addMultiply(refs: LayerRefs, add: AddActor, id: string, label: string, [x, y]: readonly [number, number], folderId: string): void {
  const { width, height } = MULTIPLY_QUAD;
  add(layerActor(`${id}-backdrop`, `${label} Backdrop`, [
    ui(`${id}-backdrop-quad`, "2DMaterialComponent", { materialGuid: refs.overlayMaterial, tint: [0.35, 0.8, 0.95, 0.9] }),
  ], { position: [x - width / 4, y], scale: [width / OVERLAY_SURFACE_SIZE, height / OVERLAY_SURFACE_SIZE], folderId }));
  add(layerActor(`${id}-stain`, `${label} Stain`, [
    ui(`${id}-stain-quad`, "2DMaterialComponent", { materialGuid: refs.multiplyMaterial }),
  ], { position: [x + width / 4, y], scale: [width / OVERLAY_SURFACE_SIZE, height / OVERLAY_SURFACE_SIZE], folderId }));
  add(layerActor(`${id}-ink`, `${label} Ink`, [
    ui(`${id}-ink-text`, "2DTextComponent", text(refs, label, 24, [240, 30], {
      bold: true,
      alignment: "center",
      materialGuid: refs.textMultiplyMaterial,
    })),
  ], { position: [x, y + height * 0.85], folderId }));
}

/**
 * `FT_LayerGrade`: the Multiply showcase spawned over `FT_2D`, whose scene script registers `FT_MatLayerGrade` as Scene
 * Layer post-processing, so the layer draws through the shared target and its Multiply darkens by grey. The default
 * Fullscreen canvas.
 */
function layerGradeLayer(refs: LayerRefs): SerializedSceneLayer {
  const layer: SerializedSceneLayer = { ...createDefaultSceneLayer(), name: NAMES.layerGrade };
  layer.folders = [{ id: "ft-grade-folder-multiply", name: "Multiply", parentFolderId: null }];
  addMultiply(refs, (actor) => addLayerActor(layer, actor), "ft-grade-multiply", "Grey Multiply", [-640, 340], "ft-grade-folder-multiply");
  return layer;
}

/**
 * Title bar (stretched across the top of the layer), Title (Text Material, anchored top-center), Rich Text (anchored as the title is), material
 * 9-slice Panel and the Safe Area.
 */
function addHeader(refs: LayerRefs, add: AddActor): void {
  const folderId = "ft-ui-folder-header";
  add(layerActor("ft-ui-title-bar", "Title Bar", [
    ui("ft-ui-title-bar-panel", "2DPanelComponent", {
      source: "material",
      materialGuid: refs.overlayMaterial,
      ...margins(0.08),
      tint: [0.4, 0.3, 0.8, 0.55],
    }),
  ], { position: [0, 477], scale: [9.6, 1.02], folderId, canvas: anchors([0, 0], [1, 0]) }));
  add(layerActor("ft-ui-title", "Title", [
    ui("ft-ui-title-text", "2DTextComponent", text(refs, "Haptic Feature Test", 26.4, [540, 36], {
      bold: true,
      alignment: "center",
      outline: 1.2,
      outlineColor: [0.12, 0.05, 0],
      materialGuid: refs.textMaterial,
      materialUv: "text",
    })),
  ], { position: [0, 495], folderId, canvas: anchors([0.5, 0]) }));
  add(classInstance(refs.richText.label, "ft-ui-rich-text", "Rich Text", { position: [0, 453], folderId, canvas: anchors([0.5, 0]) }));
  // Root Safe Area over the whole canvas: its label lands top-left inside the insets.
  add(layerActor("ft-ui-safe-area", "Safe Area", [
    ui("ft-ui-safe-area-box", "2DSafeAreaComponent", {
      width: 1920,
      height: 1080,
      insetLeft: 18,
      insetRight: 18,
      insetTop: 15,
      insetBottom: 15,
    }),
  ], { folderId }));
  // A pixel Font draws at whole multiples of its Pixel Size: Scale 1 is 12 px (the nearest to the 14.4 px that 0.6 of the old 24 px asks for), and the size tag rounds to Scale 2 (24 px, 28.8 px wanted).
  add(layerActor("ft-ui-pixel-text", "Pixel Text", [
    ui("ft-ui-pixel-text-markup", "2DRichTextComponent", {
      text: "[color=7fd3ff]Pixel Font[/color] Ark 像素 ピクセル [size=24]2x[/size]",
      fontAssetGuid: refs.pixelFont,
      pixelScale: 1,
      outline: 1.2,
      outlineColor: [0.05, 0.08, 0.2],
      wrapWidth: 384,
      wrapHeight: 48,
      alignment: "left",
    }),
  ], { position: [-732, 378], folderId }));
  // A built-in Font: Ark Pixel 10px Monospaced comes from Engine Content, which every project has without a copy.
  add(layerActor("ft-ui-built-in-font-text", "Built-in Font Text", [
    ui("ft-ui-built-in-font-text-label", "2DTextComponent", text(refs, "Built-in Ark Pixel 10px", 10, [240, 20], {
      fontAssetGuid: ENGINE_FONT_ARK_PIXEL_10_MONOSPACED_GUID,
      pixelScale: 1,
      alignment: "left",
      color: [0.75, 0.95, 0.8],
    })),
  ], { position: [-732, 342], folderId }));
  // Each Onest style twice, side by side: Bitmap glyphs, then MSDF from the Font's attached atlas, which stays sharp
  // at any zoom (bold is a distance threshold and italic a shear of the one atlas).
  const styles = [
    ["", {}, 498],
    [" Bold", { bold: true }, 462],
    [" Italic", { italic: true }, 426],
    [" Outline", { outline: 1.2, outlineColor: [0.1, 0.2, 0.45] }, 390],
  ] as const;
  for (const [style, extra, y] of styles) {
    for (const [renderer, name, x] of [["bitmap", "Bitmap", 594], ["msdf", "MSDF", 786]] as const) {
      const id = `ft-ui-${renderer}-text${style.trim() ? `-${style.trim().toLowerCase()}` : ""}`;
      add(layerActor(id, `${name} Text${style}`, [
        ui(`${id}-label`, "2DTextComponent", text(refs, `${name}${style}`, 16.8, [180, 24], {
          renderer,
          alignment: "center",
          color: [0.92, 0.95, 1],
          ...extra,
        })),
      ], { position: [x, y], folderId }));
    }
  }
  // MSDF with no Font of its own: it draws from the project Default Font's (Onest's) atlas.
  add(layerActor("ft-ui-msdf-text-default-font", "MSDF Default Font Text", [
    ui("ft-ui-msdf-text-default-font-label", "2DTextComponent", text(refs, "MSDF Default Font", 16.8, [240, 24], {
      renderer: "msdf",
      alignment: "center",
      color: [0.7, 0.9, 1],
      fontAssetGuid: null,
    })),
  ], { position: [690, 354], folderId }));
  // No Font of its own: the label draws with the project Default Font (Onest).
  add(layerActor("ft-ui-safe-area-label", "Safe Area Label", [
    ui("ft-ui-safe-area-label-text", "2DTextComponent", text(refs, "Safe Area", 14.4, [132, 19.2], { color: [0.7, 0.9, 1], fontAssetGuid: null })),
  ], { parentId: "ft-ui-safe-area", slot: { horizontalAlignment: "left", verticalAlignment: "top" } }));
}

/** The `tilt` keyword the Letter Effect declares with Get Keys and reads with Get Tag Value. */
const TILT_KEY = "tilt";
/** The tag FT_RichTextHintTag handles, and the keyword its Decorate reads with Get Tag Value. */
const HINT_TAG = "hint";
const HINT_SIZE_KEY = "size";

/**
 * The custom `[fx]` word sits in a `[hint]` tag, whose Decorator turns it into a colour and size around that word. The
 * reveal holds for a moment after the title.
 */
function richTextMarkup(imageGuid: string, effectClassId: string): string {
  return [
    "[b]Rich[/b] [i]Text[/i][pause=0.4] [color=orange]color[/color] [size=21.6]size[/size]",
    "[outline=1.8][outline-color=1a0a3a]outline[/outline-color][/outline] [u]under[/u]",
    `[img=${imageGuid} size=16.8] [wave=3 intensity=1.2]wave[/wave] [shake=1]shake[/shake]`,
    "[hover=1]hover[/hover] [rotate=10]tilt[/rotate]",
    `[${HINT_TAG}=yellow ${HINT_SIZE_KEY}=19.8][fx=${effectClassId} ${TILT_KEY}=8]custom[/fx][/${HINT_TAG}]`,
  ].join(" ");
}

/** A Class function member overriding the engine function `fn` of `base`. */
function engineOverride(id: string, base: string, fn: EngineOverridableFunction) {
  return {
    id, kind: "function" as const, name: fn.name,
    pins: fn.pins.map((pin) => ({ ...pin })),
    // The engine base's function, by its deterministic id (`withEngineClassGraphs`).
    overrides: { classId: base, memberId: `engine:${base}:function:${fn.name}` },
  };
}

/**
 * Rich Text 2D Decorator: Get Tag returns `hint`, and Decorate turns `[hint=<color> size=<n>]Content[/hint]` into
 * `[color=<color>][size=<n>]Content[/size][/color]`, its size read with Get Tag Value.
 */
async function saveRichTextDecorator(ctx: FeatureTestContext): Promise<void> {
  const getTag = engineOverride("ft-ui-fn-get-tag", RICH_TEXT_2D_DECORATOR_CLASS_ID, RICH_TEXT_GET_TAG_FUNCTION);
  const decorate = engineOverride("ft-ui-fn-decorate", RICH_TEXT_2D_DECORATOR_CLASS_ID, RICH_TEXT_DECORATE_FUNCTION);
  const pinOf = (fn: EngineOverridableFunction, direction: "in" | "out", index = 0) =>
    fn.pins.filter((pin) => pin.direction === direction && pin.typeId !== "exec")[index]!.name;
  const markup = "format";
  // Get Tag's Output holds the tag as its Tag literal.
  const getTagGraph = fnGraph(getTag);
  const getTagOutput = getTagGraph.nodes.find((node) => node.id === `${getTag.id}-output`)!;
  getTagOutput.data = { ...getTagOutput.data, [`default:${pinOf(RICH_TEXT_GET_TAG_FUNCTION, "out")}`]: HINT_TAG };
  await ctx.saveClass({
    folder: FOLDER, name: NAMES.richTextDecorator, parentClass: RICH_TEXT_2D_DECORATOR_CLASS_ID,
    graph: classGraph({
      members: [getTag, decorate],
      nodes: [],
      edges: [],
      functionGraphs: {
        [getTag.id]: getTagGraph,
        [decorate.id]: fnGraph(decorate, {
          nodes: [
            gNode("size", "richText.getTagValue", 240, 320, { "default:key": HINT_SIZE_KEY }),
            gNode(markup, "string.format", 480, 240, { "default:format": "[color={value}][size={size}]{content}[/size][/color]" }),
          ],
          edges: [
            gWire(`${decorate.id}-input`, pinOf(RICH_TEXT_DECORATE_FUNCTION, "in", 0), markup, "arg:value"),
            gWire("size", "value", markup, "arg:size"),
            gWire(`${decorate.id}-input`, pinOf(RICH_TEXT_DECORATE_FUNCTION, "in", 1), markup, "arg:content"),
            gWire(markup, "out", `${decorate.id}-output`, pinOf(RICH_TEXT_DECORATE_FUNCTION, "out")),
          ],
        }),
      },
    }),
  });
}

/** Get or Set of a Rich Text letter's variable; its Target is the Letter. */
function letterVariableNode(id: string, propertyKey: string, x: number, y: number): GraphNode {
  const variable = engineScriptApiFor(RICH_TEXT_2D_LETTER_CLASS_ID)?.variables?.find((entry) => entry.propertyKey === propertyKey);
  if (!variable) throw new Error(`${RICH_TEXT_2D_LETTER_CLASS_ID} has no ${propertyKey} variable.`);
  return gNode(id, "variables.set", x, y, {
    variableName: variable.name,
    variableId: `engine:${RICH_TEXT_2D_LETTER_CLASS_ID}:var:${variable.propertyKey}`,
    scope: "member",
    typeId: variable.typeId,
    classId: RICH_TEXT_2D_LETTER_CLASS_ID,
    propertyKey: variable.propertyKey,
  });
}

/**
 * The custom Appear Mode, Letter Effect and Decorator the HUD's rich text uses, and the rich text's own Class, whose
 * Event On Appear Finished sets Revealed once its reveal (Play on Start) ends.
 */
async function saveRichTextClasses(ctx: FeatureTestContext, refs: ClassBase): Promise<LayerRefs["richText"]> {
  // Each letter fades in from red: Opacity and the Tint's green and blue follow its Alpha.
  const mode = await ctx.saveClass({
    folder: FOLDER, name: NAMES.richTextMode, parentClass: RICH_TEXT_2D_APPEAR_MODE_CLASS_ID,
    graph: classGraph({
      nodes: [
        gNode("appear", "flow.event.richTextLetterAppear", 0, 0),
        letterVariableNode("set-opacity", "opacity", 320, 0),
        gNode("tint", "struct.makeColor", 320, 200, { "default:r": 1, "default:a": 1 }),
        letterVariableNode("set-tint", "tint", 640, 0),
      ],
      edges: [
        gExec("appear", "set-opacity"),
        gWire("appear", "letter", "set-opacity", "target"),
        gWire("appear", "alpha", "set-opacity", "value"),
        gExec("set-opacity", "set-tint"),
        gWire("appear", "letter", "set-tint", "target"),
        gWire("appear", "alpha", "tint", "g"),
        gWire("appear", "alpha", "tint", "b"),
        gWire("tint", "out", "set-tint", "value"),
      ],
    }),
  });
  // Get Keys declares `tilt`; each tagged letter's Rotation is that tag value as a number.
  const getKeys = engineOverride("ft-ui-fn-get-keys", RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID, RICH_TEXT_GET_KEYS_FUNCTION);
  const keysPin = RICH_TEXT_GET_KEYS_FUNCTION.pins.find((pin) => pin.direction === "out" && pin.typeId !== "exec")!.name;
  const effect = await ctx.saveClass({
    folder: FOLDER, name: NAMES.richTextEffect, parentClass: RICH_TEXT_2D_LETTER_EFFECT_CLASS_ID,
    graph: classGraph({
      members: [getKeys],
      nodes: [
        gNode("update", "flow.event.richTextUpdateLetters", 0, 0),
        gNode("each", "flow.forEach", 320, 0),
        gNode("tilt-value", "richText.getTagValue", 320, 200, { "default:key": TILT_KEY }),
        gNode("tilt-number", "string.parseFloat", 560, 200),
        letterVariableNode("set-rotation", "rotation", 800, 0),
      ],
      edges: [
        gExec("update", "each"),
        gWire("update", "letters", "each", "array"),
        gWire("each", "loopBody", "set-rotation", "execIn"),
        gWire("each", "element", "set-rotation", "target"),
        gWire("tilt-value", "value", "tilt-number", "in"),
        gWire("tilt-number", "out", "set-rotation", "value"),
      ],
      functionGraphs: {
        [getKeys.id]: fnGraph(getKeys, {
          nodes: [gNode("keys", "array.make", 400, 240, { count: 1, itemType: { kind: "string" }, "default:item0": TILT_KEY })],
          edges: [gWire("keys", "out", `${getKeys.id}-output`, keysPin)],
        }),
      },
    }),
  });
  await saveRichTextDecorator(ctx);
  const revealed = varMember("ft-ui-var-revealed", "Revealed", "bool", false, { category: "Rich Text" });
  const lastLetter = varMember("ft-ui-var-last-letter", "Last Letter", "int", -1, { category: "Rich Text" });
  const components = [
    ui("prefab-markup", "2DRichTextComponent", {
      ...text(refs, richTextMarkup(refs.icons.camera, effect.classId), 18, [900, 26.4], { alignment: "center" }),
      appearModes: ["fade", "slide", text2DCustomAppearMode(mode.classId)],
      appearTransition: customEasingCurve(FEATURE_TEST_EASING_CURVE_CLASS),
      appearInterval: 0.03,
      appearDuration: 0.25,
      appearStart: "play",
      // Centred: each line grows from the middle as its letters appear.
      appearSizeToRevealed: true,
      appearSound: true,
      appearSoundAssetGuid: refs.sound,
      appearSoundPlay: "everyFourthLetter",
      appearSoundOffset: 0.02,
    }),
  ];
  const markupEvent = (id: string, type: string, title: string, y: number) => gNode(id, type, 0, y, {
    componentId: "prefab-markup",
    eventQualifier: "Markup",
    title: `${title} (Markup)`,
  });
  const label = await saveOverlayClass(ctx, NAMES.richTextLabel, "SceneLayerActor", components, classGraph({
    members: [revealed, lastLetter],
    nodes: [
      // Each letter's Index as it starts appearing; the reveal ends on the last one.
      markupEvent("letter-shown", "flow.event.richTextLetterShown", "Event On Letter Shown", 0),
      setVar("set-last-letter", lastLetter, 320, 0),
      markupEvent("appear-finished", "flow.event.richTextAppearFinished", "Event On Appear Finished", 300),
      setVar("set-revealed", revealed, 320, 300, true),
      getVar("get-last-letter", lastLetter, 320, 500),
      gNode("letters-shown", "math.greaterEqual", 560, 500, { "default:b": 1 }),
      gNode("assert-letters-shown", "debug.assert", 800, 300, { "default:message": "FT_UIRichText finished its reveal before On Letter Shown ran" }),
      printString("print-appear-finished", 1040, 300, "FT_UIRichText heard On Appear Finished (Markup)"),
      // Hidden and revealed again at once: neither call runs a finish event, so the text rests fully revealed.
      gNode("markup", "component.getNamed", 1040, 500, { componentClassId: "2DRichTextComponent", implicitSelf: true }),
      richTextCall("set-appear-hidden", 1300, 300, "Set Appear Hidden"),
      richTextCall("set-appear-revealed", 1560, 300, "Set Appear Revealed"),
    ],
    edges: [
      gWire("letter-shown", "execOut", "set-last-letter", "execIn"),
      gWire("letter-shown", "index", "set-last-letter", "value"),
      gWire("appear-finished", "execOut", "set-revealed", "execIn"),
      gWire("get-last-letter", "value", "letters-shown", "a"),
      gWire("letters-shown", "out", "assert-letters-shown", "condition"),
      ...gChain("set-revealed", "assert-letters-shown", "print-appear-finished"),
      gWire("print-appear-finished", "execOut", "set-appear-hidden", "exec"),
      gWire("set-appear-hidden", "then", "set-appear-revealed", "exec"),
      gWire("markup", "out", "set-appear-hidden", "target"),
      gWire("markup", "out", "set-appear-revealed", "target"),
    ],
    actorDefaults: { eventTick: "disabled" },
  }));
  return { mode: mode.classId, effect: effect.classId, label };
}

/** Left column: Vertical Box of every form control (a nested Horizontal Box holds the toggles). */
function addForms(refs: LayerRefs, add: AddActor): void {
  const folderId = "ft-ui-folder-forms";
  const column = "ft-ui-forms";
  add(layerActor("ft-ui-forms-background", "Forms Background", [
    texturePanel("ft-ui-forms-background-panel", refs.panelTexture),
  ], { position: [-807, 153], scale: [2.82, 3.24], folderId }));
  add(layerActor(column, "Form Column", [
    ui(`${column}-box`, "2DVerticalBoxComponent", {
      width: 270,
      height: 318,
      gap: 10.2,
      paddingTop: 12,
      paddingLeft: 12,
      paddingRight: 12,
    }),
  ], { position: [-807, 153], folderId }));
  const control = (id: string, name: string, classId: string, properties: Record<string, unknown>, parentId = column) =>
    add(layerActor(id, name, [ui(`${id}-control`, classId, { height: 30, fontSize: 16.8, ...properties })], { parentId }));

  add(layerActor("ft-ui-forms-header", "Forms Header", [
    ui("ft-ui-forms-header-text", "2DTextComponent", header(refs, "Form Controls")),
  ], { parentId: column }));
  control("ft-ui-slider", "Slider", "2DSliderComponent", {
    width: 246,
    min: 0,
    max: 100,
    step: 5,
    value: 40,
    thumbTextureGuid: refs.icons.point_light,
  });
  control("ft-ui-range-slider", "Range Slider", "2DRangeSliderComponent", {
    width: 246,
    min: 0,
    max: 10,
    step: 1,
    lowerValue: 2,
    upperValue: 7,
  });
  const toggles = "ft-ui-toggle-row";
  add(layerActor(toggles, "Toggle Row", [
    ui(`${toggles}-box`, "2DHorizontalBoxComponent", { width: 246, height: 30, gap: 15 }),
  ], { parentId: column }));
  control("ft-ui-checkbox", "Checkbox", "2DCheckboxComponent", { width: 30, checked: true }, toggles);
  control("ft-ui-radio-low", "Radio Low", "2DRadioButtonComponent", { width: 30, group: "quality", checked: true }, toggles);
  control("ft-ui-radio-high", "Radio High", "2DRadioButtonComponent", { width: 30, group: "quality" }, toggles);
  control("ft-ui-toggle", "Toggle", "2DToggleComponent", { width: 60, checked: true }, toggles);
  control("ft-ui-checkbox-disabled", "Disabled Checkbox", "2DCheckboxComponent", { width: 30, checked: true, enabled: false, disabledMaterialGuid: refs.buttonStates.disabled }, toggles);
  add(classInstance(refs.classes.textField, "ft-ui-text-input", "Text Input", { parentId: column }));
  control("ft-ui-numeric-input", "Numeric Input", "2DNumericInputComponent", {
    width: 246,
    min: 0,
    max: 100,
    step: 1,
    value: 42,
  });
  control("ft-ui-dropdown", "Dropdown", "2DDropdownComponent", {
    width: 246,
    // The chosen option is longer than the control, so it ends with an ellipsis, closed and in the open list.
    options: ["Low", "Medium", "High", "Epic with every effect and the longest view distance"],
    selectedIndex: 3,
  });
  // The fill part uses the scrolling overlay Material and the track an Instance of the rounded panel Material,
  // instead of the native mesh.
  control("ft-ui-progress-bar", "Progress Bar", "2DProgressBarComponent", {
    width: 246,
    height: 21,
    min: 0,
    max: 1,
    value: 0.65,
    fillMaterialGuid: refs.overlayMaterial,
    trackMaterialGuid: refs.uiMaterials.roundedPanelInstance,
  });
}

/** Right column: Scroll Box, Virtualized List and Virtualized Grid in a Vertical Box. */
function addContainers(refs: LayerRefs, add: AddActor): void {
  const folderId = "ft-ui-folder-containers";
  const column = "ft-ui-containers";
  add(layerActor("ft-ui-containers-background", "Containers Background", [
    texturePanel("ft-ui-containers-background-panel", refs.panelTexture),
  ], { position: [807, 132], scale: [2.82, 3.9], folderId }));
  add(layerActor(column, "Container Column", [
    ui(`${column}-box`, "2DVerticalBoxComponent", {
      width: 270,
      height: 384,
      gap: 10.2,
      paddingTop: 12,
      paddingLeft: 12,
      paddingRight: 12,
    }),
  ], { position: [807, 132], folderId }));
  add(layerActor("ft-ui-containers-header", "Containers Header", [
    ui("ft-ui-containers-header-text", "2DTextComponent", header(refs, "Containers")),
  ], { parentId: column }));

  // Scroll Box → Vertical Box (content height) → text rows taller than the viewport.
  add(layerActor("ft-ui-scroll-box", "Scroll Box", [
    ui("ft-ui-scroll-box-viewport", "2DScrollBoxComponent", { width: 246, height: 114, scrollAxis: "vertical" }),
    containerBackground("ft-ui-scroll-box-background", refs, 246, 114),
  ], { parentId: column }));
  add(layerActor("ft-ui-scroll-content", "Scroll Content", [
    ui("ft-ui-scroll-content-box", "2DVerticalBoxComponent", {
      width: 246,
      heightMode: "content",
      gap: 3.6,
      paddingLeft: 6,
    }),
  ], { parentId: "ft-ui-scroll-box" }));
  for (let row = 1; row <= KNOBS.scrollRows; row += 1) {
    const label = String(row).padStart(2, "0");
    add(layerActor(`ft-ui-scroll-row-${label}`, `Scroll Row ${label}`, [
      ui(`ft-ui-scroll-row-${label}-text`, "2DTextComponent", text(refs, `Scroll Row ${label}`, 14.4, [234, 19.2], {
        color: row % 2 === 0 ? [0.75, 0.85, 1] : [1, 1, 1],
      })),
    ], { parentId: "ft-ui-scroll-content" }));
  }

  add(layerActor("ft-ui-virtual-list", "Virtualized List", [
    ui("ft-ui-virtual-list-container", "2DVirtualizedListComponent", {
      width: LIST.width,
      height: LIST.height,
      gap: LIST.gap,
      itemClassId: refs.classes.listItem.ref.classId,
      itemCount: KNOBS.listItemCount,
      itemWidth: LIST.width,
      itemHeight: LIST.itemHeight,
      overscan: LIST.overscan,
    }),
    containerBackground("ft-ui-virtual-list-background", refs, LIST.width, LIST.height),
  ], { parentId: column }));
  add(layerActor("ft-ui-virtual-grid", "Virtualized Grid", [
    ui("ft-ui-virtual-grid-container", "2DVirtualizedGridComponent", {
      width: GRID.width,
      height: GRID.height,
      gap: GRID.gap,
      itemClassId: refs.classes.gridItem.ref.classId,
      itemCount: KNOBS.gridItemCount,
      itemWidth: GRID.item,
      itemHeight: GRID.item,
      columns: 0,
      overscan: GRID.overscan,
    }),
    containerBackground("ft-ui-virtual-grid-background", refs, GRID.width, GRID.height),
  ], { parentId: column }));
}

/**
 * Bottom Horizontal Box (with padding): Texture, Material, the click
 * counter Button, an untextured tinted Texture, a tinted half-transparent
 * Texture, an empty Panel holding a label, a tinted translucent Texture Panel
 * holding one, a Background Blur holding one, a Spacer, Overlay Box, Mask Panel, Mask and a Focus Target.
 */
function addWidgetRow(refs: LayerRefs, addActor: AddActor): void {
  const row = "ft-ui-widget-row";
  // Row items keep their own height, centred: a stack's children fill its cross axis by default.
  const add: AddActor = (actor) => addActor(actor.parentId === row ? { ...actor, layoutSlot: { verticalAlignment: "center", ...actor.layoutSlot } } : actor);
  add(layerActor(row, "Widget Row", [
    ui(`${row}-box`, "2DHorizontalBoxComponent", { width: 1380, height: 60, gap: 21, paddingLeft: 18, paddingRight: 18 }),
  ], { position: [0, -393], folderId: "ft-ui-folder-widgets" }));
  // A Post-Processing Panel round the icon, authored switched off like the Scene Layer pass: main is the performance
  // benchmark, and an enabled panel adds a target and a pass every frame. See the Feature Test reference's Known gaps.
  add(layerActor("ft-ui-texture", "Texture Icon", [
    ui("ft-ui-texture-image", "2DTextureComponent", { textureGuid: refs.icons.camera }, at(0, 0, 0, 0.6)),
    ui("ft-ui-texture-post-process", "2DPostProcessingPanelComponent", {
      enabled: false, materialGuid: refs.postProcessMaterial,
    }),
  ], { parentId: row }));
  add(layerActor("ft-ui-material", "Material Swatch", [
    ui("ft-ui-material-quad", "2DMaterialComponent", { materialGuid: refs.overlayMaterial }, at(0, 0, 0, 0.54)),
  ], { parentId: row }));
  add(classInstance(refs.classes.clickButton, "ft-ui-click-button", "Click Button", { parentId: row }));
  // A 2D Texture with no Texture draws a solid quad in its Tint; the icon beside it is tinted and half transparent.
  add(layerActor("ft-ui-tint-swatch", "Tint Swatch", [
    ui("ft-ui-tint-swatch-quad", "2DTextureComponent", { tint: [0.3, 0.75, 0.45, 1] }, at(0, 0, 0, 0.48)),
  ], { parentId: row }));
  // Visibility: the Faded Icon draws but takes no taps (Not Hit-Testable (Self and All Children)); after it a Hidden swatch
  // keeps its place in the row as a gap, and a Collapsed one gives its place up.
  add({ ...layerActor("ft-ui-faded-icon", "Faded Icon", [
    ui("ft-ui-faded-icon-image", "2DTextureComponent", { textureGuid: refs.icons.navmesh, tint: [1, 0.7, 0.35, 1], opacity: 0.5 }, at(0, 0, 0, 0.6)),
  ], { parentId: row }), visibility: "hitTestInvisible" });
  add({ ...layerActor("ft-ui-hidden-swatch", "Hidden Swatch", [
    ui("ft-ui-hidden-swatch-quad", "2DTextureComponent", { tint: [0.9, 0.3, 0.3, 1] }, at(0, 0, 0, 0.48)),
  ], { parentId: row }), visibility: "hidden" });
  add({ ...layerActor("ft-ui-collapsed-swatch", "Collapsed Swatch", [
    ui("ft-ui-collapsed-swatch-quad", "2DTextureComponent", { tint: [0.3, 0.3, 0.9, 1] }, at(0, 0, 0, 0.48)),
  ], { parentId: row }), visibility: "collapsed" });
  // A 2D Panel with no Texture draws nothing: here it only sizes to and pads its label (a placed panel is its content
  // and Padding). Beside it a Texture Panel drawn with its own Tint and Opacity, which reach neither its label nor any other child.
  const panelLabel = (id: string, name: string, value: string, parentId: string) => add(layerActor(id, name, [
    ui(`${id}-text`, "2DTextComponent", text(refs, value, 13.2, [0, 0])),
  ], { parentId }));
  add(layerActor("ft-ui-empty-panel", "Empty Panel", [ui("ft-ui-empty-panel-panel", "2DPanelComponent", { source: "texture", layoutContainer: padding4(6) })],
    { parentId: row }));
  panelLabel("ft-ui-empty-panel-label", "Empty Panel Label", "Empty Panel", "ft-ui-empty-panel");
  add(layerActor("ft-ui-faded-panel", "Faded Panel", [ui("ft-ui-faded-panel-panel", "2DPanelComponent", {
    source: "texture", textureGuid: refs.panelTexture, ...margins(0.0625), tint: [0.55, 0.35, 0.9, 1], opacity: 0.6, layoutContainer: padding4(6),
  })], { parentId: row }));
  panelLabel("ft-ui-faded-panel-label", "Faded Panel Label", "Faded Panel", "ft-ui-faded-panel");
  // A 2D Background Blur sized to its label: it blurs the world and everything drawn before it under its rounded
  // rectangle, tinted, and its label draws sharp over it.
  add(layerActor("ft-ui-frosted-panel", "Frosted Panel", [ui("ft-ui-frosted-panel-blur", "2DBackgroundBlurComponent", {
    blurStrength: 12, cornerRadius: 8, tint: [0.8, 0.88, 1, 1], opacity: 0.9, layoutContainer: { paddingLeft: 8, paddingTop: 6, paddingRight: 8, paddingBottom: 6 },
  })], { parentId: row }));
  panelLabel("ft-ui-frosted-panel-label", "Frosted Panel Label", "Frosted Panel", "ft-ui-frosted-panel");
  add(layerActor("ft-ui-widget-spacer", "Widget Spacer", [
    ui("ft-ui-widget-spacer-fill", "2DSpacerComponent", { width: 0, height: 0 }),
  ], { parentId: row, slot: { size: "fill" } }));

  const overlay = "ft-ui-overlay-box-layout";
  add(layerActor("ft-ui-overlay-box", "Overlay Box", [
    ui(overlay, "2DOverlayBoxComponent", {
      width: 180,
      height: 48,
      paddingLeft: 6,
      paddingRight: 6,
    }),
    ui("ft-ui-overlay-box-fill", "2DMaterialComponent", {
      materialGuid: refs.overlayMaterial,
      tint: [0.9, 0.5, 0.2, 0.9],
      layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "fill" },
    }, at(0, 0), overlay),
    // An Overlay Box places its children top-left by default: the label is centred over the fill.
    ui("ft-ui-overlay-box-label", "2DTextComponent", text(refs, "Overlay Box", 14.4, [168, 18], {
      alignment: "center", layoutSlot: { horizontalAlignment: "center", verticalAlignment: "center" },
    }), at(0, 0), overlay),
  ], { parentId: row }));

  // Oversized icons: the Mask Panel clips its nested content, the Mask clips its own actor.
  const maskPanel = "ft-ui-mask-panel-clip";
  add(layerActor("ft-ui-mask-panel", "Mask Panel", [
    ui(maskPanel, "2DMaskPanelComponent", {
      width: 108,
      height: 48,
    }),
    // Its Min size keeps it larger than the panel (a child is otherwise never larger than its cell), so the panel clips it.
    ui("ft-ui-mask-panel-image", "2DTextureComponent", {
      textureGuid: refs.icons.spot_light, layoutSize: { minWidth: 180, minHeight: 180 },
    }, at(0, 0, 0, 1.8), maskPanel),
  ], { parentId: row }));
  add({ ...layerActor("ft-ui-mask", "Mask", [
    ui("ft-ui-mask-clip", "2DMaskComponent", { width: 48, height: 48 }),
    ui("ft-ui-mask-image", "2DTextureComponent", { textureGuid: refs.icons.particles }, at(0, 0, 0, 1.2)),
  ], { parentId: row }), layoutSize: { minWidth: 120, minHeight: 120 } });
  add(layerActor("ft-ui-focus-target", "Focus Target", [
    ui("ft-ui-focus-target-image", "2DTextureComponent", { textureGuid: refs.icons.audio }, at(0, 0, 0, 0.6)),
    ui("ft-ui-focus-target-focus", "2DFocusTargetComponent", {}),
  ], { parentId: row }));
}

/**
 * Bottom Horizontal Box (box padding): the Card Switcher, a Spacer and one
 * instance of every item and card Class, so each Class also shows as placed.
 */
function addClassRow(refs: LayerRefs, addActor: AddActor): void {
  const row = "ft-ui-class-row";
  const add: AddActor = (actor) => addActor(actor.parentId === row ? { ...actor, layoutSlot: { verticalAlignment: "center", ...actor.layoutSlot } } : actor);
  const { classes } = refs;
  add(layerActor(row, "Class Row", [
    ui(`${row}-box`, "2DHorizontalBoxComponent", {
      width: 1380,
      height: 57,
      gap: 21,
      paddingLeft: 18,
      paddingRight: 18,
    }),
  ], { position: [0, -489], folderId: "ft-ui-folder-classes" }));
  add(classInstance(classes.switcher, "ft-ui-card-switcher", "Card Switcher", {
    parentId: row,
    properties: {
      // Card B starts with its own Emphasis: a Class variable's value, stored by its member id.
      sceneLayerActors: [classes.cardA.ref.classId, { classId: classes.cardB.ref.classId, defaults: {}, variables: { [cardEmphasisId(NAMES.cardB)]: CARD_EMPHASIS.cardB } }],
      initialIndex: 0,
    },
  }));
  add(layerActor("ft-ui-class-spacer", "Class Spacer", [
    ui("ft-ui-class-spacer-fill", "2DSpacerComponent", { width: 0, height: 0 }),
  ], { parentId: row, slot: { size: "fill" } }));
  add(layerActor("ft-ui-samples-label", "Class Samples Label", [
    ui("ft-ui-samples-label-text", "2DTextComponent", text(refs, "Class Samples", 14.4, [0, 0], { color: [0.7, 0.9, 1] })),
  ], { parentId: row }));
  add(classInstance(classes.listItem, "ft-ui-sample-list-item", "List Item Sample", {
    parentId: row,
    properties: { itemIndex: 7 },
  }));
  add(classInstance(classes.gridItem, "ft-ui-sample-grid-item", "Grid Item Sample", {
    parentId: row,
    properties: { itemIndex: 3 },
  }));
  add(classInstance(classes.cardA, "ft-ui-sample-card-a", "Card A Sample", { parentId: row, scale: [0.36, 0.36] }));
  add(classInstance(classes.cardB, "ft-ui-sample-card-b", "Card B Sample", { parentId: row, scale: [0.36, 0.36] }));
}

/**
 * Under the form controls: User Interface Materials on 2D Material components. A rounded, bordered panel behind a
 * health bar (Linear Progress at its Progress parameter) and a radial cooldown that sweeps with Time, and under them
 * the `FT_UIFrameMeter` Progress Bar that Event Tick sweeps from Delta Seconds.
 */
function addUserInterfaceMaterials(refs: LayerRefs, add: AddActor): void {
  const folderId = "ft-ui-folder-ui-materials";
  const { uiMaterials } = refs;
  add(layerActor("ft-ui-materials-panel", "User Interface Panel", [
    ui("ft-ui-materials-panel-quad", "2DMaterialComponent", { materialGuid: uiMaterials.roundedPanel }),
  ], { position: [-807, -174], scale: [2.82, 2.7], folderId }));
  add(layerActor("ft-ui-materials", "User Interface Materials", [
    ui("ft-ui-materials-header", "2DTextComponent", { ...header(refs, "User Interface Materials"), alignment: "center" }, at(0, 108)),
    ui("ft-ui-materials-health-bar", "2DMaterialComponent", { materialGuid: uiMaterials.healthBar }, at(0, 60, 0, 2.34, 0.24)),
    ui("ft-ui-materials-cooldown", "2DMaterialComponent", { materialGuid: uiMaterials.cooldown }, at(0, -42, 0, 1.2, 1.2)),
  ], { position: [-807, -174], folderId }));
  add(classInstance(refs.classes.frameMeter, "ft-ui-frame-meter", "Frame Meter", { position: [-807, -292], folderId }));
}

/**
 * 2D Button state Materials: in a content-sized row, a button with a solid colour Material per state (Normal, Hovered,
 * Pressed, Disabled, Focused) hugging its label, and the same button with Is Enabled off, which draws Disabled and
 * takes no clicks or focus, nor does the Checkbox it holds, which is on and shows its own Disabled Material.
 */
function addButtonStates(refs: LayerRefs, add: AddActor): void {
  const folderId = "ft-ui-folder-button-states";
  const row = "ft-ui-button-states";
  add(layerActor(row, "Button States Row", [
    ui(`${row}-box`, "2DHorizontalBoxComponent", { widthMode: "content", heightMode: "content", gap: 12 }),
  ], { position: [-466, -135], folderId }));
  const materials = Object.fromEntries(OVERLAY_BUTTON_STATES.map((state) => [OVERLAY_BUTTON_MATERIAL_KEYS[state], refs.buttonStates[state]]));
  const button = (id: string, name: string, label: string, enabled: boolean) => {
    add({ ...layerActor(id, name, [ui(`${id}-button`, "2DButtonComponent", { ...materials, enabled, layoutContainer: padding4(8) })], { parentId: row }),
      layoutSlot: { verticalAlignment: "center" } });
    // The Checkbox stands beside the label, in a row that the button holds.
    const content = enabled ? id : `${id}-content`;
    if (!enabled) {
      add(layerActor(content, `${name} Content`, [ui(`${content}-box`, "2DHorizontalBoxComponent", { widthMode: "content", heightMode: "content", gap: 8 })], { parentId: id }));
      add(layerActor(`${id}-checkbox`, `${name} Checkbox`, [ui(`${id}-checkbox-box`, "2DCheckboxComponent", { width: 18, height: 18, checked: true, disabledMaterialGuid: refs.buttonStates.disabled })], { parentId: content }));
    }
    add(layerActor(`${id}-label`, `${name} Label`, [
      ui(`${id}-label-text`, "2DTextComponent", text(refs, label, 14.4, [0, 0], { alignment: "center" })),
    ], { parentId: content }));
  };
  button(`${row}-live`, "State Button", "Hover, Press, Focus", true);
  button(`${row}-disabled`, "Disabled Button", "Disabled", false);
}

/** Joystick (own bottom-left Anchor) and a persistent Painter (anchored by a child anchor-only helper). */
/**
 * Slotted children: a scaled 9-slice panel with Padding places its header Left / Top, a Fill-width caption and a
 * nested badge panel Right / Bottom with slot Padding, whose label is centred in it. None inherits a parent's scale.
 * Below it, a Size to Content panel holds a fixed-width row whose two Fill buttons share what is left 1 : 2, and a
 * third button sized to a Rich Text that types out with Size to Revealed, capped by a Max Width.
 */
function addSlots(refs: LayerRefs, add: AddActor): void {
  const folderId = "ft-ui-folder-slots";
  const slot = (horizontalAlignment?: "left" | "center" | "right" | "fill", verticalAlignment?: "top" | "center" | "bottom" | "fill", inset = 0) => ({
    ...(horizontalAlignment ? { horizontalAlignment } : {}), ...(verticalAlignment ? { verticalAlignment } : {}),
    ...(inset ? padding4(inset) : {}),
  });
  add(layerActor("ft-ui-slots", "Slot Panel", [texturePanel("ft-ui-slots-panel", refs.panelTexture, padding4(12))],
    { position: [807, -216], scale: [2.82, 1.62], folderId }));
  const flex = "ft-ui-flex";
  add(layerActor(flex, "Size to Content Panel", [texturePanel(`${flex}-panel`, refs.panelTexture, { ...padding4(6), sizeToContent: true })], { position: [807, -339], folderId }));
  // The row box's own Render Transform tilts the buttons it places about the box's centre; their slots stay put.
  add(layerActor(`${flex}-row`, "Flex Row", [
    ui(`${flex}-row-box`, "2DHorizontalBoxComponent", { width: 270, heightMode: "content", gap: 6, renderTransform: renderTransformOf({ rotation: -3 }) }),
  ], { parentId: flex }));
  const button = (id: string, name: string, label: Record<string, unknown>, layoutSlot: Record<string, unknown>, rich = false, layoutSize?: Record<string, number>) => {
    add({ ...layerActor(id, name, [ui(`${id}-panel`, "2DPanelComponent", {
      source: "material", materialGuid: refs.overlayMaterial, ...margins(0.06), tint: [0.25, 0.45, 0.8, 0.85], layoutContainer: padding4(4),
    })], { parentId: `${flex}-row` }), layoutSlot, ...(layoutSize ? { layoutSize } : {}) });
    add(layerActor(`${id}-label`, `${name} Label`, [
      ui(`${id}-label-text`, rich ? "2DRichTextComponent" : "2DTextComponent", text(refs, "", 13.2, [0, 0], label)),
    ], { parentId: id }));
  };
  // The Fill buttons' labels keep their one line (Auto Wrap Text off) where a button is narrower than its label.
  button(`${flex}-one`, "Fill One", { text: "Fill 1", autoWrap: false }, { size: "fill" });
  button(`${flex}-two`, "Fill Two", { text: "Fill 2", autoWrap: false }, { size: "fill", fillWeight: 2 });
  button(`${flex}-typing`, "Typing Button", {
    text: "Sized to its text", appearModes: ["fade"], appearStart: "play", appearInterval: 0.05, appearSizeToRevealed: true,
  }, {}, true, { maxWidth: 150 });
  add({ ...layerActor("ft-ui-slots-header", "Slots Header", [
    ui("ft-ui-slots-header-text", "2DTextComponent", header(refs, "Slots")),
  ], { parentId: "ft-ui-slots" }), layoutSlot: slot("left", "top") });
  add({ ...layerActor("ft-ui-slots-caption", "Fill Caption", [
    ui("ft-ui-slots-caption-text", "2DTextComponent", text(refs, "Fill wraps, glyphs keep their size", 13.2, [120, 36], {
      alignment: "center", renderTransform: renderTransformOf({ scale: [1.06, 1.06], translation: [0, 3] }),
    })),
  ], { parentId: "ft-ui-slots" }), layoutSlot: slot("fill", "center") });
  // Render Transform: the badge draws turned and slanted about its bottom-right corner, carrying its label, while its
  // slot, size and hit area stay put; the caption's text draws slightly larger by its own component transform.
  // A placed panel has no size of its own: its Size Limits make it 90 × 30, larger than its label.
  add({ ...layerActor("ft-ui-slots-badge", "Slot Badge", [ui("ft-ui-slots-badge-panel", "2DPanelComponent", {
    source: "material", materialGuid: refs.overlayMaterial, ...margins(0.06), tint: [0.4, 0.3, 0.8, 0.8],
  })], { parentId: "ft-ui-slots" }), layoutSlot: slot("right", "bottom", 3), layoutSize: { minWidth: 90, minHeight: 30 },
    renderTransform: renderTransformOf({ rotation: 6, shear: [12, 0], pivot: [1, 1] }) });
  add(layerActor("ft-ui-slots-badge-label", "Badge Label", [
    ui("ft-ui-slots-badge-label-text", "2DTextComponent", text(refs, "Right", 13.2, [72, 18], { alignment: "center" })),
  ], { parentId: "ft-ui-slots-badge" }));
}

/**
 * Clipping: two panels hold the same title, wider than either. The Inherit one (top level: Allow Overflow) lets it run
 * past its edges; the Clip twin draws only what is inside it. Under them a Clip panel holds an Inherit button, which
 * therefore clips its own overflowing label to the button.
 */
function addClipping(refs: LayerRefs, add: AddActor): void {
  const folderId = "ft-ui-folder-clipping";
  // Auto Wrap Text off: the title keeps its one line, wider than its parent, rather than wrapping inside it.
  const title = (id: string, parentId: string, value: string, size = 16.8) => add(layerActor(id, `${parentId === "ft-ui-clip-nested-button" ? "Button" : "Panel"} Label`, [
    ui(`${id}-text`, "2DTextComponent", text(refs, value, size, [0, 0], { bold: true, color: [1, 0.86, 0.42], autoWrap: false })),
  ], { parentId }));
  add(layerActor("ft-ui-clip-overflow", "Allow Overflow Panel", [texturePanel("ft-ui-clip-overflow-panel", refs.panelTexture)],
    { position: [390, -210], scale: [1.5, 0.6], folderId }));
  title("ft-ui-clip-overflow-title", "ft-ui-clip-overflow", "Overflowing Title Text");
  add({ ...layerActor("ft-ui-clip-clip", "Clip Panel", [texturePanel("ft-ui-clip-clip-panel", refs.panelTexture)],
    { position: [570, -210], scale: [1.5, 0.6], folderId }), layoutContainer: { clipping: "clip" } });
  title("ft-ui-clip-clip-title", "ft-ui-clip-clip", "Overflowing Title Text");
  add({ ...layerActor("ft-ui-clip-nested", "Clip Holder", [texturePanel("ft-ui-clip-nested-panel", refs.panelTexture)],
    { position: [480, -295], scale: [3.3, 0.6], folderId }), layoutContainer: { clipping: "clip" } });
  // A placed panel is its content: Size Limits fix it at 140 × 36, narrower than its label, which it clips.
  add({ ...layerActor("ft-ui-clip-nested-button", "Inherit Button", [ui("ft-ui-clip-nested-button-panel", "2DPanelComponent", {
    source: "material", materialGuid: refs.overlayMaterial, ...margins(0.06), tint: [0.25, 0.45, 0.8, 0.85],
  })], { parentId: "ft-ui-clip-nested", slot: { horizontalAlignment: "center", verticalAlignment: "center" } }),
    layoutSize: { minWidth: 140, maxWidth: 140, minHeight: 36, maxHeight: 36 } });
  title("ft-ui-clip-nested-label", "ft-ui-clip-nested-button", "Inherit clips to the button", 13.2);
}

/**
 * The layout boxes, in a row across the canvas: a Size Box capping a wrapping caption at its Max Desired Width, a
 * Scale Box fitting a texture larger than itself, a Wrap Box of chips (one Fill Empty Space), a Uniform Grid of
 * swatches and a Grid Panel form whose Auto label column and Fill value column sit under a header spanning both.
 * All at Z-Order 0: the backdrop, an earlier root actor, draws beneath them, and each box's earlier components (its
 * swatches) beneath its later ones (its labels).
 */
function addLayoutBoxes(refs: LayerRefs, add: AddActor): void {
  const folderId = "ft-ui-folder-layout-boxes";
  const y = 160;
  add(layerActor("ft-ui-boxes-backdrop", "Layout Boxes Backdrop", [texturePanel("ft-ui-boxes-backdrop-panel", refs.panelTexture)],
    { position: [0, 187.5], scale: [12.4, 1.95], folderId }));
  const caption = (id: string, label: string, x: number) => add(layerActor(`${id}-caption`, `${label} Caption`, [
    ui(`${id}-caption-text`, "2DTextComponent", text(refs, label, 14.4, [0, 0], { bold: true, color: [1, 0.86, 0.42] })),
  ], { position: [x, 260], folderId }));
  const fill = { horizontalAlignment: "fill", verticalAlignment: "fill" } as const;
  // A swatch's own size is its scale: small, so a Fill slot stretches it without sizing the box's content.
  const swatch = (id: string, parent: string, tint: readonly number[], layoutSlot: Record<string, unknown>, scale: readonly [number, number] = [0.1, 0.1]) =>
    ui(id, "2DMaterialComponent", { materialGuid: refs.overlayMaterial, tint: [...tint], layoutSlot }, at(0, 0, 0, scale[0], scale[1]), parent);

  const size = "ft-ui-size-box";
  caption(size, "Size Box", -480);
  add(layerActor(size, "Size Box", [
    ui(`${size}-box`, "2DSizeBoxComponent", { maxDesiredWidth: 180, minDesiredHeight: 60, ...padding4(6) }),
    swatch(`${size}-fill`, `${size}-box`, [0.25, 0.45, 0.8, 0.85], fill),
    ui(`${size}-text`, "2DTextComponent", text(refs, "Max Desired Width wraps this caption", 13.2, [0, 0], {
      alignment: "center", layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "center" },
    }), at(0, 0), `${size}-box`),
  ], { position: [-480, y], folderId }));

  const scale = "ft-ui-scale-box";
  caption(scale, "Scale Box", -240);
  add(layerActor(scale, "Scale Box", [
    ui(`${scale}-box`, "2DScaleBoxComponent", { width: 180, height: 90, stretch: "scaleToFit" }),
    ui(`${scale}-image`, "2DTextureComponent", { textureGuid: refs.icons.camera }, at(0, 0, 0, 1.6), `${scale}-box`),
  ], { position: [-240, y], folderId }));

  const wrap = "ft-ui-wrap-box";
  caption(wrap, "Wrap Box", 0);
  const chips = [0.5, 0.8, 0.4, 0.7, 0.6, 0.45];
  add(layerActor(wrap, "Wrap Box", [
    ui(`${wrap}-box`, "2DWrapBoxComponent", { width: 200, heightMode: "content", gap: 6, lineGap: 6, ...padding4(4) }),
    ...chips.map((width, index) => swatch(`${wrap}-chip-${index}`, `${wrap}-box`, [0.3 + index * 0.1, 0.5, 0.9 - index * 0.1, 0.9],
      index === chips.length - 1 ? { fillEmptySpace: true } : {}, [width, 0.22])),
  ], { position: [0, y], folderId }));

  const uniform = "ft-ui-uniform-grid";
  caption(uniform, "Uniform Grid", 240);
  add(layerActor(uniform, "Uniform Grid", [
    ui(`${uniform}-box`, "2DUniformGridComponent", {
      width: 160, height: 90, slotPaddingLeft: 3, slotPaddingTop: 3, slotPaddingRight: 3, slotPaddingBottom: 3,
    }),
    ...[0, 1, 2, 3, 4, 5].map((index) => swatch(`${uniform}-cell-${index}`, `${uniform}-box`, [0.9 - index * 0.12, 0.4 + index * 0.08, 0.5, 0.9],
      { ...fill, ...(index >= 3 ? { row: 1 } : {}), ...(index % 3 ? { column: index % 3 } : {}) })),
  ], { position: [240, y], folderId }));

  const grid = "ft-ui-grid-panel";
  caption(grid, "Grid Panel", 480);
  const label = (id: string, value: string, layoutSlot: Record<string, unknown>) =>
    ui(`${grid}-${id}`, "2DTextComponent", text(refs, value, 13.2, [0, 0], { layoutSlot: { horizontalAlignment: "left", ...layoutSlot } }), at(0, 0), `${grid}-box`);
  add(layerActor(grid, "Grid Panel", [
    ui(`${grid}-box`, "2DGridPanelComponent", { width: 200, heightMode: "content", columnFill: [0, 1], ...padding4(4) }),
    swatch(`${grid}-header-fill`, `${grid}-box`, [0.4, 0.3, 0.8, 0.85], { ...fill, columnSpan: 2 }),
    label("header", "Profile", { horizontalAlignment: "center", columnSpan: 2 }),
    label("name", "Name", { row: 1, paddingRight: 8 }),
    swatch(`${grid}-name-value`, `${grid}-box`, [0.25, 0.6, 0.45, 0.85], { ...fill, row: 1, column: 1, paddingTop: 3, paddingBottom: 3 }),
    label("level", "Level", { row: 2, paddingRight: 8 }),
    swatch(`${grid}-level-value`, `${grid}-box`, [0.8, 0.55, 0.2, 0.85], { ...fill, row: 2, column: 1, paddingTop: 3, paddingBottom: 3 }),
  ], { position: [480, y], folderId }));
}

/**
 * Inherited Opacity: `FT_UIFader`, an Overlay Box at Opacity 0.5 (its Begin Play fades it there from 1), holding an
 * opaque 9-slice backdrop, an icon whose transparent pixels cut it out, a translucent swatch and a label. Each draws at
 * its own Opacity times the box's, so the whole card fades as one.
 */
function addInheritedOpacity(refs: LayerRefs, add: AddActor): void {
  const folderId = "ft-ui-folder-opacity";
  const fader = "ft-ui-fader";
  add(classInstance(refs.classes.fader, fader, "Faded Card", { position: FADER_POSITION, folderId }));
  add(layerActor(`${fader}-backdrop`, "Faded Card Backdrop", [texturePanel(`${fader}-backdrop-panel`, refs.panelTexture)],
    { parentId: fader, scale: [0.1, 0.1], slot: { horizontalAlignment: "fill", verticalAlignment: "fill" } }));
  add(layerActor(`${fader}-icon`, "Faded Card Icon", [ui(`${fader}-icon-image`, "2DTextureComponent", { textureGuid: refs.icons.camera })],
    { parentId: fader, scale: [0.6, 0.6], slot: { horizontalAlignment: "left", verticalAlignment: "top", paddingLeft: 12, paddingTop: 10 } }));
  add(layerActor(`${fader}-swatch`, "Faded Card Swatch", [ui(`${fader}-swatch-quad`, "2DMaterialComponent", {
    materialGuid: refs.overlayMaterial, tint: [0.95, 0.4, 0.3, 1], opacity: 0.6,
  })], { parentId: fader, scale: [0.6, 0.6], slot: { horizontalAlignment: "right", verticalAlignment: "top", paddingRight: 12, paddingTop: 10 } }));
  add(layerActor(`${fader}-label`, "Faded Card Label", [
    ui(`${fader}-label-text`, "2DTextComponent", text(refs, "Opacity 0.5 fades all of this", 13.2, [0, 0], { bold: true, color: [1, 1, 1] })),
  ], { parentId: fader, slot: { horizontalAlignment: "center", verticalAlignment: "bottom", paddingBottom: 10 } }));
}

/**
 * `FT_UISlotCard`: a Size to Content 9-slice panel holding a Vertical Box with a header and a 2D Named Slot "Content".
 * Each instance's child actor asks for that slot (`layoutSlot.slotName`), so one card frames a label and the other a
 * swatch row, laid out in the slot below the header.
 */
async function saveSlotCard(ctx: FeatureTestContext, refs: ClassBase): Promise<PlacedClass> {
  const components = [
    ui("prefab-panel", "2DPanelComponent", {
      source: "texture", textureGuid: refs.panelTexture, ...margins(0.0625), tint: [0.12, 0.16, 0.24, 0.9], layoutContainer: { ...padding4(8), sizeToContent: true },
    }),
    ui("prefab-column", "2DVerticalBoxComponent", { widthMode: "content", heightMode: "content", gap: 4 }, undefined, "prefab-panel"),
    ui("prefab-header", "2DTextComponent", text(refs, "Named Slot", 14.4, [0, 0], { bold: true, color: [1, 0.86, 0.42], layoutSlot: { horizontalAlignment: "left" } }),
      undefined, "prefab-column"),
    ui("prefab-content", "2DNamedSlotComponent", { slotName: "Content", layoutSlot: { horizontalAlignment: "left" } }, undefined, "prefab-column"),
  ];
  return saveOverlayClass(ctx, NAMES.slotCard, "SceneLayerActor", components, classGraph({ nodes: [], edges: [], actorDefaults: { eventTick: "disabled" } }));
}

/** Two `FT_UISlotCard` instances beside the faded card, each with its own content in its Named Slot "Content". */
function addNamedSlots(refs: LayerRefs, add: AddActor): void {
  const folderId = "ft-ui-folder-named-slots";
  const card = "ft-ui-slot-card";
  add(classInstance(refs.classes.slotCard, `${card}-text`, "Slot Card With Text", { position: [-290, FADER_POSITION[1]], folderId }));
  add(layerActor(`${card}-text-label`, "Slot Card Label", [
    ui(`${card}-text-label-text`, "2DTextComponent", text(refs, "Text in the slot", 13.2, [0, 0], { color: [1, 1, 1] })),
  ], { parentId: `${card}-text`, slot: { slotName: "Content" } }));
  add(classInstance(refs.classes.slotCard, `${card}-swatches`, "Slot Card With Swatches", { position: [290, FADER_POSITION[1]], folderId }));
  add(layerActor(`${card}-swatches-row`, "Slot Card Swatches", [
    ui(`${card}-swatches-row-box`, "2DHorizontalBoxComponent", { widthMode: "content", heightMode: "content", gap: 4 }),
    ...[0, 1, 2].map((index) => ui(`${card}-swatches-row-${index}`, "2DMaterialComponent", {
      materialGuid: refs.overlayMaterial, tint: [0.3 + index * 0.25, 0.6, 0.9 - index * 0.25, 0.95],
    }, at(0, 0, 0, 0.3, 0.2), `${card}-swatches-row-box`)),
  ], { parentId: `${card}-swatches`, slot: { slotName: "Content" } }));
}

function padding4(value: number): Record<string, number> {
  return { paddingLeft: value, paddingTop: value, paddingRight: value, paddingBottom: value };
}

function addJoystickAndPainter(add: AddActor): void {
  const folderId = "ft-ui-folder-input";
  add(layerActor("ft-ui-joystick", "Joystick", [
    ui("ft-ui-joystick-stick", "2DJoystickComponent", {
      radius: 60,
      joystickRadius: 25.2,
      deadZone: 0.12,
      horizontalControl: "joystick-x",
      verticalControl: "joystick-y",
    }),
  ], { position: [-849, -438], folderId, canvas: anchors([0, 1]) }));
  add(layerActor("ft-ui-painter", "Painter", [
    ui("ft-ui-painter-canvas", "2DPainterComponent", {
      width: 192,
      height: 120,
      pixelsPerUnit: KNOBS.painterPixelsPerUnit,
      // Authored commands seed the canvas once; clearing every frame would erase them on the first tick.
      clearEachFrame: false,
      commands: painterCommands(),
    }),
  ], { position: [837, -438], folderId, canvas: anchors([1, 1]) }));
}

/** Painter coordinates are centered layer units, pixels (x ±96, y ±60, +Y up). */
function painterCommands(): PainterCommand[] {
  const full = Math.PI * 2;
  return [
    {
      kind: "draw",
      fill: true,
      stroke: true,
      fillRule: "nonzero",
      style: { fillColor: [0.1, 0.6, 1, 0.85], strokeColor: [1, 1, 1, 1], strokeWidth: 3, lineCap: "round", lineJoin: "round" },
      path: [
        { kind: "move", point: [-84, -36] },
        { kind: "line", point: [-24, 51] },
        { kind: "line", point: [36, -36] },
        { kind: "close" },
      ],
    },
    // A transparent hole punched through the triangle.
    {
      kind: "cutout",
      fillRule: "nonzero",
      path: [{ kind: "ellipse", center: [-24, -6], radius: [9, 9], rotation: 0, start: 0, end: full, clockwise: false }],
    },
    // Even-odd ring.
    {
      kind: "draw",
      fill: true,
      stroke: false,
      fillRule: "evenodd",
      style: { fillColor: [1, 0.45, 0.1, 1], strokeColor: [0, 0, 0, 1], strokeWidth: 0, lineCap: "butt", lineJoin: "miter" },
      path: [
        { kind: "ellipse", center: [57, 18], radius: [30, 30], rotation: 0, start: 0, end: full, clockwise: false },
        { kind: "close" },
        { kind: "move", point: [73.8, 18] },
        { kind: "ellipse", center: [57, 18], radius: [16.8, 16.8], rotation: 0, start: 0, end: full, clockwise: false },
        { kind: "close" },
      ],
    },
    // A square clipped to a circle mask.
    {
      kind: "pushMask",
      fillRule: "nonzero",
      path: [{ kind: "ellipse", center: [-66, 33], radius: [18, 18], rotation: 0, start: 0, end: full, clockwise: false }],
    },
    {
      kind: "draw",
      fill: true,
      stroke: false,
      fillRule: "nonzero",
      style: { fillColor: [1, 0.9, 0.2, 1], strokeColor: [0, 0, 0, 1], strokeWidth: 0, lineCap: "butt", lineJoin: "miter" },
      path: [
        { kind: "move", point: [-90, 9] },
        { kind: "line", point: [-51, 9] },
        { kind: "line", point: [-51, 57] },
        { kind: "line", point: [-90, 57] },
        { kind: "close" },
      ],
    },
    { kind: "popMask" },
    // Stroke-only curve along the bottom edge.
    {
      kind: "draw",
      fill: false,
      stroke: true,
      fillRule: "nonzero",
      style: { fillColor: [0, 0, 0, 0], strokeColor: [0.4, 1, 0.6, 1], strokeWidth: 3.6, lineCap: "round", lineJoin: "round" },
      path: [
        { kind: "move", point: [-90, -51] },
        { kind: "bezier", control1: [-60, -21], control2: [-30, -63], point: [0, -45] },
        { kind: "quadratic", control: [45, -18], point: [90, -51] },
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// FT_Badge

/**
 * One label on a Desired canvas at True Pixel Size with Root Top Right: the
 * canvas wraps the label wherever it is authored, and Play shows it at one
 * pixel per design pixel with its top right in the screen's top right.
 */
function badgeLayer(refs: LayerRefs): SerializedSceneLayer {
  const layer: SerializedSceneLayer = { ...createDefaultSceneLayer(), name: NAMES.badge };
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "desired", rootAnchor: "topRight", scaling: "truePixelSize" };
  addLayerActor(layer, layerActor("ft-ui-badge", "Badge", [
    ui("ft-ui-badge-text", "2DTextComponent", text(refs, "True Pixel Size", 16, [150, 22], {
      alignment: "right",
      color: [0.75, 0.95, 1],
      outline: 1,
      outlineColor: [0.05, 0.08, 0.2],
    })),
  ], { position: [300, 200] }));
  return layer;
}

// ---------------------------------------------------------------------------
// FT_OverlayPhysics

/**
 * Physics-enabled layer: its own 2D world with the layer's gravity. A static
 * pit (floor and two walls) catches dynamic icon boxes dropped at the bottom
 * center of the screen; nothing here collides with the 3D world. A counter
 * above the pit queries this layer's world (not the main Scene's) for them.
 */
function overlayPhysicsLayer(refs: LayerRefs): SerializedSceneLayer {
  const layer: SerializedSceneLayer = { ...createDefaultSceneLayer(), name: NAMES.overlayPhysics };
  layer.settings.physicsEnabled = true;
  // A Custom canvas of 3200 x 1800 px, the layer units its physics is laid out in, fitted to the screen as a Fullscreen
  // canvas is. Layer physics runs in pixels: the default gravity is 981 px/s² down.
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 3200, height: 1800 } };
  const add = (actor: SerializedActor) => addLayerActor(layer, actor);
  const icons = [refs.icons.default, refs.icons.camera, refs.icons.audio, refs.icons.navmesh];
  const solid = (id: string, name: string, x: number, y: number, scaleX: number, scaleY: number) =>
    add(layerActor(id, name, [
      ui(`${id}-quad`, "2DMaterialComponent", { materialGuid: refs.overlayMaterial, tint: [0.6, 0.65, 0.8, 0.9] }),
      body(`${id}-body`, "static"),
      // The material's 100 px square, scaled by the actor scale (collider shapes follow actor scale).
      boxCollider(`${id}-collider`, OVERLAY_SURFACE_SIZE / 2),
    ], { position: [x, y], scale: [scaleX, scaleY] }));
  solid("ft-ui-physics-floor", "Physics Floor", 0, -555, 5.2, 0.2);
  solid("ft-ui-physics-wall-left", "Physics Wall Left", -260, -500, 0.2, 1.1);
  solid("ft-ui-physics-wall-right", "Physics Wall Right", 260, -500, 0.2, 1.1);
  for (let index = 0; index < KNOBS.overlayPhysicsBoxes; index += 1) {
    const id = `ft-ui-physics-box-${index + 1}`;
    // 64 px icons; the 0.7 actor scale also scales the 32 px half extents.
    add(layerActor(id, `Physics Box ${index + 1}`, [
      ui(`${id}-image`, "2DTextureComponent", { textureGuid: icons[index % icons.length]! }),
      body(`${id}-body`, "dynamic"),
      boxCollider(`${id}-collider`, 32),
    ], {
      position: [-160 + (index % 4) * 105, -240 + Math.floor(index / 4) * 80],
      scale: [0.7, 0.7],
      rotationDeg: (index * 23) % 45,
    }));
  }
  add(classInstance(refs.classes.pitCounter, "ft-ui-physics-pit-counter", "Pit Counter", { position: [0, -400] }));
  // Anchored to the top-right corner, so on a screen of another shape its canvas place and its drawn one differ.
  add(classInstance(refs.classes.cameraRig, "ft-ui-physics-camera-rig", "Camera Rig", { position: [1400, 750], canvas: anchors([1, 0]) }));
  return layer;
}

/** The pit FT_UIPitCounter watches, centered on the floor's top edge. */
const PIT = { center: [0, -500] as const, radius: 260, boxes: 8, settleSeconds: 1.5 } as const;

/**
 * Tick runs Sphere Overlap Actors (Dynamic) over the pit. A Scene Layer
 * actor's query reads its own layer's world, so it counts the layer's boxes
 * and never the main Scene's bodies at the same coordinates. The label is set
 * only when the count changes. 1.5 s after Begin Play it asserts all 8 boxes are in
 * the pit (they settle by 0.5 s; the count is deterministic).
 */
async function savePitCounter(ctx: FeatureTestContext, refs: ClassBase): Promise<PlacedClass> {
  const shown = varMember("ft-ui-var-pit-shown", "Shown", "int", -1, { category: "Pit Counter" });
  const components = [
    ui("prefab-label", "2DTextComponent", text(refs, "In pit: 0", 24, [240, 30], { alignment: "center", bold: true }),
      at(0, 0)),
  ];
  const graph = classGraph({
    members: [shown],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      gNode("center", "vector.make3", 0, 200, { "default:x": PIT.center[0], "default:y": PIT.center[1], "default:z": 0 }),
      gNode("overlap", "physics.sphereOverlap", 240, 0, { "default:radius": PIT.radius, "default:channel": "Dynamic" }),
      getVar("get-shown", shown, 240, 300),
      gNode("changed", "math.notEquals", 480, 220),
      gNode("branch", "flow.branch", 680, 0),
      setVar("set-shown", shown, 900, 0),
      gNode("format", "string.format", 1120, 200, { "default:format": "In pit: {count}" }),
      ...setTextNodes(1360, 0),
      // Every box has landed in the pit well within its settle time; the count is the same in every run.
      gNode("begin", "flow.event.beginPlay", 0, 500),
      gNode("settle", "timers.delay", 240, 500, { "default:duration": PIT.settleSeconds }),
      gNode("settled", "physics.sphereOverlap", 480, 500, { "default:radius": PIT.radius, "default:channel": "Dynamic" }),
      gNode("assert-settled", "debug.assertEqual", 720, 500, { "default:expected": PIT.boxes, "default:message": "Sphere Overlap Actors did not count every box in the overlay pit" }),
      printString("heard", 960, 500, `FT_UIPitCounter counted ${PIT.boxes} boxes in the pit`),
    ],
    edges: [
      gExec("begin", "settle"),
      gExec("settle", "settled"),
      gWire("center", "out", "settled", "center"),
      gExec("settled", "assert-settled"),
      gWire("settled", "count", "assert-settled", "actual"),
      gExec("assert-settled", "heard"),
      gWire("tick", "execOut", "overlap", "execIn"),
      gWire("center", "out", "overlap", "center"),
      gWire("overlap", "execOut", "branch", "execIn"),
      gWire("overlap", "count", "changed", "a"),
      gWire("get-shown", "value", "changed", "b"),
      gWire("changed", "out", "branch", "condition"),
      gWire("branch", "true", "set-shown", "execIn"),
      gWire("overlap", "count", "set-shown", "value"),
      gWire("set-shown", "execOut", "set-text", "exec"),
      gWire("set-shown", "out", "format", "arg:count"),
      ...setTextEdges("format"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: NAMES.pitCounter, parentClass: "SceneLayerActor", graph });
  return { ref, components };
}

/**
 * A Progress Bar that Event Tick sweeps 0 → 1 → 0 every 4 s: Phase advances by Delta Seconds × Rate and Set Value
 * writes the sweep each frame (`FEATURE_TEST_FRAME_METER_FORMULA`, shared with `FT_PhysTickMeter`). The bar moves by
 * the same amount per second at any frame rate, and as smoothly as frames are presented. Nothing prints.
 */
/** `FT_UIFader`: an Overlay Box at Opacity 0.5; Begin Play tweens it there from 1 with Tween 2D Opacity. */
async function saveFader(ctx: FeatureTestContext): Promise<PlacedClass> {
  const components = [ui("prefab-box", "2DOverlayBoxComponent", { width: FADER_SIZE.width, height: FADER_SIZE.height, opacity: 0.5 })];
  const graph = classGraph({
    components,
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("box", "component.getNamed", 0, 200, { componentClassId: "2DOverlayBoxComponent", implicitSelf: true }),
      gNode("fade", "tween.opacity", 240, 0, { "default:a": 1, "default:b": 0.5, "default:duration": 1.5, "default:curve": "linear" }),
    ],
    edges: [gExec("begin", "fade"), gWire("box", "out", "fade", "target")],
    actorDefaults: { eventTick: "disabled" },
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: NAMES.fader, parentClass: "SceneLayerActor", graph });
  return { ref, components };
}

async function saveFrameMeter(ctx: FeatureTestContext, refs: ClassBase): Promise<PlacedClass> {
  const phase = varMember("ft-ui-var-frame-meter-phase", "Phase", "float", 0, { category: "Frame Meter" });
  const rate = varMember("ft-ui-var-frame-meter-rate", "Rate", "float", FEATURE_TEST_FRAME_METER_RATE, { category: "Frame Meter" });
  const setValue = engineFunction("2DProgressBarComponent", "Set Value");
  const components = [
    ui("prefab-bar", "2DProgressBarComponent", {
      width: 234,
      height: 18,
      min: 0,
      max: 1,
      value: 0,
      fillMaterialGuid: refs.overlayMaterial,
      trackMaterialGuid: refs.uiMaterials.roundedPanelInstance,
    }, at(0, 0)),
  ];
  const graph = classGraph({
    members: [phase, rate],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      getVar("get-phase", phase, 0, 160),
      getVar("get-rate", rate, 0, 260),
      gNode("sweep", "math.expression", 240, 160, { formula: FEATURE_TEST_FRAME_METER_FORMULA }),
      setVar("set-phase", phase, 480, 0),
      gNode("bar", "component.getNamed", 480, 300, { componentClassId: "2DProgressBarComponent", implicitSelf: true }),
      gNode("set-value", "functions.call", 720, 0, {
        functionName: setValue.name,
        classId: "2DProgressBarComponent",
        implicitSelf: false,
        pins: setValue.pins.map((pin) => ({ ...pin })),
        runtime: setValue.runtime,
      }),
    ],
    edges: [
      gExec("tick", "set-phase"),
      gWire("set-phase", "execOut", "set-value", "exec"),
      gWire("get-phase", "value", "sweep", "in_P"),
      gWire("tick", "deltaSeconds", "sweep", "in_D"),
      gWire("get-rate", "value", "sweep", "in_Rate"),
      gWire("sweep", "out_Next", "set-phase", "value"),
      gWire("bar", "out", "set-value", "target"),
      gWire("sweep", "out_Fill", "set-value", "value"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: NAMES.frameMeter, parentClass: "SceneLayerActor", graph });
  return { ref, components };
}

/**
 * Begin Play moves this layer's Layer Camera (Get Layer Camera on Self)
 * through each of its members: it tweens Camera Location, Zoom and Rotation
 * from their current values (Get nodes into A), then sets them back and adds
 * a Camera Offset so the pit ends where it was authored.
 */
async function saveCameraRig(ctx: FeatureTestContext): Promise<PlacedClass> {
  const shakes = featureTestCameraShakes(ctx);
  const seconds = { "default:duration": KNOBS.cameraTweenSeconds, "default:curve": "sineInOut" };
  const offset = engineFunction("LayerCamera", "Add Camera Offset");
  const authoredOrder = varMember("ft-ui-var-rig-authored-order", "AuthoredOrder", "int", 0, { category: "Camera Rig" });
  const graph = classGraph({
    members: [authoredOrder],
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      layerCameraNode("camera", 0, 200),
      cameraVariableNode("location", "get", "location", 240, 300),
      cameraVariableNode("zoom", "get", "zoom", 480, 300),
      cameraVariableNode("rotation", "get", "rotation", 720, 300),
      gNode("pan", "tween.layerCameraLocation", 240, 0, { ...seconds, "default:b": { x: 0, y: -60 } }),
      // Zoom eases along the project's custom easing curve.
      gNode("zoom-in", "tween.layerCameraZoom", 480, 0, { ...seconds, "default:curve": customEasingCurve(FEATURE_TEST_EASING_CURVE_CLASS), "default:b": 1.15 }),
      gNode("turn", "tween.layerCameraRotation", 720, 0, { ...seconds, "default:b": 4 }),
      cameraVariableNode("reset-rotation", "set", "rotation", 960, 0, { "default:value": 0 }),
      cameraVariableNode("reset-zoom", "set", "zoom", 1200, 0, { "default:value": 1 }),
      cameraVariableNode("reset-location", "set", "location", 1440, 0, { "default:value": { x: 0, y: -30 } }),
      gNode("offset", "functions.call", 1680, 0, {
        functionName: offset.name,
        classId: "LayerCamera",
        pins: offset.pins.map((pin) => ({ ...pin })),
        runtime: offset.runtime,
        "default:delta": { x: 0, y: 30 },
      }),
      // The rig's own layer shakes once its camera has moved: Play Camera Shake on Scene Layer.
      gNode("own-layer", "scene-layer.getOwningSceneLayer", 1920, 200),
      gNode("layer-shake", "camera.playShakeOnSceneLayer", 1920, 0, { "default:shake": shakes.hit, "default:scale": 0.3 }),
      // Set Scene Layer Z-Order re-sorts the layers (draw, pointer and focus order); the pit keeps the order it was
      // created with, read by Get Scene Layer Z-Order.
      gNode("layer-order", "scene-layer.getSceneLayerZOrder", 2160, 200),
      gNode("reorder", "scene-layer.setSceneLayerZOrder", 2160, 0),
      // On Begin Play, Set Scene Layer Z-Order reads back: one above the layer's order, then that order again.
      setVar("keep-order", authoredOrder, 2400, 0),
      getVar("kept-order", authoredOrder, 2400, 200),
      gNode("order-above", "math.add", 2640, 200, { aType: "int", bType: "int", "default:b": 1 }),
      gNode("raise", "scene-layer.setSceneLayerZOrder", 2640, 0),
      gNode("raised-order", "scene-layer.getSceneLayerZOrder", 2880, 200),
      gNode("assert-raised", "debug.assertEqual", 2880, 0, { "default:message": "Get Scene Layer Z-Order did not read back the Z-Order Set Scene Layer Z-Order gave" }),
      gNode("restore", "scene-layer.setSceneLayerZOrder", 3120, 0),
      gNode("restored-order", "scene-layer.getSceneLayerZOrder", 3360, 200),
      gNode("assert-restored", "debug.assertEqual", 3360, 0, { "default:message": "Get Scene Layer Z-Order did not read back the authored Z-Order" }),
      // Its own location, its place on the canvas, goes to where the view draws it and back.
      gNode("own-place", "transform.getWorldLocation", 3600, 200),
      gNode("drawn-place", "scene-layer.canvasToDrawnLocation", 3840, 200),
      gNode("canvas-place", "scene-layer.drawnToCanvasLocation", 4080, 200),
      gNode("place-error", "vector.distance3", 4320, 200),
      gNode("place-kept", "math.less", 4560, 200, { "default:b": 0.01 }),
      gNode("assert-place", "debug.assert", 4560, 0, { "default:message": "Drawn to Canvas Location did not return the place Canvas to Drawn Location was given" }),
      printString("converted", 4800, 0, "FT_UICameraRig converted its canvas place to where it is drawn and back"),
      printString("heard", 3600, 0, "FT_UICameraRig set its layer's Z-Order and read it back"),
    ],
    edges: [
      // First the Z-Order round trip (within the headless gate's three seconds), then the camera moves.
      gExec("begin", "keep-order"),
      ...gChain("heard", "assert-place", "converted", "pan"),
      gWire("own-place", "out", "drawn-place", "location"),
      gWire("drawn-place", "out", "canvas-place", "location"),
      gWire("own-place", "out", "place-error", "a"),
      gWire("canvas-place", "out", "place-error", "b"),
      gWire("place-error", "out", "place-kept", "a"),
      gWire("place-kept", "out", "assert-place", "condition"),
      ...gChain("pan", "zoom-in", "turn", "reset-rotation", "reset-zoom", "reset-location"),
      gWire("reset-location", "execOut", "offset", "exec"),
      gWire("offset", "then", "layer-shake", "execIn"),
      gWire("own-layer", "out", "layer-shake", "sceneLayer"),
      gWire("layer-shake", "execOut", "reorder", "execIn"),
      gWire("own-layer", "out", "layer-order", "layer"),
      gWire("own-layer", "out", "reorder", "layer"),
      gWire("layer-order", "zOrder", "reorder", "zOrder"),
      gWire("layer-order", "zOrder", "keep-order", "value"),
      gExec("keep-order", "raise"),
      gWire("kept-order", "value", "order-above", "a"),
      gWire("order-above", "out", "raise", "zOrder"),
      gExec("raise", "assert-raised"),
      gWire("raised-order", "zOrder", "assert-raised", "actual"),
      gWire("order-above", "out", "assert-raised", "expected"),
      gExec("assert-raised", "restore"),
      gWire("kept-order", "value", "restore", "zOrder"),
      gExec("restore", "assert-restored"),
      gWire("restored-order", "zOrder", "assert-restored", "actual"),
      gWire("kept-order", "value", "assert-restored", "expected"),
      gExec("assert-restored", "heard"),
      ...["raise", "raised-order", "restore", "restored-order"].map((target) => gWire("own-layer", "out", target, "layer")),
      ...["location", "zoom", "rotation", "reset-rotation", "reset-zoom", "reset-location", "offset", "pan", "zoom-in", "turn"]
        .map((target) => gWire("camera", "value", target, "target")),
      gWire("location", "value", "pan", "a"),
      gWire("zoom", "value", "zoom-in", "a"),
      gWire("rotation", "value", "turn", "a"),
    ],
  });
  return saveOverlayClass(ctx, NAMES.cameraRig, "SceneLayerActor", [], graph);
}

/** Get of the inherited SceneLayerActor `Layer Camera` on Self: its own layer's camera. */
function layerCameraNode(id: string, x: number, y: number): GraphNode {
  const variable = engineScriptApiFor("SceneLayerActor")?.variables?.find((entry) => entry.propertyKey === "layerCamera");
  if (!variable) throw new Error("SceneLayerActor has no Layer Camera variable.");
  return gNode(id, "variables.get", x, y, {
    variableName: variable.name,
    variableId: `engine:SceneLayerActor:var:${variable.propertyKey}`,
    scope: "member",
    implicitSelf: true,
    typeId: variable.typeId,
    typeClassId: variable.typeClassId,
    classId: "SceneLayerActor",
    propertyKey: variable.propertyKey,
    getOnly: true,
  });
}

/** Get or Set of a Layer Camera's Camera Location, Rotation or Zoom; its Target is the Layer Camera. */
function cameraVariableNode(id: string, access: "get" | "set", propertyKey: string, x: number, y: number,
  extra: Record<string, unknown> = {}): GraphNode {
  const variable = engineScriptApiFor("LayerCamera")?.variables?.find((entry) => entry.propertyKey === propertyKey);
  if (!variable) throw new Error(`LayerCamera has no ${propertyKey} variable.`);
  return gNode(id, access === "get" ? "variables.get" : "variables.set", x, y, {
    variableName: variable.name,
    variableId: `engine:LayerCamera:var:${variable.propertyKey}`,
    scope: "member",
    typeId: variable.typeId,
    classId: "LayerCamera",
    propertyKey: variable.propertyKey,
    ...extra,
  });
}

function body(id: string, motionType: "static" | "dynamic"): SerializedComponent {
  return comp(id, "RigidBodyComponent", { motionType, mass: 1 }, undefined, { physicsWorld: "2d" });
}

function boxCollider(id: string, half: number): SerializedComponent {
  return comp(id, "ColliderComponent", {
    shape: { kind: "box2d", halfExtents: { x: half, y: half } },
    friction: 0.6,
    restitution: 0.2,
  }, undefined, { physicsWorld: "2d" });
}

// ---------------------------------------------------------------------------
// Classes

type ClassBase = Omit<LayerRefs, "classes" | "timeline" | "richText">;

/** Virtualized List row: Begin Play writes `Row <Item Index>` into its label. */
async function saveListItem(ctx: FeatureTestContext, refs: ClassBase): Promise<PlacedClass> {
  const components = [
    ui("prefab-background", "2DMaterialComponent", {
      materialGuid: refs.overlayMaterial,
      tint: [0.2, 0.32, 0.5, 0.85],
    }, sized(LIST.width, LIST.itemHeight)),
    ui("prefab-label", "2DTextComponent", text(refs, "Row", 13.2, [228, 16.8]), at(0, 0)),
  ];
  return saveOverlayClass(ctx, NAMES.listItem, "SceneLayerActor", components, itemLabelGraph("Row {index}"));
}

/** Virtualized Grid cell: an icon with its Item Index underneath. */
async function saveGridItem(ctx: FeatureTestContext, refs: ClassBase): Promise<PlacedClass> {
  const components = [
    ui("prefab-icon", "2DTextureComponent", { textureGuid: refs.icons.navmesh }, at(0, 3, 0, 0.45)),
    ui("prefab-label", "2DTextComponent", text(refs, "#", 10.8, [36, 13.2], { alignment: "center", outline: 0.6 }),
      at(0, -12)),
  ];
  return saveOverlayClass(ctx, NAMES.gridItem, "SceneLayerActor", components, itemLabelGraph("#{index}"));
}

/** Switcher card: On Scene Layer Actor Switched to writes its slot index into the label. */
/** A card Class's Emphasis variable's member id (member ids are unique across the project). */
function cardEmphasisId(name: string): string {
  return `ft-ui-var-${name.toLowerCase()}-emphasis`;
}

/** The cards' Emphasis: the variable's default, and what the Card Switcher's Card B entry starts it at. */
const CARD_EMPHASIS = { default: 0.5, cardB: 0.75 } as const;

/** The line a card prints once it has checked the Emphasis it was switched in with (the gate requires Card B's). */
function featureTestCardEmphasisLine(name: string, emphasis: number): string {
  return `${name} was switched in with Emphasis ${emphasis}`;
}

async function saveCard(
  ctx: FeatureTestContext,
  refs: ClassBase,
  name: string,
  label: string,
  tint: Rgba,
  expectedEmphasis: number,
): Promise<PlacedClass> {
  const emphasis = varMember(cardEmphasisId(name), "Emphasis", "float", CARD_EMPHASIS.default);
  const components = [
    ui("prefab-background", "2DMaterialComponent", { materialGuid: refs.overlayMaterial, tint },
      sized(CARD.width, CARD.height)),
    ui("prefab-label", "2DTextComponent", text(refs, label, 15.6, [162, 19.2], { alignment: "center", bold: true }),
      at(0, 0)),
  ];
  const nodes = [
    gNode("switched-to", "flow.event.sceneLayerActorSwitchedTo", 0, 0),
    gNode("format", "string.format", 280, 160, { "default:format": `${label} (slot {slot})` }),
    ...setTextNodes(540, 0),
    // The Switcher spawned this card with its entry's values: Emphasis is what the entry (or the default) says.
    getVar("get-emphasis", emphasis, 800, 200),
    gNode("assert-emphasis", "debug.assertEqual", 1060, 0, {
      "default:expected": expectedEmphasis, "default:message": `${name} was switched in with the wrong Emphasis`,
    }),
    printString("heard-emphasis", 1320, 0, featureTestCardEmphasisLine(name, expectedEmphasis)),
  ];
  const graph = classGraph({
    // How strongly the card shows; a Switcher entry can start its card with its own value.
    members: [emphasis],
    nodes,
    edges: [
      gWire("switched-to", "execOut", "set-text", "exec"),
      gWire("set-text", "then", "assert-emphasis", "execIn"),
      gExec("assert-emphasis", "heard-emphasis"),
      gWire("get-emphasis", "value", "assert-emphasis", "actual"),
      gWire("switched-to", "index", "format", "arg:slot"),
      ...setTextEdges("format"),
    ],
    actorDefaults: { eventTick: "disabled" },
  });
  return saveOverlayClass(ctx, name, "SceneLayerActor", components, graph);
}

/**
 * SceneLayerActorSwitcher subclass: a frame the active card spawns into.
 * Tick accumulates time and every interval a Flip Flop swaps card B / card A
 * through Switch Scene Layer Actor (called on Self).
 */
async function saveSwitcher(ctx: FeatureTestContext, refs: ClassBase): Promise<PlacedClass> {
  const switchFn = engineFunction("SceneLayerActorSwitcher", "Switch Scene Layer Actor");
  const elapsed = varMember("ft-ui-var-elapsed", "Elapsed", "float", 0, { category: "Switcher" });
  const interval = varMember("ft-ui-var-interval", "Interval", "float", KNOBS.switchIntervalSeconds, { category: "Switcher" });
  const switchTo = (id: string, x: number, y: number, index: number) =>
    gNode(id, "functions.call", x, y, {
      functionName: switchFn.name,
      classId: "SceneLayerActorSwitcher",
      implicitSelf: true,
      pins: switchFn.pins.map((pin) => ({ ...pin })),
      runtime: switchFn.runtime,
      "default:index": index,
    });
  const components = [
    ui("prefab-frame", "2DMaterialComponent", {
      materialGuid: refs.overlayMaterial,
      tint: [0.12, 0.12, 0.18, 0.7],
    }, sized(CARD.width + 9, CARD.height + 6)),
  ];
  const graph = classGraph({
    members: [elapsed, interval],
    components,
    nodes: [
      gNode("tick", "flow.event.tick", 0, 0),
      getVar("get-elapsed", elapsed, 0, 200),
      gNode("advance", "math.add", 220, 200),
      setVar("set-elapsed", elapsed, 420, 0),
      getVar("get-interval", interval, 420, 300),
      gNode("due", "math.greaterEqual", 660, 220),
      gNode("branch", "flow.branch", 860, 0),
      setVar("reset-elapsed", elapsed, 1080, 0, 0),
      gNode("flip", "flow.flipFlop", 1320, 0),
      switchTo("show-b", 1560, -100, 1),
      switchTo("show-a", 1560, 120, 0),
    ],
    edges: [
      gWire("tick", "execOut", "set-elapsed", "execIn"),
      gWire("get-elapsed", "value", "advance", "a"),
      gWire("tick", "deltaSeconds", "advance", "b"),
      gWire("advance", "out", "set-elapsed", "value"),
      gWire("set-elapsed", "execOut", "branch", "execIn"),
      gWire("set-elapsed", "out", "due", "a"),
      gWire("get-interval", "value", "due", "b"),
      gWire("due", "out", "branch", "condition"),
      gWire("branch", "true", "reset-elapsed", "execIn"),
      gWire("reset-elapsed", "execOut", "flip", "execIn"),
      gWire("flip", "a", "show-b", "exec"),
      gWire("flip", "b", "show-a", "exec"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: NAMES.switcher, parentClass: "SceneLayerActorSwitcher", graph });
  return { ref, components };
}

/** 2D Button with initial focus: On Click increments Clicks and shows the count. */
async function saveClickButton(ctx: FeatureTestContext, refs: ClassBase): Promise<PlacedClass> {
  const clicks = varMember("ft-ui-var-clicks", "Clicks", "int", 0, { category: "Button" });
  const components = [
    ui("prefab-background", "2DMaterialComponent", {
      materialGuid: refs.overlayMaterial,
      tint: [0.25, 0.6, 1, 1],
    }, sized(BUTTON.width, BUTTON.height)),
    // Its hit area is its background's rectangle, so the button lays out as one 156 × 42 px element in its row.
    comp("prefab-button", "2DButtonComponent", { focusInitial: true }, sized(BUTTON.width, BUTTON.height), { name: "Button" }),
    ui("prefab-label", "2DTextComponent", text(refs, "Click Me", 15.6, [150, 19.2], { alignment: "center", bold: true }),
      at(0, 0)),
  ];
  const graph = classGraph({
    members: [clicks],
    components,
    nodes: [
      gNode("click", "flow.event.onClick", 0, 0, {
        componentId: "prefab-button",
        eventQualifier: "Button",
        title: "Event On Click (Button)",
      }),
      getVar("get-clicks", clicks, 0, 200),
      gNode("plus-one", "math.add", 220, 200, { aType: "int", bType: "int", "default:b": 1 }),
      setVar("set-clicks", clicks, 420, 0),
      gNode("format", "string.format", 640, 200, { "default:format": "Clicked {count}" }),
      ...setTextNodes(900, 0),
      // Begin Play pops the button in through its Render Transform (drawn only: its hit area never moves), then
      // settles a slight turn and reads it back.
      gNode("begin", "flow.event.beginPlay", 0, 600),
      gNode("pop", "tween.renderTransformScale", 240, 600, {
        "default:a": { x: 0.8, y: 0.8 }, "default:b": { x: 1, y: 1 }, "default:duration": 0.4, "default:curve": "backOut",
      }),
      gNode("settle", "scene-layer.setRenderTransformRotation", 480, 600, { "default:value": -2 }),
      gNode("read", "scene-layer.getRenderTransform", 480, 800),
      gNode("check-turn", "debug.assertEqual", 720, 600, {
        "default:expected": -2, "default:message": "Get Render Transform did not read back the Render Rotation Set Render Transform Rotation wrote",
      }),
      // The slotted button lifts itself over its row (Set Actor Z-Order on Self; its slot places only X and Y) and reads
      // its order back.
      gNode("lift", "scene-layer.setActorZOrder", 960, 600, { "default:zOrder": 2 }),
      gNode("read-order", "scene-layer.getActorZOrder", 960, 800),
      gNode("check-order", "debug.assertEqual", 1200, 600, {
        "default:expected": 2, "default:message": "Get Actor Z-Order did not read back the Z-Order Set Actor Z-Order wrote",
      }),
    ],
    edges: [
      gWire("begin", "execOut", "pop", "execIn"),
      gWire("pop", "execOut", "settle", "execIn"),
      gWire("settle", "execOut", "check-turn", "execIn"),
      gWire("read", "rotation", "check-turn", "actual"),
      gWire("check-turn", "execOut", "lift", "execIn"),
      gWire("lift", "execOut", "check-order", "execIn"),
      gWire("read-order", "zOrder", "check-order", "actual"),
      gWire("click", "execOut", "set-clicks", "execIn"),
      gWire("get-clicks", "value", "plus-one", "a"),
      gWire("plus-one", "out", "set-clicks", "value"),
      gWire("set-clicks", "execOut", "set-text", "exec"),
      gWire("set-clicks", "out", "format", "arg:count"),
      ...setTextEdges("format"),
    ],
    actorDefaults: { eventTick: "disabled" },
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: NAMES.clickButton, parentClass: "SceneLayerActor", graph });
  return { ref, components };
}

async function saveOverlayClass(
  ctx: FeatureTestContext,
  name: string,
  parentClass: "SceneLayerActor",
  components: SerializedComponent[],
  graph: SerializedGraph,
): Promise<PlacedClass> {
  const ref = await ctx.saveClass({ folder: FOLDER, name, parentClass, graph: { ...graph, components } });
  return { ref, components };
}

/** The Form Column's Text Input holds at most this many characters, and confirms itself when it holds them all. */
const TEXT_FIELD_MAX_LENGTH = 24;

/**
 * The Form Column's 2D Text Input as a Class: Event On Focus Activate (the Activate Input on the focused field, a gamepad's
 * bottom face button included) calls Begin Editing, so the field takes typing without a tap, and Event On UI Text Changed
 * calls End Editing once the text is as long as Maximum Length, which confirms it as Enter does.
 */
async function saveTextField(ctx: FeatureTestContext): Promise<PlacedClass> {
  const components = [
    comp("prefab-control", "2DTextInputComponent", {
      width: 246, height: 30, fontSize: 16.8, text: "FeatureTest", placeholder: "Type here", inputType: "email", maxLength: TEXT_FIELD_MAX_LENGTH,
    }, undefined, { name: "Field" }),
  ];
  const call = (id: string, x: number, y: number, name: string) => {
    const fn = engineFunction("2DTextInputComponent", name);
    return gNode(id, "functions.call", x, y, {
      functionName: fn.name, classId: "2DTextInputComponent", implicitSelf: false, pins: fn.pins.map((pin) => ({ ...pin })), runtime: fn.runtime,
    });
  };
  const fieldEvent = (id: string, type: string, name: string, y: number) =>
    gNode(id, type, 0, y, { componentId: "prefab-control", eventQualifier: "Field", title: `Event ${name} (Field)` });
  return saveOverlayClass(ctx, NAMES.textField, "SceneLayerActor", components, classGraph({
    nodes: [
      gNode("field", "component.getNamed", 0, 200, { componentClassId: "2DTextInputComponent", implicitSelf: true }),
      fieldEvent("activate", "flow.event.focusActivate", "On Focus Activate", 0),
      call("begin-editing", 320, 0, "Begin Editing"),
      fieldEvent("changed", "flow.event.uiTextChanged", "On UI Text Changed", 400),
      gNode("length", "string.length", 320, 560),
      gNode("full", "math.greaterEqual", 560, 560, { "default:b": TEXT_FIELD_MAX_LENGTH }),
      gNode("when-full", "flow.branch", 800, 400),
      call("end-editing", 1040, 400, "End Editing"),
    ],
    edges: [
      gWire("activate", "execOut", "begin-editing", "exec"),
      gWire("field", "out", "begin-editing", "target"),
      gWire("changed", "execOut", "when-full", "execIn"),
      gWire("changed", "text", "length", "in"),
      gWire("length", "out", "full", "a"),
      gWire("full", "out", "when-full", "condition"),
      gWire("when-full", "true", "end-editing", "exec"),
      gWire("field", "out", "end-editing", "target"),
    ],
    actorDefaults: { eventTick: "disabled" },
  }));
}

/** Begin Play: format the native Item Index (set by virtualization) into the label. */
function itemLabelGraph(format: string): SerializedGraph {
  return classGraph({
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      itemIndexNode("item-index", 0, 200),
      gNode("format", "string.format", 280, 200, { "default:format": format }),
      ...setTextNodes(540, 0),
    ],
    edges: [
      gWire("begin", "execOut", "set-text", "exec"),
      gWire("item-index", "value", "format", "arg:index"),
      ...setTextEdges("format"),
    ],
    actorDefaults: { eventTick: "disabled" },
  });
}

/** Get of the inherited SceneLayerActor `Item Index` variable on Self. */
function itemIndexNode(id: string, x: number, y: number): GraphNode {
  const variable = engineScriptApiFor("SceneLayerActor")?.variables?.find((entry) => entry.propertyKey === "itemIndex");
  if (!variable) throw new Error("SceneLayerActor has no Item Index variable.");
  return gNode(id, "variables.get", x, y, {
    variableName: variable.name,
    variableId: `engine:SceneLayerActor:var:${variable.propertyKey}`,
    scope: "member",
    implicitSelf: true,
    typeId: variable.typeId,
    classId: "SceneLayerActor",
    propertyKey: variable.propertyKey,
    getOnly: true,
  });
}

/** `label` (first 2D Text on Self) and a Set Text call wired to it; `set-text` takes exec and text. */
function setTextNodes(x: number, y: number): GraphNode[] {
  const setText = engineFunction("2DTextComponent", "Set Text");
  return [
    gNode("label", "component.getNamed", x, y + 200, { componentClassId: "2DTextComponent", implicitSelf: true }),
    gNode("set-text", "functions.call", x + 260, y, {
      functionName: setText.name,
      classId: "2DTextComponent",
      implicitSelf: false,
      pins: setText.pins.map((pin) => ({ ...pin })),
      runtime: setText.runtime,
    }),
  ];
}

function setTextEdges(textSource: string) {
  return [gWire("label", "out", "set-text", "target"), gWire(textSource, "out", "set-text", "text")];
}

/** A call of 2D Rich Text function `name` on a wired component; `exec` in, `then` out. */
function richTextCall(id: string, x: number, y: number, name: string): GraphNode {
  const fn = engineFunction("2DRichTextComponent", name);
  return gNode(id, "functions.call", x, y, {
    functionName: fn.name,
    classId: "2DRichTextComponent",
    implicitSelf: false,
    pins: fn.pins.map((pin) => ({ ...pin })),
    runtime: fn.runtime,
  });
}

function engineFunction(classId: string, name: string): EngineScriptFunction {
  const fn = engineScriptApiFor(classId)?.functions?.find((entry) => entry.name === name);
  if (!fn) throw new Error(`${classId} has no "${name}" function.`);
  return fn;
}

// ---------------------------------------------------------------------------
// Input

/** Touch rows let the HUD joystick drive the Basic 3D `Move` axis (x and y). */
async function bindJoystickToMove(ctx: FeatureTestContext): Promise<void> {
  const move = ctx.registry
    .list()
    .find((asset) => asset.rootId === "project" && asset.header.type === "InputAxis" && asset.header.name === "Move");
  const path = requireRef(move?.path, "the Basic 3D Move Input Axis");
  const payload = (await ctx.host.loadDocument("input-axis", path)) as Record<string, unknown>;
  const bindings: unknown[] = Array.isArray(payload.bindings) ? [...payload.bindings] : [];
  const touch: AxisBinding[] = [
    { id: "ft-ui-touch-joystick-x", device: "touch", code: "joystick-x", component: "x" },
    { id: "ft-ui-touch-joystick-y", device: "touch", code: "joystick-y", component: "y" },
  ];
  const missing = touch.filter((binding) =>
    !bindings.some((entry) => {
      const row = entry as Partial<AxisBinding> | null;
      return row?.device === "touch" && row.code === binding.code;
    }),
  );
  if (missing.length === 0) return;
  await ctx.host.saveDocument("input-axis", path, { ...payload, bindings: [...bindings, ...missing] });
}

// ---------------------------------------------------------------------------
// Authoring helpers

/** Overlay component (editor Add Component defaults plus overrides). */
function ui(
  id: string,
  classId: string,
  overrides: Record<string, unknown>,
  transform?: SerializedTransform,
  parentId?: string,
): SerializedComponent {
  return comp(id, classId, overrides, transform, { parentId: parentId ?? null });
}

/** A scale-sized visual's transform drawing it `width` × `height` pixels: its scale over its 100-pixel square. */
function sized(width: number, height: number): SerializedTransform {
  return at(0, 0, 0, width / OVERLAY_SURFACE_SIZE, height / OVERLAY_SURFACE_SIZE);
}

/** Component transform: position (x, y in layer pixels, z) and XY scale. */
function at(x: number, y: number, z = 0, scaleX = 1, scaleY = scaleX): SerializedTransform {
  return tf([x, y, z], { scale: [scaleX, scaleY, 1] });
}

function text(
  refs: Pick<LayerRefs, "font">,
  value: string,
  size: number,
  [wrapWidth, wrapHeight]: readonly [number, number],
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { text: value, size, wrapWidth, wrapHeight, fontAssetGuid: refs.font, ...extra };
}

function header(refs: Pick<LayerRefs, "font">, value: string): Record<string, unknown> {
  return text(refs, value, 16.8, [246, 20.4], { bold: true, color: [1, 0.86, 0.42] });
}

function margins(value: number): Record<string, number> {
  return { marginLeft: value, marginRight: value, marginTop: value, marginBottom: value };
}

/** 9-slice Texture Panel (one 32 px colormap cell per corner), darkened for contrast. */
/** A dark Texture panel; `layoutContainer` is its element's Content Padding and Size to Content, which live on the panel. */
function texturePanel(id: string, textureGuid: string, layoutContainer?: Record<string, unknown>): SerializedComponent {
  return ui(id, "2DPanelComponent", {
    source: "texture",
    textureGuid,
    ...margins(0.0625),
    tint: [0.09, 0.1, 0.15, 0.82],
    ...(layoutContainer ? { layoutContainer } : {}),
  });
}

/**
 * A container's backdrop, a component of its actor: it draws beneath the child actors the container places. `width`
 * and `height` are pixels: the Material's scale over its 100-pixel square.
 */
function containerBackground(id: string, refs: Pick<LayerRefs, "overlayMaterial">, width: number, height: number) {
  return ui(id, "2DMaterialComponent", {
    materialGuid: refs.overlayMaterial,
    tint: [0.15, 0.2, 0.3, 0.6],
  }, at(0, 0, 0, width / OVERLAY_SURFACE_SIZE, height / OVERLAY_SURFACE_SIZE));
}

const ORIGIN: readonly [number, number, number?] = [0, 0];
const UNIT_SCALE: readonly [number, number] = [1, 1];

interface LayerActorOptions {
  position?: readonly [number, number, number?];
  scale?: readonly [number, number];
  /** Z rotation in degrees. */
  rotationDeg?: number;
  parentId?: string;
  folderId?: string;
  classId?: string;
  properties?: Record<string, unknown>;
  /** Its slot in its parent (`layoutSlot`). */
  slot?: SerializedActor["layoutSlot"];
  /** A top-level actor's Canvas slot: its anchors and Alignment on the layer. */
  canvas?: SerializedActor["canvasSlot"];
}

/** Canvas anchors at one point of the layer (fractions, Y from the top), or stretched from `min` to `max`. */
function anchors(min: readonly [number, number], max: readonly [number, number] = min): NonNullable<SerializedActor["canvasSlot"]> {
  return { anchorMinX: min[0], anchorMinY: min[1], anchorMaxX: max[0], anchorMaxY: max[1] };
}

function layerActor(
  id: string,
  name: string,
  components: SerializedComponent[],
  options: LayerActorOptions = {},
): SerializedActor {
  const [x, y, z = 0] = options.position ?? ORIGIN;
  const [scaleX, scaleY] = options.scale ?? UNIT_SCALE;
  return createActor(id, name, {
    // A 2D element is the default actor class Place Actors gives its first component (a 2D Text is a 2D Text Actor).
    classId: options.classId ?? placedActorClassId(components[0]?.classId, true),
    parentId: options.parentId ?? null,
    folderId: options.folderId ?? null,
    transform: tf([x, y, z], {
      ...(options.rotationDeg ? { rotationDeg: [0, 0, options.rotationDeg] as [number, number, number] } : {}),
      scale: [scaleX, scaleY, 1],
    }),
    components,
    ...(options.properties ? { properties: options.properties } : {}),
    ...(options.slot ? { layoutSlot: options.slot } : {}),
    ...(options.canvas ? { canvasSlot: options.canvas } : {}),
  });
}

/** Class instance with baked prefab rows: `prefab-<suffix>` becomes `<actorId>-<suffix>` with `sourceId` kept. */
function classInstance(
  placed: PlacedClass,
  id: string,
  name: string,
  options: Omit<LayerActorOptions, "classId"> = {},
): SerializedActor {
  const idOf = (componentId: string) => `${id}-${componentId.replace(/^prefab-/, "")}`;
  const components = placed.components.map((template) => ({
    ...structuredClone(template),
    id: idOf(template.id),
    parentId: template.parentId ? idOf(template.parentId) : null,
    sourceId: template.id,
  }));
  return layerActor(id, name, components, { ...options, classId: placed.ref.classId });
}

/** Actor and component ids stay unique within one layer document. */
function addLayerActor(layer: SerializedSceneLayer, next: SerializedActor): void {
  if (layer.actors.some((existing) => existing.id === next.id)) {
    throw new Error(`FeatureTest layer "${layer.name}" repeats actor id "${next.id}".`);
  }
  const used = new Set(layer.actors.flatMap((existing) => existing.components.map((component) => component.id)));
  for (const component of next.components) {
    if (used.has(component.id)) {
      throw new Error(`FeatureTest layer "${layer.name}" repeats component id "${component.id}".`);
    }
    used.add(component.id);
  }
  layer.actors.push(next);
}
