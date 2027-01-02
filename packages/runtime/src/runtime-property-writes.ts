import type { LayerComponents } from "./layer-components";
import type { StreamedPortals } from "./streamed-portals";
import type { CommandMessage } from "@haptic/bridge";
import {
  BACKGROUND_BLUR_CLASS_ID,
  componentValueOptions,
  componentValueRange,
  isComponentValueOption,
  CUSTOM_COLLISION_PRESET,
  holdEachToRange,
  holdToRange,
  parseBackgroundBlurProperties,
  isOverlayScrollClass,
  isUIControl2DClass, PORTAL_CLASS_ID,
  LAYER_COMPONENT_CLASS_ID,
  parseOverlayVisualStyle,
  supportsOverlayOpacity, supportsOverlayVisualStyle,
  type MaterialParameterValue,
} from "@haptic/core";
import {
  MaterialObject,
  PostProcessMaterialObject,
  SceneLayerPostProcessing,
  type Actor,
  type ActorComponent,
  type MaterialInstanceObject,
  type World,
  isLockedEngineClassId,
} from "@haptic/object-model";
import type { AudioParticleEmitter } from "./audio-particle-emitter";
import { componentVariableDefault } from "./component-authoring";
import type { OwnerAdmission } from "./owner-admission";
import type { RagdollWorldSync } from "./ragdoll-sync";
import { spriteLookOfComponent, type RenderCommandEmitter } from "./render-command-emitter";
import type { RenderSlots } from "./render-slots";
import type { RuntimeMaterialParameters } from "./runtime-material-parameters";
import type { RuntimeNavigation } from "./runtime-navigation";
import type { RuntimePhysicsWorlds } from "./runtime-physics-worlds";
import type { SceneLayerOverlay } from "./scene-layer-overlay";
import type { SceneRealizer } from "./scene-realizer";
import type { SimulationSession } from "./simulation-session";
import type { Text2DAppearRuntime } from "./text2d-appear-runtime";
import type { TickPipeline } from "./tick-pipeline";
import type { UIControls2DRuntime } from "./ui-controls2d-runtime";

interface RuntimePropertyWritesOptions {
  /** A loaded material parameter catalog also validates mesh material writes. */
  validateLegacyMeshParameters: boolean;
}

/** What `setLight` carries: every property of a light but its kind and Visibility, which its actor's assignment does. */
const LIGHT_PROPERTIES: ReadonlySet<string> = new Set([
  "color", "intensity", "enabled", "range", "innerAngle", "outerAngle", "castShadows", "shadowPriority", "groundColor",
]);

interface RuntimePropertyWritesHost {
  world(): World;
  simulation(): Pick<SimulationSession, "canEditActor">;
  materialParameters(): Pick<RuntimeMaterialParameters, "accepts" | "set" | "unchanged">;
  renderSlots(): Pick<RenderSlots, "recordedSlot">;
  renderEmitter(): Pick<RenderCommandEmitter,
    "rendersComponent" | "queueLight" | "emitLight" | "queueDeformers" | "emitActorDeformers" | "emitMaterialAssignments" |
    "emitRenderTargetCapture" | "emitActorOutlines" | "emitActorFogVolumes" | "emitActorDecals" | "emitActorReflectionProbes" | "queueComponentTransforms" | "emitComponentTransforms" |
    "emitMeshAssignment">;
  uiControls(): Pick<UIControls2DRuntime, "refresh">;
  layerComponents(): Pick<LayerComponents, "sync">;
  streamedPortals(): Pick<StreamedPortals, "linked">;
  overlay(): Pick<SceneLayerOverlay, "refreshControl" | "requestLayouts" | "refreshComponent" | "noteRenderTransform" | "noteOpacity">;
  textAppear(): Pick<Text2DAppearRuntime, "refresh">;
  /** Deformer and component transform changes made during a tick are sent after it. */
  ticks(): Pick<TickPipeline, "processing">;
  audioParticles(): Pick<AudioParticleEmitter, "emitParticles" | "emitParticleHidden" | "emitVoiceGain">;
  navigation(): Pick<RuntimeNavigation, "updateAgentParams">;
  physics(): Pick<RuntimePhysicsWorlds, "forActor" | "collisionPreset">;
  ragdolls(): Pick<RagdollWorldSync, "sync">;
  sceneRealizer(): Pick<SceneRealizer, "loadId">;
  emit(command: CommandMessage): void;
}

/**
 * What writing `next` to a component's variable stores, for a script and a timeline track alike: a number with a range
 * (`componentValueRange`) is held to it, so Get reads what is drawn, and a value that is no finite number leaves it as it is.
 * A size is held on each axis. A list property (`componentValueOptions`) keeps its value where `next` is none of its options.
 */
export function storedComponentWrite(component: ActorComponent, name: string, next: unknown): unknown {
  const range = componentValueRange(component.classId, name);
  if (!range) {
    const options = componentValueOptions(component.classId, name);
    return !options || isComponentValueOption(options, name, next) ? next
      : component.getVariable(name) ?? componentVariableDefault(component.classId, name, "3d");
  }
  if (Array.isArray(next) && next.length > 0 && next.every(Number.isFinite)) return holdEachToRange(next, range);
  return Number.isFinite(next) ? holdToRange(next as number, range) : component.getVariable(name) ?? componentVariableDefault(component.classId, name, "3d");
}

/**
 * Whether storing `next` over the component's `stored` value changes nothing, so the write needs no
 * `refreshComponent`: a script, timeline or tween writing the value a property already has sends no
 * command and syncs no physics or layout. Only equal strings, numbers and booleans (`Object.is`, so
 * -0 against 0 applies) qualify, because an array or object may have been changed in place and
 * written back. Excluded, because their refresh does more than send the value:
 * - `layer`, `mask` and `overlapMask`, which make the collider's preset Custom;
 * - `materialGuid`, which assigns the material again;
 * - any Particle component property, whose `assignParticle` restarts the system;
 * - a scroll box's `scrollX` and `scrollY`, which take the clamped scroll back from layout.
 * Callers compare in the stored form, after the normalization they store.
 */
export function unchangedComponentWrite(component: ActorComponent, name: string, stored: unknown, next: unknown): boolean {
  if (!Object.is(stored, next)) return false;
  const kind = typeof next;
  if (kind !== "string" && kind !== "number" && kind !== "boolean") return false;
  if (name === "layer" || name === "mask" || name === "overlapMask" || name === "materialGuid") return false;
  if (component.classId === "ParticleComponent") return false;
  return !((name === "scrollX" || name === "scrollY") && isOverlayScrollClass(component.classId));
}

/**
 * The side effects of a component property or material parameter write, on
 * the script path and the runtime Inspector path alike: `refreshComponent`
 * re-sends what a written component property changes (UI control and overlay
 * layout, overlay visual style, text reveal, deformers, material and mesh
 * assignments, capture, outlines, fog, component transforms, particles, voice
 * gain, Nav Agent parameters, physics), and `setMaterialParameter` validates
 * and sends a mesh or post-process material parameter, then records it. It
 * decides which commands a write needs; `RenderCommandEmitter` builds the
 * render ones. It holds no state and is not a registered subsystem.
 */
export class RuntimePropertyWrites {
  private readonly admission: OwnerAdmission;
  private readonly validateLegacyMeshParameters: boolean;
  private readonly host: RuntimePropertyWritesHost;

  constructor(admission: OwnerAdmission, options: RuntimePropertyWritesOptions, host: RuntimePropertyWritesHost) {
    this.admission = admission;
    this.validateLegacyMeshParameters = options.validateLegacyMeshParameters;
    this.host = host;
  }

  /**
   * Add Component put a component on `owner`: what the actor draws is sent again with it, as a write to one of its
   * properties would, and a Scene Layer lays out again. An actor without its slot is not realized yet, and its
   * realization sends every component it has by then. Nothing plays yet: a new Audio or Particle component has no
   * asset until a write gives it one. Its body follows from the World's component change (physics sync).
   */
  componentAdded(owner: Actor, component: ActorComponent): void {
    // Its own On Creation may have removed it or destroyed its actor.
    if (owner.destroyed || component.destroyed || component.owner !== owner) return;
    const slotId = this.host.renderSlots().recordedSlot(owner);
    if (slotId === undefined) return;
    this.host.renderEmitter().emitMeshAssignment(owner, slotId);
    this.host.overlay().refreshComponent(owner, component);
  }

  /**
   * Remove Component took a component off `owner`: what the actor draws is sent again without it, and a Scene Layer
   * lays out again. Its body follows from the World's component change (physics sync).
   */
  componentRemoved(owner: Actor): void {
    if (owner.destroyed) return;
    const slotId = this.host.renderSlots().recordedSlot(owner);
    if (slotId !== undefined) this.host.renderEmitter().emitMeshAssignment(owner, slotId);
    if (owner.sceneLayerId) this.host.overlay().requestLayouts();
  }

  refreshComponent(component: ActorComponent, propertyName?: string): void {
    const owner = component.owner;
    if (!owner || owner.destroyed) return;
    // A render transform is drawn only: the next publish sends it, with no layout, mesh or physics work.
    if (propertyName === "renderTransform") {
      this.host.overlay().noteRenderTransform(component);
      return;
    }
    // A project component's variables belong to its script: nothing drawn, simulated, heard or laid
    // out reads them, so writing one re-sends nothing. Only its visibility and transform reach the
    // components attached to it.
    if (propertyName !== undefined && propertyName !== "visible" && propertyName !== "transform" &&
      !isLockedEngineClassId(component.classId)) return;
    // A written Layer, Mask or Overlap Mask makes the collider Custom, keeping its preset's other values.
    if (propertyName === "layer" || propertyName === "mask" || propertyName === "overlapMask") {
      const preset = this.host.physics().collisionPreset(component.getVariable("collisionPreset"));
      if (preset) {
        for (const key of ["layer", "mask", "overlapMask"] as const)
          if (key !== propertyName) component.setVariable(key, preset[key]);
        component.setVariable("collisionPreset", CUSTOM_COLLISION_PRESET);
      }
    }
    // Opacity multiplies everything under the element: the next publish sends what its subtree inherits. A container
    // (a layout box, Button or Post-Processing Panel) draws nothing of its own with it.
    if (propertyName === "opacity" && supportsOverlayOpacity(component.classId)) {
      this.host.overlay().noteOpacity(owner);
      if (!supportsOverlayVisualStyle(component.classId)) return;
    }
    if (isUIControl2DClass(component.classId)) {
      this.host.uiControls().refresh(component);
      if (owner.sceneLayerId) this.host.overlay().refreshControl(owner, propertyName);
      return;
    }
    if ((propertyName === "opacity" || propertyName === "tint") && supportsOverlayVisualStyle(component.classId)) {
      const slotId = this.host.renderSlots().recordedSlot(owner);
      if (slotId !== undefined) this.host.emit({ type: "setOverlayVisualStyle", slotId, componentId: component.guid,
        style: parseOverlayVisualStyle({ opacity: component.variables.get("opacity"), tint: component.variables.get("tint") }) });
      return;
    }
    // A Sprite's Tint and flips change only how its quad draws: no rebuild, no collider change.
    if (component.classId === "SpriteComponent" && (propertyName === "tint" || propertyName === "flipX" || propertyName === "flipY")) {
      const slotId = this.host.renderSlots().recordedSlot(owner);
      if (slotId !== undefined) this.host.emit({ type: "setSpriteLook", slotId, componentId: component.guid, look: spriteLookOfComponent(component) });
      return;
    }
    // A light's properties change only how it shines (its kind is another light): nothing its actor draws is sent again.
    if ((component.classId === "LightComponent" || component.classId === "HemisphericFillLightComponent") && propertyName !== undefined && LIGHT_PROPERTIES.has(propertyName)) {
      const renderEmitter = this.host.renderEmitter();
      if (this.host.ticks().processing) renderEmitter.queueLight(component);
      else renderEmitter.emitLight(component);
      return;
    }
    // Blur Strength and Corner Radius change only how the quad draws: no layout, no rebuild.
    if ((propertyName === "blurStrength" || propertyName === "cornerRadius") && component.classId === BACKGROUND_BLUR_CLASS_ID) {
      const slotId = this.host.renderSlots().recordedSlot(owner);
      if (slotId !== undefined) this.host.emit({ type: "setBackgroundBlur", slotId, componentId: component.guid,
        properties: parseBackgroundBlurProperties(Object.fromEntries(component.variables)) });
      return;
    }
    if (component.classId === "2DRichTextComponent") this.host.textAppear().refresh(component);
    if (this.host.overlay().refreshComponent(owner, component, propertyName)) return;
    // Steering/tuning is consumed by the next motor tick; only dimensions
    // need immediate collider/query refresh after a property write.
    if (component.classId === "MovementComponent" && propertyName && propertyName !== "radius" && propertyName !== "height" && propertyName !== "colliderComponentId") return;
    // A Layer Component re-creates or updates its hosted content; only its pose goes with the actor's visual.
    if (component.classId === LAYER_COMPONENT_CLASS_ID && propertyName !== "transform") {
      this.host.layerComponents().sync(component);
      return;
    }
    // Where a portal leads and whether it lets actors through is asked every frame (`PortalTravel`): nothing drawn is made anew.
    if (component.classId === PORTAL_CLASS_ID && (propertyName === "linkTo" || propertyName === "teleportEnabled")) {
      if (propertyName === "linkTo") this.host.streamedPortals().linked(component);
      return;
    }
    const slotId = this.host.renderSlots().recordedSlot(owner);
    const renderEmitter = this.host.renderEmitter();
    // Set Visibility changes only what the component draws: physics, sound and navigation stay as they are.
    if (propertyName === "visible") {
      if (component.classId === "ParticleComponent") this.host.audioParticles().emitParticleHidden(owner, component);
      else if (slotId !== undefined) renderEmitter.emitMeshAssignment(owner, slotId);
      return;
    }
    if (component.classId === "DeformerComponent") {
      if (slotId !== undefined) {
        if (this.host.ticks().processing) renderEmitter.queueDeformers(owner);
        else renderEmitter.emitActorDeformers(owner, slotId);
      }
      return;
    }
    if (component.classId === "MeshComponent" && propertyName === "materialGuid") {
      // A staged material belongs to this existing native mesh. Re-emitting the
      // mesh assignment here would replace that owner between prepare/commit.
      if (slotId !== undefined) renderEmitter.emitMaterialAssignments([component], slotId, true);
      return;
    }
    if (component.classId === "DynamicRuntimeMeshComponent" &&
      (propertyName === "materialGuid" || propertyName === "enableCollision" || propertyName === "layer" || propertyName === "mask" || propertyName === "overlapMask" || propertyName === "collisionPreset")) {
      if (propertyName === "materialGuid" && slotId !== undefined) renderEmitter.emitMaterialAssignments([component], slotId, true);
      // Geometry collision changes are coalesced by the next physics step.
      return;
    }
    if (slotId !== undefined) {
      // A moved component takes what it carries with it, whatever its class: the lights, fog volumes, decals, probes
      // and capture lenses in its subtree follow with the actor's component transforms.
      if (propertyName === "transform") {
        if (this.host.ticks().processing) renderEmitter.queueComponentTransforms(owner, component);
        else renderEmitter.emitComponentTransforms(owner, slotId, component);
      }
      else if (component.classId === "RenderTargetCaptureComponent") renderEmitter.emitRenderTargetCapture(owner, slotId);
      else if (component.classId === "OutlineComponent") renderEmitter.emitActorOutlines(owner, slotId);
      else if (component.classId === "FogVolumeComponent") renderEmitter.emitActorFogVolumes(owner, slotId);
      else if (component.classId === "DecalComponent") renderEmitter.emitActorDecals(owner, slotId);
      else if (component.classId === "ReflectionProbeComponent") renderEmitter.emitActorReflectionProbes(owner, slotId);
      else if (component.classId !== "PhysicsConstraintComponent" && component.classId !== "RagdollComponent" && component.classId !== "MovementComponent") renderEmitter.emitMeshAssignment(owner, slotId);
    }
    // An effect plays where its actor is: assigned again for a move of its component, it would only start anew.
    if (component.classId === "ParticleComponent" && propertyName !== "transform") {
      this.host.audioParticles().emitParticles(owner, component, propertyName);
    }
    if (component.classId === "AudioComponent") {
      this.host.audioParticles().emitVoiceGain(component);
    }
    if (component.classId === "NavAgentComponent") {
      this.host.navigation().updateAgentParams(owner);
    }
    const sync = this.host.physics().forActor(owner);
    if (!sync) return;
    if (component.classId === "RagdollComponent" || component.classId === "MeshComponent") {
      // Ragdoll and mesh-collision edits can create or retire the owner's
      // body; reconcile that one actor from its own chain.
      this.host.ragdolls().sync();
      sync.syncActor(owner, this.host.world());
    } else sync.applyComponent(component);
  }

  /**
   * Scripts pass owner admission; the Inspector path (`inspector`) instead
   * needs a mesh material whose owner Simulate allows live edits on.
   */
  setMaterialParameter(material: MaterialInstanceObject, parameterName: string, parameter: MaterialParameterValue, inspector = false): boolean {
    if (inspector ? !(material instanceof MaterialObject) || !material.component.owner || !this.host.simulation().canEditActor(material.component.owner) : !this.admission.canRun(material)) return false;
    const validated = this.host.materialParameters().accepts(material, parameterName, parameter);
    if (!validated && (material instanceof PostProcessMaterialObject || this.validateLegacyMeshParameters)) return false;
    if (material instanceof PostProcessMaterialObject) {
      if (!material.entry.id) return false;
      const owner = material.owner;
      const target: Extract<CommandMessage, { type: "setPostProcessMaterialParameter" }>["owner"] = owner instanceof SceneLayerPostProcessing
        ? { kind: "sceneLayers" }
        : { kind: "scene", sceneAssetGuid: owner.assetGuid, sceneLoadId: this.host.sceneRealizer().loadId };
      this.host.emit({ type: "setPostProcessMaterialParameter", owner: target, entryId: material.entry.id,
        materialAssetGuid: material.materialAssetGuid, parameterName, parameter });
    } else {
      const component = material.component;
      const owner = component.owner;
      if (!owner || owner.destroyed || component.destroyed || component.getVariable("materialObject") !== material) return false;
      const slotId = this.host.renderSlots().recordedSlot(owner);
      if (slotId === undefined) return false;
      if (!this.host.renderEmitter().rendersComponent(owner, component)) return false;
      // A script writing the value the renderer already has (a Tick graph holding a parameter) sends
      // nothing; the value is still recorded, as every accepted write is. Post-process writes always
      // send: the renderer drops one while its owner loads, and only a later write repairs that.
      if (!inspector && validated && this.host.materialParameters().unchanged(material, parameterName, parameter)) {
        this.host.materialParameters().set(material, parameterName, parameter);
        return true;
      }
      this.host.emit({ type: "setMaterialParameter", slotId, componentId: component.guid,
        materialAssetGuid: material.materialAssetGuid, parameterName, parameter });
    }
    if (validated) this.host.materialParameters().set(material, parameterName, parameter);
    return true;
  }
}
