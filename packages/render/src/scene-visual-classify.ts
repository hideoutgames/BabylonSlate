/**
 * Pure classification of serialized actors for the editor scene: which components draw a visual, which actors need an
 * origin root and which helper billboard an actor shows. `scene-loader.ts` re-exports the public names.
 */
import {
  componentRenderTransformOf, componentSurface, EDITOR_VISUAL_COMPONENT_CLASS_IDS, type EditorVisualComponentClassId, identitySerializedTransform, isIdentityRenderTransform, isOverlayElementActor, isOverlayLayoutClass,
  MIRROR_CLASS_ID, OVERLAY_BUTTON_CLASS_ID, overlayButtonCurrentMaterial, overlayButtonHasMaterial, overlayButtons, overlayTurnedOff, PORTAL_CLASS_ID, POST_PROCESSING_PANEL_CLASS_ID, SPRING_ARM_COMPONENT_CLASS_ID,
  UNASSIGNED_SCENE_LABEL, UNITS_PER_METRE, waterKindForClass, type SerializedActor,
  type SerializedComponent, type SerializedTransform,
} from "@haptic/core";
import { authoredComponentActorTransform } from "./authored-transform-matrices";
import { light2DBillboardIcon, lightBillboardIcon, type EditorBillboardIcon } from "./editor-billboard";
import { isAuthoredLightClassId } from "./scene-illumination";

export function stringProp(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** The Timeline Clip proxy's Outline in the clip asset preview is editor-only, so it has no engine descriptor. */
const EDITOR_SURFACE_COMPONENT_CLASS_ID = "TimelineProxyShapeComponent";

/** What the editor builds a mesh for: a Scene Streaming component's marker is a visual of its own (`visualComponentsOf`). */
export type EditorVisualClassId = EditorVisualComponentClassId | typeof EDITOR_SURFACE_COMPONENT_CLASS_ID | "SceneStreamingComponent";

export const VISUAL_COMPONENT_CLASS_IDS: ReadonlySet<string> = new Set([...EDITOR_VISUAL_COMPONENT_CLASS_IDS, EDITOR_SURFACE_COMPONENT_CLASS_ID]);

function isEditorOnlyText3D(component: SerializedComponent): boolean {
  return component.classId === "Text3DComponent" && component.properties.editorOnly === true;
}

/**
 * First-match actor lookups behind the per-actor visual rules. A streaming
 * actor, an editor label and a 2D button each ask about other actors, so a full
 * load builds one index instead of scanning the scene per question. Built
 * lazily: scenes without those actors never pay for it.
 */
export class SceneActorIndex {
  private readonly actors: readonly SerializedActor[];
  private byId: Map<string, SerializedActor> | undefined;
  private labelParents: Set<string> | undefined;
  private elementParents: Set<string> | undefined;
  private off: ReturnType<typeof overlayTurnedOff> | undefined;

  constructor(actors: readonly SerializedActor[]) {
    this.actors = actors;
  }

  /** The first actor with this id, as `Array.find` answers. */
  find(id: string): SerializedActor | undefined {
    if (!this.byId) {
      this.byId = new Map();
      for (const actor of this.actors) if (!this.byId.has(actor.id)) this.byId.set(actor.id, actor);
    }
    return this.byId.get(id);
  }

  /** Whether an actor parented to `parentId` carries an editor-only Text3D label. */
  hasEditorLabelChild(parentId: string): boolean {
    if (!this.labelParents) {
      this.labelParents = new Set();
      for (const actor of this.actors) {
        if (actor.parentId != null && actor.components.some(isEditorOnlyText3D)) this.labelParents.add(actor.parentId);
      }
    }
    return this.labelParents.has(parentId);
  }

  /** Whether an actor parented to `parentId` is a 2D element (a 2D Button's label). */
  hasElementChild(parentId: string): boolean {
    this.elementParents ??= new Set(this.actors.flatMap((actor) => actor.parentId != null && isOverlayElementActor(actor) ? [actor.parentId] : []));
    return this.elementParents.has(parentId);
  }

  /** The ids of an actor's components that a 2D Button holding them turns off. */
  turnedOff(actorId: string): ReadonlySet<string> | undefined {
    this.off ??= overlayTurnedOff(this.actors);
    return this.off.get(actorId);
  }
}

/** The scene's actors: a raw list is scanned per question, an index answers directly. */
export type SceneActorSource = readonly SerializedActor[] | SceneActorIndex;

function findSceneActor(actors: SceneActorSource | undefined, id: string): SerializedActor | undefined {
  if (!actors) return undefined;
  return actors instanceof SceneActorIndex ? actors.find(id) : actors.find((entry) => entry.id === id);
}

function hasEditorLabelChild(actors: SceneActorSource | undefined, parentId: string): boolean {
  if (!actors) return false;
  return actors instanceof SceneActorIndex
    ? actors.hasEditorLabelChild(parentId)
    : actors.some((entry) => entry.parentId === parentId && entry.components.some(isEditorOnlyText3D));
}

function hasElementChild(actors: SceneActorSource | undefined, parentId: string): boolean {
  if (!actors) return false;
  return actors instanceof SceneActorIndex ? actors.hasElementChild(parentId)
    : actors.some((entry) => entry.parentId === parentId && isOverlayElementActor(entry));
}

const NO_BUTTONS: ReadonlySet<string> = new Set();
/** The ids of an actor's 2D Buttons that draw a rectangle, as in Play (`overlayButtons`). */
export function drawnOverlayButtons(actor: SerializedActor, allActors?: SceneActorSource): ReadonlySet<string> {
  const button = actor.components.find((component) => component.classId === OVERLAY_BUTTON_CLASS_ID);
  if (!button) return NO_BUTTONS;
  // A Prefab preview's stand-in has its component's id: on its parent's visual it draws its Material, as that component does in Play.
  if (button.id === actor.id && overlayButtonHasMaterial(button.properties)) return new Set([button.id]);
  return overlayButtons(actor, { parent: actor.parentId ? findSceneActor(allActors, actor.parentId) : undefined, holdsActors: hasElementChild(allActors, actor.id) }).drawn;
}

/** Whether a 2D Button that holds `component` of `actor` is off, which turns it off too (`overlayTurnedOff`): it shows its disabled look, as in Play. */
export function componentTurnedOff(actor: SerializedActor, component: SerializedComponent, allActors?: SceneActorSource): boolean {
  const off = allActors instanceof SceneActorIndex ? allActors.turnedOff(actor.id) : overlayTurnedOff(allActors ?? [actor]).get(actor.id);
  return off?.has(component.id) === true;
}

/** The Material a 2D Button shows in the editor: its Normal one, or its Disabled one while it is off. */
export const editorButtonMaterial = (component: SerializedComponent, turnedOff: boolean): string | null =>
  overlayButtonCurrentMaterial(turnedOff ? { ...component.properties, enabled: false } : component.properties);

export function visualComponentsOf(
  actor: SerializedActor,
  allActors?: SceneActorSource,
): SerializedComponent[] {
  const streaming = actor.components.find((component) => component.classId === "SceneStreamingComponent");
  if (streaming) {
    const text = actor.components.find(isEditorOnlyText3D);
    const marker = { ...streaming, parentId: null, transform: authoredComponentActorTransform(actor, streaming) };
    // Prefab previews represent each component as an actor. Its authored label
    // already exists on a child actor, so it must not gain a synthetic sibling.
    const childLabel = !text && hasEditorLabelChild(allActors, actor.id);
    if (childLabel) return [marker];
    return [marker, {
      // Placed and sized as `createSceneStreamingActor` makes its own label.
      ...(text ?? { id: `${streaming.id}:label`, classId: "Text3DComponent",
        transform: { ...identitySerializedTransform(), position: [0, 0.8 * UNITS_PER_METRE, 0] } }),
      parentId: streaming.id,
      properties: { size: 0.25 * UNITS_PER_METRE, alignment: "center", ...text?.properties,
        text: stringProp(streaming.properties.sceneName) ?? UNASSIGNED_SCENE_LABEL, editorOnly: true },
    }];
  }
  const parentStreaming = parentStreamingComponentOf(actor, allActors), buttons = drawnOverlayButtons(actor, allActors);
  return actor.components.filter((component) =>
    VISUAL_COMPONENT_CLASS_IDS.has(component.classId) && (component.classId !== OVERLAY_BUTTON_CLASS_ID || buttons.has(component.id)),
  ).map((component) => parentStreaming && component.classId === "Text3DComponent" && component.properties.editorOnly === true
    ? { ...component, properties: { ...component.properties, text: stringProp(parentStreaming.properties.sceneName) ?? UNASSIGNED_SCENE_LABEL } }
    : component);
}

/**
 * The component among `visuals` that `component`'s visual attaches to: its nearest ancestor with a visual, past any
 * without one; null attaches it to the actor's root.
 */
export function parentVisualComponentId(
  component: SerializedComponent,
  visuals: { has(componentId: string): boolean },
  componentsById: ReadonlyMap<string, SerializedComponent>,
): string | null {
  const visited = new Set<string>();
  let parentId = component.parentId ?? null;
  while (parentId && !visited.has(parentId)) {
    if (visuals.has(parentId)) return parentId;
    visited.add(parentId);
    parentId = componentsById.get(parentId)?.parentId ?? null;
  }
  return null;
}

export function parentStreamingComponentOf(
  actor: SerializedActor,
  allActors?: SceneActorSource,
): SerializedComponent | undefined {
  if (!actor.parentId || !actor.components.some(isEditorOnlyText3D)) return undefined;
  return findSceneActor(allActors, actor.parentId)?.components.find(
    (component) => component.classId === "SceneStreamingComponent",
  );
}

function isIdentitySerializedTransform(
  transform: SerializedTransform | undefined,
): boolean {
  const value = transform ?? identitySerializedTransform();
  return (
    value.position[0] === 0 &&
    value.position[1] === 0 &&
    value.position[2] === 0 &&
    value.rotation[0] === 0 &&
    value.rotation[1] === 0 &&
    value.rotation[2] === 0 &&
    value.rotation[3] === 1 &&
    value.scale[0] === 1 &&
    value.scale[1] === 1 &&
    value.scale[2] === 1
  );
}

export function isBillboardComponent(component: SerializedComponent): boolean {
  return (
    component.classId === "SceneStreamingComponent" ||
    isAuthoredLightClassId(component.classId) ||
    component.classId === "CameraComponent" ||
    component.classId === "RenderTargetCaptureComponent" ||
    component.classId === "AudioComponent" ||
    component.classId === "ParticleComponent" ||
    component.classId === "NavMeshComponent"
  );
}

/** Whether an actor owns an authored surface rather than only editor helpers. */
export function hasSurfaceVisual(actor: SerializedActor): boolean {
  return actor.components.some((component) =>
    component.classId === EDITOR_SURFACE_COMPONENT_CLASS_ID || componentSurface(component.classId) !== null,
  );
}

export function helperBillboardIconOf(
  actor: SerializedActor,
): EditorBillboardIcon | null {
  if (actor.components.some(c => isOverlayLayoutClass(c.classId) || c.classId === POST_PROCESSING_PANEL_CLASS_ID)) return null;
  if (actor.components.some((component) => component.classId === "SceneStreamingComponent")) return "default";
  if (hasSurfaceVisual(actor)) return null;
  const fill = actor.components.find(
    (component) => component.classId === "HemisphericFillLightComponent",
  );
  if (fill) return "directional_light";
  if (actor.components.some((component) => component.classId === "AreaRectLightComponent")) return "directional_light";
  const light = actor.components.find(
    (component) => component.classId === "LightComponent",
  );
  if (light) return lightBillboardIcon(light.properties.lightKind);
  const light2D = actor.components.find((component) => component.classId === "Light2DComponent");
  if (light2D) return light2DBillboardIcon(light2D.properties.lightKind);
  if (actor.components.some((component) => component.classId === "CameraComponent" || component.classId === "RenderTargetCaptureComponent")) {
    return "camera";
  }
  if (actor.components.some((component) => component.classId === "AudioComponent")) {
    return "audio";
  }
  if (
    actor.components.some((component) => component.classId === "ParticleComponent")
  ) {
    return "particle";
  }
  if (actor.components.some((component) => component.classId === "NavMeshComponent")) {
    return "navmesh";
  }
  return "default";
}

export function needsOriginRoot(
  actor: SerializedActor,
  allActors?: SceneActorSource,
): boolean {
  const visuals = visualComponentsOf(actor, allActors);
  return (
    actor.components.some(c => isOverlayLayoutClass(c.classId) || c.classId === POST_PROCESSING_PANEL_CLASS_ID) ||
    helperBillboardIconOf(actor) !== null ||
    visuals.length > 1 ||
    visuals.some((component) => component.classId === "CableComponent" || component.classId === MIRROR_CLASS_ID || component.classId === PORTAL_CLASS_ID) ||
    visuals.some((component) => component.classId === "DynamicRuntimeMeshComponent") ||
    visuals.some((component) => waterKindForClass(component.classId) !== null || component.classId === "WaterRemovalVolumeComponent" || component.classId === "SplineComponent") ||
    visuals.some((component) => component.classId === "FogVolumeComponent" || component.classId === "DecalComponent" || component.classId === "ReflectionProbeComponent") ||
    visuals.some((component) => component.classId === "LandscapeComponent" || component.classId === "FoliageComponent") ||
    visuals.some((component) => !isIdentitySerializedTransform(component.transform)) ||
    // A component's render transform is its own visual's pivot: child actors attach to an origin that never carries it.
    visuals.some((component) => !isIdentityRenderTransform(componentRenderTransformOf(component))) ||
    visuals.some(isBillboardComponent) ||
    visuals.some((component) => component.classId === "ColliderComponent") ||
    visuals.some((component) => component.classId === SPRING_ARM_COMPONENT_CLASS_ID) ||
    visuals.some(
      (component) =>
        component.classId === "NavMeshBlockerComponent" ||
        component.classId === "BlockingVolumeComponent" ||
        component.classId === "TimelineProxyShapeComponent",
    )
  );
}
