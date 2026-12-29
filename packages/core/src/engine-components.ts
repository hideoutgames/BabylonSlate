export type EngineComponentPlacement = "world" | "overlay" | "any";

/**
 * The authored surface a component draws: `"2d"` flat in the XY plane as the 2D view shows it (Sprite, Tilemap,
 * Painter and the `2D*` visuals), `"3d"` geometry, or null for none (helpers, lights, cameras, volumes, physics,
 * audio, layout, scripts, a Post-Processing Panel's invisible rectangle, decals, which only project onto other
 * surfaces, particles, which draw no surface a still capture frames, and Layer Components, whose hosted Scene Layer
 * content a still capture cannot draw).
 */
export type ComponentSurface = "2d" | "3d";

/**
 * Whether Play gives a component a visual (a mesh, a light or camera pose, or an empty node that carries a pose):
 * `"inLayer"` only on a Scene Layer, `"inWorld"` only off one, `"asked"` when its own properties ask for it (a Collider's
 * Render In Game, a 2D Button that draws its rectangle), which the game runtime decides.
 */
export type ComponentPlayVisual = "always" | "never" | "inLayer" | "inWorld" | "asked";

/**
 * One row per engine ActorComponent class. Derived lists below replace hand-maintained copies. Every field is required,
 * so a new row states what it draws: `inPlay` and `playMeshKind`, what the game runtime names its visual in Assign Mesh
 * commands (`mesh`, `collider` and `light` stand for a family the component's own properties pick from; null for none),
 * and `inEditor`, whether an editor viewport builds a visual or helper for it by its class alone. A Scene Streaming
 * component says false and still shows one: the viewport replaces the visuals of the actor that holds it with a marker
 * and a label (`visualComponentsOf` in render). What `placement` calls `overlay` exists only on Scene Layers, and so
 * does its mesh kind.
 */
export const ENGINE_COMPONENT_DESCRIPTORS = [
  { classId: "SaveGameComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "SceneStreamingComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "LandscapeComponent", placement: "world", surface: "3d", inPlay: "always", playMeshKind: "landscape", inEditor: true },
  { classId: "FoliageComponent", placement: "world", surface: "3d", inPlay: "always", playMeshKind: "foliage", inEditor: true },
  { classId: "MeshComponent", placement: "any", surface: "3d", inPlay: "always", playMeshKind: "mesh", inEditor: true },
  { classId: "DynamicRuntimeMeshComponent", placement: "world", surface: "3d", inPlay: "always", playMeshKind: "dynamicRuntimeMesh", inEditor: true },
  { classId: "CableComponent", placement: "world", surface: "3d", inPlay: "always", playMeshKind: "cable", inEditor: true },
  { classId: "SpriteComponent", placement: "any", surface: "2d", inPlay: "always", playMeshKind: "sprite", inEditor: true },
  { classId: "TilemapComponent", placement: "any", surface: "2d", inPlay: "always", playMeshKind: "tilemap", inEditor: true },
  { classId: "CameraComponent", placement: "world", surface: null, inPlay: "always", playMeshKind: "camera", inEditor: true },
  { classId: "RenderTargetCaptureComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: "renderTargetCapture", inEditor: true },
  { classId: "SpringArmComponent", placement: "world", surface: null, inPlay: "always", playMeshKind: "springarm", inEditor: true },
  { classId: "SplineComponent", placement: "world", surface: "3d", inPlay: "never", playMeshKind: null, inEditor: true },
  { classId: "LightComponent", placement: "world", surface: null, inPlay: "always", playMeshKind: "light", inEditor: true },
  { classId: "AreaRectLightComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "FogVolumeComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: null, inEditor: true },
  { classId: "DecalComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: null, inEditor: true },
  { classId: "MirrorComponent", placement: "world", surface: "3d", inPlay: "always", playMeshKind: "mirror", inEditor: true },
  { classId: "PortalComponent", placement: "world", surface: "3d", inPlay: "always", playMeshKind: "portal", inEditor: true },
  { classId: "ReflectionProbeComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: null, inEditor: true },
  { classId: "OutlineComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "DeformerComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "HemisphericFillLightComponent", placement: "world", surface: null, inPlay: "always", playMeshKind: "light:hemispheric", inEditor: true },
  { classId: "Light2DComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: null, inEditor: true },
  { classId: "SkyboxComponent", placement: "world", surface: "3d", inPlay: "always", playMeshKind: "skybox", inEditor: true },
  { classId: "Text3DComponent", placement: "any", surface: "3d", inPlay: "always", playMeshKind: "text3d", inEditor: true },
  { classId: "LayerComponent", placement: "world", surface: null, inPlay: "inWorld", playMeshKind: "layercomponent", inEditor: true },
  { classId: "AudioComponent", placement: "any", surface: null, inPlay: "never", playMeshKind: "audio", inEditor: true },
  { classId: "ParticleComponent", placement: "any", surface: null, inPlay: "never", playMeshKind: "particle", inEditor: true },
  { classId: "GlobalWaterVolumeComponent", placement: "world", surface: "3d", inPlay: "always", playMeshKind: "water", inEditor: true },
  { classId: "WaterOceanComponent", placement: "world", surface: "3d", inPlay: "always", playMeshKind: "water", inEditor: true },
  { classId: "WaterLakeComponent", placement: "world", surface: "3d", inPlay: "always", playMeshKind: "water", inEditor: true },
  { classId: "WaterRiverComponent", placement: "world", surface: "3d", inPlay: "always", playMeshKind: "water", inEditor: true },
  { classId: "WaterPuddleComponent", placement: "world", surface: "3d", inPlay: "always", playMeshKind: "water", inEditor: true },
  { classId: "WaterRemovalVolumeComponent", placement: "world", surface: null, inPlay: "always", playMeshKind: "waterRemoval", inEditor: true },
  { classId: "WaterBuoyancyComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "RigidBodyComponent", placement: "any", surface: null, inPlay: "never", playMeshKind: "rigidbody", inEditor: false },
  { classId: "MovementComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "ColliderComponent", placement: "any", surface: null, inPlay: "asked", playMeshKind: "collider", inEditor: true },
  { classId: "PhysicsConstraintComponent", placement: "any", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "RagdollComponent", placement: "world", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "AnimationGraphComponent", placement: "any", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "BehaviourTreeComponent", placement: "any", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "CodeComponent", placement: "any", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "NavAgentComponent", placement: "any", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "NavMeshComponent", placement: "any", surface: null, inPlay: "never", playMeshKind: null, inEditor: true },
  { classId: "NavMeshBlockerComponent", placement: "any", surface: null, inPlay: "never", playMeshKind: null, inEditor: true },
  { classId: "BlockingVolumeComponent", placement: "any", surface: null, inPlay: "never", playMeshKind: null, inEditor: true },
  { classId: "2DScrollBoxComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DVerticalBoxComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DHorizontalBoxComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DOverlayBoxComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DNamedSlotComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DSpacerComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DPainterComponent", placement: "overlay", surface: "2d", inPlay: "always", playMeshKind: "2dpainter", inEditor: true },
  { classId: "2DJoystickComponent", placement: "overlay", surface: "2d", inPlay: "always", playMeshKind: "2djoystick", inEditor: true },
  { classId: "2DSliderComponent", placement: "overlay", surface: "2d", inPlay: "inLayer", playMeshKind: "2dcontrol", inEditor: true },
  { classId: "2DRangeSliderComponent", placement: "overlay", surface: "2d", inPlay: "inLayer", playMeshKind: "2dcontrol", inEditor: true },
  { classId: "2DCheckboxComponent", placement: "overlay", surface: "2d", inPlay: "inLayer", playMeshKind: "2dcontrol", inEditor: true },
  { classId: "2DRadioButtonComponent", placement: "overlay", surface: "2d", inPlay: "inLayer", playMeshKind: "2dcontrol", inEditor: true },
  { classId: "2DToggleComponent", placement: "overlay", surface: "2d", inPlay: "inLayer", playMeshKind: "2dcontrol", inEditor: true },
  { classId: "2DTextInputComponent", placement: "overlay", surface: "2d", inPlay: "inLayer", playMeshKind: "2dcontrol", inEditor: true },
  { classId: "2DNumericInputComponent", placement: "overlay", surface: "2d", inPlay: "inLayer", playMeshKind: "2dcontrol", inEditor: true },
  { classId: "2DDropdownComponent", placement: "overlay", surface: "2d", inPlay: "inLayer", playMeshKind: "2dcontrol", inEditor: true },
  { classId: "2DProgressBarComponent", placement: "overlay", surface: "2d", inPlay: "inLayer", playMeshKind: "2dcontrol", inEditor: true },
  { classId: "2DVirtualizedListComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DVirtualizedGridComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DMaskPanelComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DMaskComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DSafeAreaComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DSizeBoxComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DScaleBoxComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DWrapBoxComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DUniformGridComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DGridPanelComponent", placement: "overlay", surface: null, inPlay: "always", playMeshKind: "2dlayout", inEditor: true },
  { classId: "2DButtonComponent", placement: "overlay", surface: "2d", inPlay: "asked", playMeshKind: "2dbutton", inEditor: true },
  { classId: "2DFocusTargetComponent", placement: "overlay", surface: null, inPlay: "never", playMeshKind: null, inEditor: false },
  { classId: "2DMaterialComponent", placement: "overlay", surface: "2d", inPlay: "always", playMeshKind: "2dmaterial", inEditor: true },
  { classId: "2DTextureComponent", placement: "overlay", surface: "2d", inPlay: "always", playMeshKind: "2dtexture", inEditor: true },
  { classId: "2DTextComponent", placement: "overlay", surface: "2d", inPlay: "always", playMeshKind: "2dtext", inEditor: true },
  { classId: "2DRichTextComponent", placement: "overlay", surface: "2d", inPlay: "always", playMeshKind: "2drichtext", inEditor: true },
  { classId: "2DPanelComponent", placement: "overlay", surface: "2d", inPlay: "always", playMeshKind: "2dpanel", inEditor: true },
  { classId: "2DBackgroundBlurComponent", placement: "overlay", surface: "2d", inPlay: "always", playMeshKind: "2dbackgroundblur", inEditor: true },
  { classId: "2DPostProcessingPanelComponent", placement: "overlay", surface: null, inPlay: "inLayer", playMeshKind: "2dpostprocesspanel", inEditor: true },
] as const satisfies readonly {
  readonly classId: string;
  readonly placement: EngineComponentPlacement;
  readonly surface: ComponentSurface | null;
  readonly inPlay: ComponentPlayVisual;
  readonly playMeshKind: string | null;
  readonly inEditor: boolean;
}[];

export type EngineComponentClassId = (typeof ENGINE_COMPONENT_DESCRIPTORS)[number]["classId"];
type DescriptorFor<Placement extends EngineComponentPlacement> = Extract<
  (typeof ENGINE_COMPONENT_DESCRIPTORS)[number],
  { placement: Placement }
>;

/** Every mesh kind or family a descriptor names. */
export type PlayMeshKind = NonNullable<(typeof ENGINE_COMPONENT_DESCRIPTORS)[number]["playMeshKind"]>;
/** The engine components an editor viewport builds a visual or helper for by their class (`inEditor`). */
export type EditorVisualComponentClassId = Extract<(typeof ENGINE_COMPONENT_DESCRIPTORS)[number], { inEditor: true }>["classId"];

/** Engine components with no local transform: their Details show no Transform and no transform getter reads them. */
export const TRANSFORMLESS_COMPONENT_CLASS_IDS: ReadonlySet<EngineComponentClassId> = new Set<EngineComponentClassId>([
  "MovementComponent",
  "DeformerComponent",
  "SaveGameComponent",
  "CodeComponent",
]);

/** Whether an engine component class has a local transform. A user subclass inherits the answer of its engine base. */
export function componentHasTransform(classId: string): boolean {
  return !(TRANSFORMLESS_COMPONENT_CLASS_IDS as ReadonlySet<string>).has(classId);
}

export const ENGINE_COMPONENT_CLASS_IDS: readonly EngineComponentClassId[] =
  ENGINE_COMPONENT_DESCRIPTORS.map((descriptor) => descriptor.classId);
export const SCENE_LAYER_DENIED_COMPONENT_CLASS_IDS: readonly DescriptorFor<"world">["classId"][] =
  ENGINE_COMPONENT_DESCRIPTORS.flatMap((descriptor) => descriptor.placement === "world" ? [descriptor.classId] : []) as DescriptorFor<"world">["classId"][];
export const SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS: readonly DescriptorFor<"overlay">["classId"][] =
  ENGINE_COMPONENT_DESCRIPTORS.flatMap((descriptor) => descriptor.placement === "overlay" ? [descriptor.classId] : []) as DescriptorFor<"overlay">["classId"][];

const SURFACES: ReadonlyMap<string, ComponentSurface | null> = new Map(
  ENGINE_COMPONENT_DESCRIPTORS.map((descriptor) => [descriptor.classId, descriptor.surface]),
);

/** The surface an engine component class draws (`ENGINE_COMPONENT_DESCRIPTORS`); null for none or an unknown class. */
export function componentSurface(classId: string): ComponentSurface | null {
  return SURFACES.get(classId) ?? null;
}

export const EDITOR_VISUAL_COMPONENT_CLASS_IDS: readonly EditorVisualComponentClassId[] =
  ENGINE_COMPONENT_DESCRIPTORS.flatMap((descriptor) => descriptor.inEditor ? [descriptor.classId] : []);

const PLAY_VISUALS: ReadonlyMap<string, { readonly inPlay: ComponentPlayVisual; readonly playMeshKind: PlayMeshKind | null }> = new Map(
  ENGINE_COMPONENT_DESCRIPTORS.map((descriptor) => [descriptor.classId, descriptor]),
);

/** When Play gives an engine component class a visual; never for an unknown class. */
export function componentPlayVisual(classId: string): ComponentPlayVisual {
  return PLAY_VISUALS.get(classId)?.inPlay ?? "never";
}

/** The mesh kind or family Play names an engine component class's visual by; null for none or an unknown class. */
export function componentPlayMeshKind(classId: string): PlayMeshKind | null {
  return PLAY_VISUALS.get(classId)?.playMeshKind ?? null;
}

const LAYER_ONLY_MESH_KINDS: ReadonlySet<string> = new Set(
  ENGINE_COMPONENT_DESCRIPTORS.flatMap((descriptor) => descriptor.placement === "overlay" && descriptor.playMeshKind ? [descriptor.playMeshKind] : []),
);

/** Whether only Scene Layer components draw with this mesh kind, so its visual can never belong to the world. */
export function isLayerOnlyMeshKind(meshKind: string | null | undefined): boolean {
  return meshKind != null && LAYER_ONLY_MESH_KINDS.has(meshKind);
}
