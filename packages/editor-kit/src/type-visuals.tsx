import type { ComponentType } from "react";
import { EqualizerIcon } from "@phosphor-icons/react/dist/csr/Equalizer";
import { FloppyDiskIcon } from "@phosphor-icons/react/dist/csr/FloppyDisk";
import { StickerIcon as PhosphorStickerIcon } from "@phosphor-icons/react/dist/csr/Sticker";
import {
  IconAdjustmentsAlt,
  IconCube3dSphere,
  IconDatabase,
  IconEaseInOutControlPoints,
  IconFileMusic,
  IconKeyframes,
  IconListDetails,
  IconMovie,
  IconPhotoVideo,
  IconSphere,
  IconSphere2,
  IconTimelineEvent,
} from "@tabler/icons-react";
import {
  ActivityIcon,
  AnchorIcon,
  AppWindowIcon,
  ApertureIcon,
  ArrowDownUpIcon,
  ArrowRightLeftIcon,
  AtomIcon,
  BoxIcon,
  BracesIcon,
  CableIcon,
  CameraIcon,
  CaretsToAxisDashedVerticalIcon,
  CaseSensitiveIcon,
  ChartScatterIcon,
  CircleDotIcon,
  ClapperboardIcon,
  ClipboardListIcon,
  CloudSunIcon,
  Columns3Icon,
  CompassIcon,
  CylinderIcon,
  DoorOpenIcon,
  DropletsIcon,
  EraserIcon,
  FileAxis3dIcon,
  FileBoxIcon,
  FileBracesCornerIcon,
  FileCodeIcon,
  FileCogIcon,
  FileIcon,
  FileJsonIcon,
  FileSlidersIcon,
  FileSpreadsheetIcon,
  FileStackIcon,
  FileTerminalIcon,
  FlameIcon,
  FocusIcon,
  Gamepad2Icon,
  Grid2x2Icon,
  Grid3x3Icon,
  HazeIcon,
  ImageIcon,
  ImagePlayIcon,
  ImagesIcon,
  Layers2Icon,
  LayersIcon,
  LayoutDashboardIcon,
  LayoutGridIcon,
  LightbulbIcon,
  LinkIcon,
  ListIcon,
  MapPinnedIcon,
  MountainIcon,
  MoveIcon,
  NetworkIcon,
  PackageIcon,
  PaintRollerIcon,
  PaintbrushIcon,
  PanelTopIcon,
  PersonStandingIcon,
  PlugIcon,
  RadioIcon,
  ProjectorIcon,
  RectangleHorizontalIcon,
  Rows3Icon,
  RulerIcon,
  SaveIcon,
  ScalingIcon,
  ServerCogIcon,
  SparklesIcon,
  SplineIcon,
  SpotlightIcon,
  SquareCheckIcon,
  SquareDashedIcon,
  SquareFunctionIcon,
  StickerIcon,
  SunIcon,
  SunriseIcon,
  ToggleRightIcon,
  TreesIcon,
  TypeIcon,
  VibrateIcon,
  Volume2Icon,
  WandSparklesIcon,
  WavesIcon,
  WaypointsIcon,
  WorkflowIcon,
  WrapTextIcon,
  type LucideIcon,
} from "lucide-react";
import {
  BootstrapMaskIcon,
  PhosphorArrowsHorizontalIcon,
  PhosphorListDashesIcon,
  PhosphorPuzzlePieceIcon,
  PhosphorTreeStructureIcon,
  TablerArrowAutofitWidthIcon,
  TablerBeachIcon,
  TablerClickIcon,
  TablerCloudIcon,
  TablerCodeIcon,
  TablerCubeOffIcon,
  TablerCubeSparkIcon,
  TablerFormsIcon,
  TablerFrameIcon,
  TablerLocationOffIcon,
  TablerMaskIcon,
  TablerMovieIcon,
  TablerPerspectiveIcon,
  TablerTextSizeIcon,
  phosphorIcon,
  tablerIcon,
} from "./library-icons";
import { defaultActorClass, ENGINE_COMPONENT_CLASS_IDS, ENGINE_DEFAULT_ACTOR_CLASSES } from "@haptic/core";
import { cn } from "@haptic/ui/lib/utils";
import { assetColorVar } from "@haptic/ui/lib/data-types";

export type AssetVisualFamily =
  | "scene"
  | "graph"
  | "texture"
  | "renderTarget"
  | "sprite"
  | "material"
  | "materialInstance"
  | "visualEffects"
  | "model"
  | "audio"
  | "font"
  | "animation"
  | "class"
  | "scriptType"
  | "struct"
  | "component"
  | "folder"
  | "unknown";

/** The props `TypeVisualIcon` passes. Lucide icons take them as they are; Tabler and Phosphor icons go through `tablerIcon` / `phosphorIcon` (`library-icons.tsx`). */
export type TypeVisualGlyphProps = {
  size?: number;
  color?: string;
  strokeWidth?: number;
  absoluteStrokeWidth?: boolean;
  className?: string;
  "aria-hidden"?: boolean;
  "data-testid"?: string;
  "data-type-family"?: string;
  "data-type-icon"?: string;
};

export type TypeVisualGlyph = ComponentType<TypeVisualGlyphProps> | LucideIcon;

export type TypeVisual = {
  family: AssetVisualFamily;
  colorVar: string;
  icon: TypeVisualGlyph;
  iconKey: string;
  /**
   * What the Content Browser names the asset's kind when its stored type is not that name: a Class's (Actor, Object,
   * Subsystem, ...) or an extension asset type's title. Other types have none and show their type.
   */
  classKind?: string;
};

const MIXER_GLYPH = tablerIcon(IconAdjustmentsAlt, "TablerAdjustmentsAltIcon");
const SPHERE_GLYPH = tablerIcon(IconSphere, "TablerSphereIcon");
const SPHERE_2_GLYPH = tablerIcon(IconSphere2, "TablerSphere2Icon");
const MODEL_GLYPH = tablerIcon(IconCube3dSphere, "TablerCube3dSphereIcon");
const MOVIE_GLYPH = tablerIcon(IconMovie, "TablerMovieIcon");
const KEYFRAMES_GLYPH = tablerIcon(IconKeyframes, "TablerKeyframesIcon");
const PHOTO_VIDEO_GLYPH = tablerIcon(IconPhotoVideo, "TablerPhotoVideoIcon");
const FILE_MUSIC_GLYPH = tablerIcon(IconFileMusic, "TablerFileMusicIcon");
const LIST_DETAILS_GLYPH = tablerIcon(IconListDetails, "TablerListDetailsIcon");
const TIMELINE_EVENT_GLYPH = tablerIcon(IconTimelineEvent, "TablerTimelineEventIcon");
const DATABASE_GLYPH = tablerIcon(IconDatabase, "TablerDatabaseIcon");
const CURVE_GLYPH = tablerIcon(IconEaseInOutControlPoints, "TablerEaseInOutControlPointsIcon");
const EQUALIZER_GLYPH = phosphorIcon(EqualizerIcon, "equalizer");
const PUZZLE_GLYPH = PhosphorPuzzlePieceIcon;
const FLOPPY_GLYPH = phosphorIcon(FloppyDiskIcon, "floppy-disk");
const DECAL_GLYPH = phosphorIcon(PhosphorStickerIcon, "sticker");

export type TypeVisualQuery = {
  assetType?: string;
  classId?: string;
  parentClass?: string | null;
  /** Most-specific first. */
  ancestry?: string[];
  family?: AssetVisualFamily;
};

const OBJECT_ICON = FileIcon;
const ACTOR_ICON = FileBoxIcon;

const ENGINE_PARENT: Record<string, string | null> = {
  Object: null,
  MaterialObject: "Object",
  FloatCurveObject: "Object",
  VectorCurveObject: "Object",
  ColorCurveObject: "Object",
  TimelineClip: "Object",
  Timeline: "Object",
  Actor: "Object",
  RenderTargetCapture: "Actor",
  Scene: "Object",
  SceneLayer: "Object",
  SceneLayerActor: "Actor",
  SceneLayerActorSwitcher: "SceneLayerActor",
  SceneStreamingActor: "Actor",
  ActorComponent: "Object",
  GameInstance: "Object",
  // Hidden abstract base: never offered, but subsystem ancestry walks it.
  Subsystem: "Object",
  GameSubsystem: "Subsystem",
  SceneSubsystem: "Subsystem",
  FunctionLibrary: "Object",
  DebugCommand: "Object",
  EditorUtilityObject: "Object",
  EditorFunctionLibrary: "FunctionLibrary",
  BTTask: "Object",
  BTDecorator: "Object",
  BTService: "Object",
  BTComposite: "Object",
  RichText2DAppearMode: "Object",
  RichText2DLetterEffect: "Object",
  RichText2DDecorator: "Object",
  CustomEasingCurve: "Object",
  BTTask_Wait: "BTTask",
  BTTask_MoveTo: "BTTask",
  BTTask_MoveToBlackboardKey: "BTTask",
  BTTask_RotateToFace: "BTTask",
  BTTask_PlayAnimation: "BTTask",
  BTTask_PlaySound: "BTTask",
  BTTask_SetBlackboardValue: "BTTask",
  BTDecorator_Loop: "BTDecorator",
  BTDecorator_Cooldown: "BTDecorator",
  BTDecorator_TimeLimit: "BTDecorator",
  BTDecorator_BlackboardIsSet: "BTDecorator",
  BTDecorator_CompareBlackboardValue: "BTDecorator",
  BTService_SetBlackboardValue: "BTService",
  BTComposite_Selector: "BTComposite",
  BTComposite_Sequence: "BTComposite",
  BTComposite_Parallel: "BTComposite",
  LandscapeComponent: "ActorComponent",
  FoliageComponent: "ActorComponent",
  MeshComponent: "ActorComponent",
  DynamicRuntimeMeshComponent: "ActorComponent",
  SpriteComponent: "ActorComponent",
  TilemapComponent: "ActorComponent",
  CameraComponent: "ActorComponent",
  RenderTargetCaptureComponent: "ActorComponent",
  SpringArmComponent: "ActorComponent",
  CableComponent: "ActorComponent",
  SplineComponent: "ActorComponent",
  SaveGameComponent: "ActorComponent",
  LightComponent: "ActorComponent",
  AreaRectLightComponent: "ActorComponent",
  FogVolumeComponent: "ActorComponent",
  DecalComponent: "ActorComponent",
  MirrorComponent: "ActorComponent",
  PortalComponent: "ActorComponent",
  ReflectionProbeComponent: "ActorComponent",
  OutlineComponent: "ActorComponent",
  DeformerComponent: "ActorComponent",
  HemisphericFillLightComponent: "ActorComponent",
  Light2DComponent: "ActorComponent",
  SkyboxComponent: "ActorComponent",
  Text3DComponent: "ActorComponent",
  LayerComponent: "ActorComponent",
  SceneStreamingComponent: "ActorComponent",
  AudioComponent: "ActorComponent",
  ParticleComponent: "ActorComponent",
  GlobalWaterVolumeComponent: "ActorComponent",
  WaterOceanComponent: "ActorComponent",
  WaterLakeComponent: "ActorComponent",
  WaterRiverComponent: "ActorComponent",
  WaterPuddleComponent: "ActorComponent",
  WaterRemovalVolumeComponent: "ActorComponent",
  WaterBuoyancyComponent: "ActorComponent",
  RigidBodyComponent: "ActorComponent",
  MovementComponent: "ActorComponent",
  ColliderComponent: "ActorComponent",
  PhysicsConstraintComponent: "ActorComponent",
  RagdollComponent: "ActorComponent",
  AnimationGraphComponent: "ActorComponent",
  BehaviourTreeComponent: "ActorComponent",
  NavAgentComponent: "ActorComponent",
  NavMeshComponent: "ActorComponent",
  NavMeshBlockerComponent: "ActorComponent",
  BlockingVolumeComponent: "ActorComponent",
  "2DScrollBoxComponent": "ActorComponent",
  "2DVerticalBoxComponent": "ActorComponent",
  "2DHorizontalBoxComponent": "ActorComponent",
  "2DOverlayBoxComponent": "ActorComponent",
  "2DNamedSlotComponent": "ActorComponent",
  "2DSpacerComponent": "ActorComponent",
  "2DVirtualizedListComponent": "ActorComponent",
  "2DVirtualizedGridComponent": "ActorComponent",
  "2DMaskPanelComponent": "ActorComponent",
  "2DMaskComponent": "ActorComponent",
  "2DSafeAreaComponent": "ActorComponent",
  "2DSizeBoxComponent": "ActorComponent",
  "2DScaleBoxComponent": "ActorComponent",
  "2DWrapBoxComponent": "ActorComponent",
  "2DUniformGridComponent": "ActorComponent",
  "2DGridPanelComponent": "ActorComponent",
  "2DSliderComponent": "ActorComponent",
  "2DRangeSliderComponent": "ActorComponent",
  "2DCheckboxComponent": "ActorComponent",
  "2DRadioButtonComponent": "ActorComponent",
  "2DToggleComponent": "ActorComponent",
  "2DTextInputComponent": "ActorComponent",
  "2DNumericInputComponent": "ActorComponent",
  "2DDropdownComponent": "ActorComponent",
  "2DProgressBarComponent": "ActorComponent",
  "2DJoystickComponent": "ActorComponent",
  "2DPainterComponent": "ActorComponent",
  "2DButtonComponent": "ActorComponent",
  "2DFocusTargetComponent": "ActorComponent",
  "2DMaterialComponent": "ActorComponent",
  "2DBackgroundBlurComponent": "ActorComponent",
  "2DTextureComponent": "ActorComponent",
  "2DTextComponent": "ActorComponent",
  "2DRichTextComponent": "ActorComponent",
  "2DPanelComponent": "ActorComponent",
  "2DPostProcessingPanelComponent": "ActorComponent",
  // Default actor classes (2D Text Actor, Light Actor, …); RenderTargetCapture and SceneStreamingActor are above.
  ...Object.fromEntries(ENGINE_DEFAULT_ACTOR_CLASSES.map((entry) => [entry.classId, entry.parent])),
};

const ICON_BY_ID: Record<string, TypeVisualGlyph> = {
  Object: OBJECT_ICON,
  MaterialObject: SPHERE_GLYPH,
  GameInstance: ServerCogIcon,
  GameSubsystem: FileStackIcon,
  SceneSubsystem: FileAxis3dIcon,
  FunctionLibrary: FileSpreadsheetIcon,
  DebugCommand: FileTerminalIcon,
  EditorUtilityObject: FileBracesCornerIcon,
  EditorFunctionLibrary: FileSpreadsheetIcon,
  BTTask: OBJECT_ICON,
  BTDecorator: OBJECT_ICON,
  BTService: OBJECT_ICON,
  BTComposite: OBJECT_ICON,
  RichText2DAppearMode: OBJECT_ICON,
  RichText2DLetterEffect: OBJECT_ICON,
  RichText2DDecorator: OBJECT_ICON,
  CustomEasingCurve: OBJECT_ICON,
  ActorComponent: FileCogIcon,
  Actor: ACTOR_ICON,
  SceneLayer: Layers2Icon,
  SceneLayerActor: ACTOR_ICON,
  SceneLayerActorSwitcher: ArrowRightLeftIcon,
  SceneStreamingActor: LayersIcon,
  AnimationGraphComponent: WorkflowIcon,
  BehaviourTreeComponent: PhosphorTreeStructureIcon,
  NavAgentComponent: CompassIcon,
  NavMeshComponent: MapPinnedIcon,
  NavMeshBlockerComponent: TablerLocationOffIcon,
  BlockingVolumeComponent: TablerCubeOffIcon,
  "2DScrollBoxComponent": ArrowDownUpIcon,
  "2DVerticalBoxComponent": Rows3Icon,
  "2DHorizontalBoxComponent": Columns3Icon,
  "2DOverlayBoxComponent": Layers2Icon,
  "2DNamedSlotComponent": SquareDashedIcon,
  "2DSpacerComponent": PhosphorArrowsHorizontalIcon,
  "2DVirtualizedListComponent": ListIcon,
  "2DVirtualizedGridComponent": LayoutGridIcon,
  "2DMaskPanelComponent": TablerMaskIcon,
  "2DMaskComponent": BootstrapMaskIcon,
  "2DSafeAreaComponent": TablerFrameIcon,
  "2DSizeBoxComponent": RulerIcon,
  "2DScaleBoxComponent": ScalingIcon,
  "2DWrapBoxComponent": WrapTextIcon,
  "2DUniformGridComponent": Grid2x2Icon,
  "2DGridPanelComponent": LayoutDashboardIcon,
  "2DSliderComponent": TablerArrowAutofitWidthIcon,
  "2DRangeSliderComponent": TablerArrowAutofitWidthIcon,
  "2DCheckboxComponent": SquareCheckIcon,
  "2DRadioButtonComponent": CircleDotIcon,
  "2DToggleComponent": ToggleRightIcon,
  "2DTextInputComponent": TablerFormsIcon,
  "2DNumericInputComponent": TablerFormsIcon,
  "2DDropdownComponent": PhosphorListDashesIcon,
  "2DProgressBarComponent": ActivityIcon,
  "2DJoystickComponent": Gamepad2Icon,
  "2DPainterComponent": PaintRollerIcon,
  "2DButtonComponent": TablerClickIcon,
  "2DFocusTargetComponent": FocusIcon,
  "2DMaterialComponent": PaintbrushIcon,
  "2DBackgroundBlurComponent": DropletsIcon,
  "2DTextureComponent": ImageIcon,
  "2DTextComponent": TypeIcon,
  "2DRichTextComponent": TablerTextSizeIcon,
  "2DPanelComponent": PanelTopIcon,
  "2DPostProcessingPanelComponent": WandSparklesIcon,
  LandscapeComponent: MountainIcon,
  FoliageComponent: TreesIcon,
  MeshComponent: BoxIcon,
  DynamicRuntimeMeshComponent: TablerCubeSparkIcon,
  SpriteComponent: ImagesIcon,
  TilemapComponent: Grid3x3Icon,
  CameraComponent: CameraIcon,
  RenderTargetCapture: CameraIcon,
  RenderTargetCaptureComponent: CameraIcon,
  SpringArmComponent: SplineIcon,
  CableComponent: CableIcon,
  SplineComponent: WaypointsIcon,
  SaveGameComponent: SaveIcon,
  LightComponent: LightbulbIcon,
  AreaRectLightComponent: RectangleHorizontalIcon,
  FogVolumeComponent: TablerCloudIcon,
  DecalComponent: DECAL_GLYPH,
  MirrorComponent: CaretsToAxisDashedVerticalIcon,
  PortalComponent: DoorOpenIcon,
  ReflectionProbeComponent: ApertureIcon,
  OutlineComponent: SquareDashedIcon,
  DeformerComponent: TablerPerspectiveIcon,
  HemisphericFillLightComponent: HazeIcon,
  Light2DComponent: LightbulbIcon,
  SkyboxComponent: CloudSunIcon,
  Text3DComponent: TypeIcon,
  LayerComponent: AppWindowIcon,
  SceneStreamingComponent: LayersIcon,
  AudioComponent: Volume2Icon,
  ParticleComponent: SparklesIcon,
  GlobalWaterVolumeComponent: TablerBeachIcon,
  WaterOceanComponent: WavesIcon,
  WaterLakeComponent: WavesIcon,
  WaterRiverComponent: WavesIcon,
  WaterPuddleComponent: WavesIcon,
  WaterRemovalVolumeComponent: EraserIcon,
  WaterBuoyancyComponent: AnchorIcon,
  RigidBodyComponent: CylinderIcon,
  MovementComponent: MoveIcon,
  ColliderComponent: SquareDashedIcon,
  PhysicsConstraintComponent: LinkIcon,
  RagdollComponent: PersonStandingIcon,
  Scene: LayersIcon,
  Graph: FileJsonIcon,
  Texture: ImageIcon,
  RenderTarget: ProjectorIcon,
  RenderTargetTexture: ImageIcon,
  Material: SPHERE_GLYPH,
  MaterialInstance: SPHERE_2_GLYPH,
  MaterialFunction: SquareFunctionIcon,
  Model: MODEL_GLYPH,
  Audio: FILE_MUSIC_GLYPH,
  AudioMixer: MIXER_GLYPH,
  InputAction: Gamepad2Icon,
  InputAxis: MoveIcon,
  AudioChannel: EQUALIZER_GLYPH,
  SoundAttenuation: Volume2Icon,
  CameraShake: VibrateIcon,
  ParticleEmitter: FlameIcon,
  ParticleGraph: NetworkIcon,
  ParticleSystem: AtomIcon,
  Water: WavesIcon,
  SkyboxCreator: CloudSunIcon,
  Trace: TIMELINE_EVENT_GLYPH,
  Font: CaseSensitiveIcon,
  Animation: MOVIE_GLYPH,
  Skeleton: PersonStandingIcon,
  AnimationGraph3D: WorkflowIcon,
  AnimationGraph2D: WorkflowIcon,
  BlendSpace: ChartScatterIcon,
  SpriteBlendSpace: ChartScatterIcon,
  SpriteAnimation: PHOTO_VIDEO_GLYPH,
  // Keyframes over time, so it reads apart from the animation and clip glyphs.
  Timeline: KEYFRAMES_GLYPH,
  TimelineClip2D: ImagePlayIcon,
  TimelineClip3D: ClapperboardIcon,
  BehaviourTree: NetworkIcon,
  Blackboard: ClipboardListIcon,
  SaveGame: FLOPPY_GLYPH,
  Sprite: StickerIcon,
  Tileset: LayoutGridIcon,
  Tilemap: Grid3x3Icon,
  Class: OBJECT_ICON,
  Code: FileCodeIcon,
  CodeComponent: TablerCodeIcon,
  Prefab: PackageIcon,
  Enum: LIST_DETAILS_GLYPH,
  Structure: BracesIcon,
  DataDefinition: FileBoxIcon,
  DataTree: DATABASE_GLYPH,
  FloatCurve: CURVE_GLYPH,
  VectorCurve: CURVE_GLYPH,
  ColorCurve: CURVE_GLYPH,
  GlobalParameterCollection: FileSlidersIcon,
  FloatCurveObject: CURVE_GLYPH,
  VectorCurveObject: CURVE_GLYPH,
  ColorCurveObject: CURVE_GLYPH,
  TimelineClip: TablerMovieIcon,
  ScriptInterface: PlugIcon,
  GlobalEvent: RadioIcon,
  PluginSettings: PUZZLE_GLYPH,
};

const COMPONENT_CLASS_IDS = new Set<string>(ENGINE_COMPONENT_CLASS_IDS);

const FAMILY_BY_ASSET_TYPE: Record<string, AssetVisualFamily> = {
  Scene: "scene",
  SceneLayer: "scene",
  Graph: "graph",
  Texture: "texture",
  RenderTarget: "renderTarget",
  RenderTargetTexture: "renderTarget",
  Material: "material",
  MaterialInstance: "materialInstance",
  MaterialFunction: "material",
  Model: "model",
  Audio: "class",
  AudioMixer: "scene",
  InputAction: "struct",
  InputAxis: "struct",
  AudioChannel: "struct",
  SoundAttenuation: "class",
  ParticleEmitter: "visualEffects",
  ParticleGraph: "visualEffects",
  ParticleSystem: "visualEffects",
  Water: "material",
  SkyboxCreator: "material",
  Trace: "class",
  Font: "font",
  Animation: "animation",
  Skeleton: "animation",
  AnimationGraph3D: "animation",
  AnimationGraph2D: "sprite",
  BlendSpace: "animation",
  SpriteBlendSpace: "sprite",
  SpriteAnimation: "sprite",
  Timeline: "animation",
  CameraShake: "renderTarget",
  TimelineClip2D: "animation",
  TimelineClip3D: "animation",
  BehaviourTree: "class",
  Blackboard: "struct",
  SaveGame: "struct",
  Sprite: "sprite",
  Tileset: "sprite",
  Tilemap: "sprite",
  Class: "class",
  Code: "class",
  Prefab: "model",
  Enum: "scriptType",
  Structure: "struct",
  DataDefinition: "struct",
  DataTree: "struct",
  FloatCurve: "struct",
  VectorCurve: "struct",
  ColorCurve: "struct",
  GlobalParameterCollection: "struct",
  ScriptInterface: "class",
  GlobalEvent: "class",
  PluginSettings: "scriptType",
};

const COLOR_BY_FAMILY: Record<AssetVisualFamily, string> = {
  scene: assetColorVar("scene"),
  graph: assetColorVar("graph"),
  // Textures share the blue Class assets show.
  texture: assetColorVar("animation"),
  renderTarget: assetColorVar("renderTarget"),
  sprite: assetColorVar("sprite"),
  material: assetColorVar("material"),
  materialInstance: assetColorVar("materialInstance"),
  visualEffects: assetColorVar("visualEffects"),
  model: assetColorVar("model"),
  audio: assetColorVar("audio"),
  font: assetColorVar("font"),
  animation: assetColorVar("animation"),
  class: assetColorVar("animation"),
  scriptType: assetColorVar("scriptType"),
  struct: assetColorVar("class"),
  component: assetColorVar("component"),
  folder: assetColorVar("folder"),
  unknown: assetColorVar("unknown"),
};

/** Every engine class id `engineParentOf` knows. */
export function engineClassIds(): readonly string[] {
  return Object.keys(ENGINE_PARENT);
}

export function engineParentOf(classId: string): string | null | undefined {
  if (classId in ENGINE_PARENT) return ENGINE_PARENT[classId];
  return undefined;
}

export function walkAncestry(
  start: string | null | undefined,
  parentOf: (id: string) => string | null | undefined,
): string[] {
  const chain: string[] = [];
  let current = start ?? null;
  const seen = new Set<string>();
  while (current) {
    if (seen.has(current)) break;
    seen.add(current);
    chain.push(current);
    current = parentOf(current) ?? null;
  }
  return chain;
}

function candidateIds(query: TypeVisualQuery): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const push = (id: string | null | undefined) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  // A default actor class without an icon of its own shows its component's.
  const pushClass = (id: string | null | undefined) => {
    push(id);
    push(defaultActorClass(id)?.componentClassId);
  };
  for (const id of query.ancestry ?? []) pushClass(id);
  pushClass(query.classId);
  let parent = query.classId ? engineParentOf(query.classId) : undefined;
  while (parent) {
    pushClass(parent);
    parent = engineParentOf(parent);
  }
  push(query.parentClass);
  push(query.assetType);
  return ids;
}

function iconIdFor(query: TypeVisualQuery): string | undefined {
  return candidateIds(query).find((id) => id in ICON_BY_ID);
}

function familyFor(query: TypeVisualQuery, iconId: string | undefined): AssetVisualFamily {
  if (query.family) return query.family;
  if (query.assetType) {
    return FAMILY_BY_ASSET_TYPE[query.assetType] ?? "unknown";
  }
  if (
    query.classId &&
    !(query.classId in ENGINE_PARENT) &&
    query.ancestry?.includes("ActorComponent")
  ) {
    return "class";
  }
  // A default actor class (or a Class extending one) borrows its component's icon but stays a class.
  if (defaultActorClass(query.classId) || query.ancestry?.some((id) => defaultActorClass(id))) return "class";
  if (iconId && COMPONENT_CLASS_IDS.has(iconId)) return "component";
  if (iconId && iconId in ENGINE_PARENT) return "class";
  return "unknown";
}

/** A Class's kind by its nearest engine base; a Class with none of these bases reads Object. */
const CLASS_KIND_LABEL: Record<string, string> = {
  Actor: "Actor",
  Subsystem: "Subsystem",
  GameInstance: "Game Instance",
  ActorComponent: "Component",
  FunctionLibrary: "Function Library",
  EditorFunctionLibrary: "Editor Function Library",
  DebugCommand: "Debug Command",
  EditorUtilityObject: "Editor Utility Object",
  BTTask: "Behaviour Tree Task",
  BTDecorator: "Behaviour Tree Decorator",
  BTService: "Behaviour Tree Service",
  BTComposite: "Behaviour Tree Composite",
  RichText2DAppearMode: "Rich Text Appear Mode",
  RichText2DLetterEffect: "Rich Text Letter Effect",
  RichText2DDecorator: "Rich Text Decorator",
  CustomEasingCurve: "Easing Curve",
};

/** The kind label for a Class ancestry, most specific first. */
function classKindLabel(ancestry: readonly string[]): string {
  for (const id of ancestry) {
    const label = CLASS_KIND_LABEL[id];
    if (label) return label;
  }
  return "Object";
}

export function resolveTypeVisual(query: TypeVisualQuery = {}): TypeVisual {
  const iconId = iconIdFor(query);
  const family = familyFor(query, iconId);
  return {
    family,
    colorVar: COLOR_BY_FAMILY[family],
    icon: iconId ? ICON_BY_ID[iconId]! : FileIcon,
    iconKey: iconId ?? "File",
    ...(query.assetType === "Class"
      ? {
          classKind: classKindLabel(
            query.ancestry?.length
              ? query.ancestry
              : walkAncestry(query.parentClass ?? query.classId ?? "Object", (id) => engineParentOf(id) ?? null),
          ),
        }
      : {}),
  };
}

/**
 * Components whose authored kind (`lightKind`) says what they are: each kind listed here has its own icon and icon
 * key; any other kind keeps its component's icon (Point Light, 2D Point Light).
 */
const COMPONENT_KIND_ICONS: Record<string, Record<string, readonly [TypeVisualGlyph, string]>> = {
  LightComponent: { directional: [SunriseIcon, "DirectionalLight"], spot: [SpotlightIcon, "SpotLight"] },
  Light2DComponent: { global: [SunIcon, "GlobalLight2D"] },
};

/** A component's visual, with the icon of its authored light kind where that kind has one of its own. */
export function resolveComponentTypeVisual(component: {
  classId: string;
  properties?: Readonly<Record<string, unknown>>;
}): TypeVisual {
  const visual = resolveTypeVisual({ classId: component.classId, family: "class" });
  const kind = component.properties?.lightKind;
  const icon = typeof kind === "string" ? COMPONENT_KIND_ICONS[component.classId]?.[kind] : undefined;
  return icon ? { ...visual, icon: icon[0], iconKey: icon[1] } : visual;
}

export function resolveActorTypeVisual(actor: {
  classId?: string;
  components?: Array<{ classId: string; properties?: Readonly<Record<string, unknown>> }>;
  ancestry?: string[];
}): TypeVisual {
  const classId = actor.classId ?? "Actor";
  const ancestry =
    actor.ancestry ??
    walkAncestry(classId, (id) => engineParentOf(id) ?? null);
  const engineId = ancestry.find((id) => id in ICON_BY_ID);

  if (classId === "Actor" && engineId === "Actor") {
    const hint = actor.components?.find((component) =>
      COMPONENT_CLASS_IDS.has(component.classId),
    );
    if (hint) return resolveComponentTypeVisual(hint);
  }
  // A default actor class shows its component, with the icon of its authored light kind (a Directional Light).
  const row = defaultActorClass(classId);
  if (row) {
    const component = actor.components?.find((entry) => entry.classId === row.componentClassId);
    return resolveComponentTypeVisual(component ?? { classId: row.componentClassId });
  }

  return resolveTypeVisual({
    classId,
    ancestry,
    family: "class",
  });
}

const TYPE_VISUAL_ICON_CHROME_SIZE = 16;
/** A multiple of Lucide's 24-unit grid, so whole and half units land on whole pixels. */
export const TYPE_VISUAL_ICON_TILE_SIZE = 48;
/** Lucide design stroke in CSS px when `absoluteStrokeWidth` is set on tiles. */
export const TYPE_VISUAL_ICON_TILE_STROKE_WIDTH = 2;

export function TypeVisualIcon({
  visual,
  size = TYPE_VISUAL_ICON_CHROME_SIZE,
  className,
  "data-testid": testId,
}: {
  visual: TypeVisual;
  size?: number;
  className?: string;
  "data-testid"?: string;
}) {
  const Icon = visual.icon;
  const isTile = size >= TYPE_VISUAL_ICON_TILE_SIZE;
  const sizeClass = isTile ? "size-12" : "size-4";
  return (
    <Icon
      size={size}
      color={visual.colorVar}
      strokeWidth={TYPE_VISUAL_ICON_TILE_STROKE_WIDTH}
      absoluteStrokeWidth={isTile}
      className={cn(sizeClass, "shrink-0 overflow-visible", className)}
      data-testid={testId}
      data-type-family={visual.family}
      data-type-icon={visual.iconKey}
      aria-hidden
    />
  );
}
