import { cameraProjectionMode } from "@haptic/core";
import { isPlayRenderable, playMeshKindOf } from "./play-component-visuals";
import { playPortalOf } from "./portal-links";
import type { CommandMessage, PlayLightProperties } from "@haptic/bridge";
import {
  componentCastsShadows,
  areaRectLightBindings,
  light2DBindings,
  LIGHT_2D_CLASS_ID,
  parseSurfaceShadingMode,
  isDefaultSpriteLook,
  parseSpriteLook,
  type SpriteLook,
  deformerBindings,
  DEFORMER_PROPERTY_KEYS,
  fogVolumeBindings,
  decalBindings,
  reflectionProbeBindings,
  isInteractiveUIControl2DClass,
  overlayActorRootVisual,
  isOverlayLayoutClass,
  isUIControl2DClass,
  normalizeWaterBody,
  normalizeWaterRemoval,
  outlineBindings,
  overlayPanelDestFromScale,
  parseFoliageProperties,
  parseJoystick2DProperties,
  parseLandscapeProperties,
  parseMirrorProperties,
  PORTAL_CLASS_ID,
  parseOverlayPanelProperties,
  parseOverlayVisualStyle,
  parseSceneLayerHitTest,
  parseSkyboxProperties,
  parseSpringArmProperties,
  parseText2DProperties,
  isOverlayElementActor,
  overlayActorDraws,
  overlayButtonCurrentMaterial,
  overlayButtons,
  type OverlayButtons,
  TEXT2D_LINE_WRAP_KEY,
  POST_PROCESSING_PANEL_CLASS_ID,
  BACKGROUND_BLUR_CLASS_ID,
  parseBackgroundBlurProperties,
  parseText3DProperties,
  SPRING_ARM_COMPONENT_CLASS_ID,
  supportsOverlayVisualStyle,
  waterKindForClass,
  type SerializedComponent,
  type SerializedScene,
  type Transform,
  DEFAULT_CAMERA_FAR_CLIP,
  DEFAULT_CAMERA_NEAR_CLIP,
  DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE,
  DEFAULT_LIGHT_RANGE,
} from "@haptic/core";
import { MaterialObject, type Actor, type ActorComponent, type World } from "@haptic/object-model";
import { actorParentGuid } from "./actor-world-transform";
import { overlayPanelLayoutDest } from "./scene-layer-layout";
import { samePlainData } from "./plain-data";
import { overlaySlotActor } from "./scene-layer-layout-inputs";
import { layerElementTurnedOff } from "./scene-layer-turned-off";
import { layerActorTakesPointer, layerComponentTakesInput } from "./scene-layer-visibility";
import type { CableWorldSync } from "./cable-sync";
import type { SpringArmProbeSync } from "./spring-arm-probe";
import type { PhysicsWorldKind } from "@haptic/physics";
import type { DynamicRuntimeMeshSync } from "./dynamic-runtime-mesh";
import type { Painter2DRuntime } from "./painter2d-runtime";
import { RenderCommandState, type TilemapCellWrite } from "./render-command-state";
import { captureComponent, captureLocalTransform, captureProperties } from "./render-targets";
import type { RuntimeMaterialParameters } from "./runtime-material-parameters";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import type { Text2DAppearRuntime } from "./text2d-appear-runtime";
import type { UIControls2DRuntime } from "./ui-controls2d-runtime";

interface RenderCommandEmitterHost {
  world(): World;
  /** The Physics World of the Scene; a Scene Layer's is always 2D. */
  physicsKind(): PhysicsWorldKind;
  /** The actor belongs to a streamed Scene (its Skybox stays with the main Scene). */
  isStreamActor(actor: Actor): boolean;
  /** The main Scene, for its default camera and its view. */
  playScene(): SerializedScene | undefined;
  /** The render slot this actor's own commands target. */
  slot(actor: Actor): number | undefined;
  cables(): Pick<CableWorldSync, "assign">;
  springArmProbes(): Pick<SpringArmProbeSync, "assign">;
  dynamicMeshes(): Pick<DynamicRuntimeMeshSync, "assign">;
  uiControls(): Pick<UIControls2DRuntime, "payload">;
  painters(): Pick<Painter2DRuntime, "payload">;
  textAppear(): Pick<Text2DAppearRuntime, "progress" | "letterPoses" | "displayText">;
  materialParameters(): Pick<RuntimeMaterialParameters, "captureOverrides" | "resend">;
  emit(command: CommandMessage): void;
  /** The outlines the actor casts 2D light shadows with, in its own frame before its world scale (`RuntimePhysicsWorlds.occluders2D`). */
  occluders2D?(actor: Actor): { shapes: Array<{ closed: boolean; points: number[] }>; bodyShapes: Array<{ closed: boolean; points: number[] }> };
}

/**
 * Builds and sends an actor's component render commands: `assignMesh`,
 * materials, outlines, deformers, fog volumes, render target capture, area
 * lights and component transforms. The driver decides when; this owns what
 * each slot was last sent, so a later call sends only a change or the
 * clearing command.
 */
export class RenderCommandEmitter implements RuntimeSubsystem {
  private readonly state = new RenderCommandState();
  /** Global `setActorDeformers` revision; never reset for the driver's lifetime. */
  private deformerRevision = 0;
  private readonly componentsWithMaterialAssignment = new WeakSet<ActorComponent>();
  private readonly host: RenderCommandEmitterHost;

  constructor(host: RenderCommandEmitterHost) { this.host = host; }

  releaseSlot(slotId: number, owner: Actor | undefined): void {
    this.state.releaseSlot(slotId, owner);
  }

  /** Send this actor's deformers after the current tick (`flushDeformers`). */
  queueDeformers(actor: Actor): void {
    this.state.dirtyDeformerActors.add(actor);
  }

  /**
   * Send this actor's component transforms after the current tick
   * (`flushComponentTransforms`): a tween or script moving several components
   * in one tick sends one message for the actor, not one per write.
   */
  queueComponentTransforms(actor: Actor, moved: ActorComponent): void {
    this.state.dirtyComponentTransformActors.add(actor);
    const carried = posedBindingClassesUnder(actor, moved);
    if (!carried) return;
    const waiting = this.state.dirtyPosedBindings.get(actor);
    if (waiting) for (const classId of carried) waiting.add(classId);
    else this.state.dirtyPosedBindings.set(actor, carried);
  }

  /** What a 2D Rich Text's assignment draws beyond its variables: its reveal, letter poses and expanded text. */
  private richTextDraw(component: ActorComponent): RichTextDraw {
    const textAppear = this.host.textAppear();
    return { progress: textAppear.progress(component), poses: textAppear.letterPoses(component), text: textAppear.displayText(component) };
  }

  /** The component is one of the owner's Play renderables, so it has a native view. */
  rendersComponent(owner: Actor, component: ActorComponent): boolean {
    const buttons = actorOverlayButtons(owner, this.host.world());
    return owner.components.some((entry) => entry === component && isPlayRenderable(entry, buttons, this.host.physicsKind()));
  }

  /** Send the Material a 2D Button draws now (its state's, `overlayButtonCurrentMaterial`), when it draws one at all. */
  emitOverlayButtonMaterial(button: ActorComponent, slotId: number): void {
    const owner = button.owner;
    if (!owner || owner.destroyed) return;
    const renderables = playRenderablesOf(owner.components, actorOverlayButtons(owner, this.host.world()), this.host.physicsKind());
    if (!renderables.includes(button)) return;
    this.emitMaterialAssignments([button], slotId, playPartsNeeded(renderables));
  }

  emitActorOutlines(actor: Actor, slotId: number): void {
    const components = actor.components.filter((component) => !component.destroyed && component.classId === "OutlineComponent");
    if (components.length || this.state.outlineSlots.has(slotId)) {
      const outlines = outlineBindings(actor.guid, components.map((component) => ({
        id: component.guid, classId: component.classId,
        properties: { ...Object.fromEntries(["enabled", "color", "width", "throughMeshes"].map((key) =>
          [key, key === "color" && component.getVariable(key) != null ? rgbTuple(component.getVariable(key)) : component.getVariable(key)])), ...offWhenHidden(component) },
      })));
      this.host.emit({ type: "setActorOutlines", slotId, actorId: actor.guid, outlines });
      if (outlines.length) this.state.outlineSlots.add(slotId); else this.state.outlineSlots.delete(slotId);
    }
  }

  emitActorDeformers(actor: Actor, slotId: number): void {
    this.state.dirtyDeformerActors.delete(actor);
    const components = actor.components.filter((component) => !component.destroyed &&
      (component.classId === "DeformerComponent" || component.classId === "MeshComponent"));
    if (!components.some((component) => component.classId === "DeformerComponent") && !this.state.deformerSnapshots.has(slotId)) return;
    const deformers = actor.sceneLayerId ? [] : deformerBindings(actor.guid, components.map((component) => ({
      id: component.guid, classId: component.classId, ...(component.sourceId ? { sourceId: component.sourceId } : {}),
      properties: component.classId === "DeformerComponent"
        ? Object.fromEntries(DEFORMER_PROPERTY_KEYS.map((key) => [key, component.getVariable(key)])) : {},
    })));
    const snapshot = JSON.stringify(deformers);
    if (snapshot === this.state.deformerSnapshots.get(slotId) || (!deformers.length && !this.state.deformerSnapshots.has(slotId))) return;
    this.state.deformerSnapshots.set(slotId, snapshot);
    this.host.emit({ type: "setActorDeformers", slotId, actorId: actor.guid, revision: ++this.deformerRevision, deformers });
  }

  flushDeformers(): void {
    for (const actor of this.state.dirtyDeformerActors) {
      const slotId = this.host.slot(actor);
      if (!actor.destroyed && slotId !== undefined) this.emitActorDeformers(actor, slotId);
    }
    this.state.dirtyDeformerActors.clear();
  }

  /** Send this light's properties after the current tick (`flushLights`): a Timeline's tracks write several of one light. */
  queueLight(component: ActorComponent): void {
    this.state.dirtyLights.add(component);
  }

  flushLights(): void {
    for (const component of this.state.dirtyLights) this.emitLight(component);
    this.state.dirtyLights.clear();
  }

  /** The light's properties, when they are not what its actor's assignment or the last `setLight` sent. */
  emitLight(component: ActorComponent): void {
    const owner = component.owner;
    if (!owner || owner.destroyed || component.destroyed) return;
    const slotId = this.host.slot(owner), sent = this.state.lights.get(component);
    // One no assignment sent yet goes with the first.
    if (slotId === undefined || !sent) return;
    const light = lightAssignPayload(component);
    if (samePlainData(sent, light)) return;
    this.state.lights.set(component, light);
    this.host.emit({ type: "setLight", slotId, componentId: component.guid, light });
  }

  private lightPayload(component: ActorComponent): PlayLightProperties {
    const light = lightAssignPayload(component);
    this.state.lights.set(component, light);
    return light;
  }

  /** Send the component transforms that wait: those of Scene Layer actors (`layers`) once a layout ran, which places what a write moved. */
  flushComponentTransforms(layers = false): void {
    for (const actor of this.state.dirtyComponentTransformActors) {
      if (!!actor.sceneLayerId !== layers) continue;
      this.state.dirtyComponentTransformActors.delete(actor);
      const slotId = this.host.slot(actor);
      if (!actor.destroyed && slotId !== undefined) this.sendComponentTransforms(actor, slotId);
      else this.state.dirtyPosedBindings.delete(actor);
    }
  }

  /**
   * Send a cell Set Tile wrote with the tick's others (`flushTilemapCells`). Returns whether it is the first waiting, so
   * a write outside a tick knows to flush.
   */
  queueTilemapCell(component: ActorComponent, assetGuid: string, write: TilemapCellWrite): boolean {
    const waiting = this.state.tilemapCellWrites;
    const first = waiting.size === 0;
    let maps = waiting.get(component);
    if (!maps) waiting.set(component, maps = new Map());
    const writes = maps.get(assetGuid);
    if (writes) writes.push(write);
    else maps.set(assetGuid, [write]);
    return first;
  }

  /**
   * One message for each Tilemap whose cells changed: the renderer rebuilds a chunk once however many of its cells were
   * written, and the actor's 2D light shadows follow once.
   */
  flushTilemapCells(): void {
    for (const [component, maps] of this.state.tilemapCellWrites) {
      const owner = component.owner;
      const slotId = owner && !owner.destroyed && !component.destroyed ? this.host.slot(owner) : undefined;
      if (!owner || slotId === undefined) continue;
      for (const [assetGuid, writes] of maps)
        this.host.emit({ type: "setTilemapCells", slotId, componentId: component.guid, assetGuid, writes });
      this.emitActorOccluders2D(owner, slotId);
    }
    this.state.tilemapCellWrites.clear();
  }

  emitActorFogVolumes(actor: Actor, slotId: number): void {
    this.emitComponentBindings(slotId, this.state.fogVolumeSlots,
      !actor.sceneLayerId && hasLiveComponent(actor, "FogVolumeComponent"),
      () => fogVolumeBindings(liveBindingInputs(actor, "FogVolumeComponent", (component) => ({
        enabled: component.getVariable("enabled"), shape: component.getVariable("shape"), size: sizeTuple(component),
        density: component.getVariable("density"), edgeFalloff: component.getVariable("edgeFalloff"),
        ...offWhenHidden(component),
      }))),
      (volumes) => this.host.emit({ type: "setFogVolumes", slotId, actorId: actor.guid, volumes }));
  }

  emitActorDecals(actor: Actor, slotId: number): void {
    this.emitComponentBindings(slotId, this.state.decalSlots,
      !actor.sceneLayerId && hasLiveComponent(actor, "DecalComponent"),
      () => decalBindings(liveBindingInputs(actor, "DecalComponent", (component) => ({
        enabled: component.getVariable("enabled"),
        materialGuid: component.getVariable("materialGuid"),
        tint: rgbTuple(component.getVariable("tint")),
        opacity: component.getVariable("opacity"),
        size: sizeTuple(component),
        fadeAngle: component.getVariable("fadeAngle"),
        sortOrder: component.getVariable("sortOrder"),
        cullDistance: component.getVariable("cullDistance"),
        ...offWhenHidden(component),
      }))),
      (decals) => this.host.emit({ type: "setDecals", slotId, actorId: actor.guid, decals }));
  }

  emitActorReflectionProbes(actor: Actor, slotId: number): void {
    this.emitComponentBindings(slotId, this.state.reflectionProbeSlots,
      !actor.sceneLayerId && hasLiveComponent(actor, "ReflectionProbeComponent"),
      () => reflectionProbeBindings(liveBindingInputs(actor, "ReflectionProbeComponent", (component) => ({
        enabled: component.getVariable("enabled"), size: sizeTuple(component), resolution: component.getVariable("resolution"),
      }))),
      (probes) => this.host.emit({ type: "setReflectionProbes", slotId, actorId: actor.guid, probes }));
  }

  // A separate component command also handles actors with meshes, multiple
  // emitters and asynchronous model loading. It uses the same view owner.
  private emitActorAreaLights(actor: Actor, slotId: number): void {
    this.emitComponentBindings(slotId, this.state.areaLightSlots, hasLiveComponent(actor, "AreaRectLightComponent"),
      () => areaRectLightBindings(liveBindingInputs(actor, "AreaRectLightComponent", (component) => ({ ...Object.fromEntries(
        ["enabled", "width", "height", "color", "intensity", "textureGuid"].map((key) =>
          [key, key === "color" ? rgbTuple(component.getVariable(key)) : component.getVariable(key)])), ...offWhenHidden(component) }))),
      (lights) => this.host.emit({ type: "setAreaLights", slotId, lights }));
  }

  /** The actor's 2D lights; a Scene Layer draws unlit, so its actors send none. */
  private emitActorLights2D(actor: Actor, slotId: number): void {
    this.emitComponentBindings(slotId, this.state.light2DSlots, !actor.sceneLayerId && hasLiveComponent(actor, LIGHT_2D_CLASS_ID),
      () => light2DBindings(liveBindingInputs(actor, LIGHT_2D_CLASS_ID, (component) => ({ ...Object.fromEntries(
        ["enabled", "lightKind", "color", "intensity", "radius", "innerRadius", "outerAngle", "innerAngle", "castShadows"].map((key) =>
          [key, key === "color" ? rgbTuple(component.getVariable(key)) : component.getVariable(key)])), ...offWhenHidden(component) }))),
      (lights) => this.host.emit({ type: "setLights2D", slotId, lights }));
  }

  /**
   * The actor's 2D shadow casters (its light-blocking Collider, Sprite and Tilemap shapes), sent with its visual and
   * whenever they may have changed; a send identical to the slot's last one is skipped.
   */
  emitActorOccluders2D(actor: Actor, slotId: number): void {
    const casters = actor.sceneLayerId ? undefined : this.host.occluders2D?.(actor);
    const shapes = casters?.shapes ?? [], bodyShapes = casters?.bodyShapes ?? [];
    const has = shapes.length > 0 || bodyShapes.length > 0;
    const signature = has ? JSON.stringify([shapes, bodyShapes]) : "";
    if ((this.state.occluder2DSignatures.get(slotId) ?? "") === signature && has === this.state.occluder2DSlots.has(slotId)) return;
    this.emitComponentBindings(slotId, this.state.occluder2DSlots, has, () => [shapes, bodyShapes],
      (sent) => this.host.emit({ type: "setOccluders2D", slotId, shapes: sent[0] ?? [], bodyShapes: sent[1] ?? [] }));
    if (signature) this.state.occluder2DSignatures.set(slotId, signature);
    else this.state.occluder2DSignatures.delete(slotId);
  }

  /** Send the slot's bindings when it `has` any, or the empty list when its last send (in `slots`) had some. */
  private emitComponentBindings<T>(slotId: number, slots: Set<number>, has: boolean, bind: () => T[], emit: (bindings: T[]) => void): void {
    if (!has && !slots.has(slotId)) return;
    const bindings = has ? bind() : [];
    emit(bindings);
    if (bindings.length) slots.add(slotId); else slots.delete(slotId);
  }

  private cameraAssignPayload(
    camera: ActorComponent,
  ): NonNullable<Extract<CommandMessage, { type: "assignMesh" }>["camera"]> {
    return {
      projectionMode: cameraProjectionMode(this.host.playScene()?.viewportMode, camera.getVariable("projectionMode")),
      fieldOfView: Number(camera.getVariable("fieldOfView") ?? 60),
      orthographicSize: Number(camera.getVariable("orthographicSize") ?? DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE),
      nearClip: Number(camera.getVariable("nearClip") ?? DEFAULT_CAMERA_NEAR_CLIP),
      farClip: Number(camera.getVariable("farClip") ?? DEFAULT_CAMERA_FAR_CLIP),
    };
  }

  emitRenderTargetCapture(actor: Actor, slotId: number): void {
    const component = captureComponent(actor);
    if (!component && !this.state.captureSlots.has(slotId)) return;
    this.host.emit({
      type: "configureRenderTargetCapture", actorGuid: actor.guid, slotId,
      settings: component ? captureProperties(component) : null,
      ...(component ? { transform: captureLocalTransform(component) } : {}),
    });
    if (component) this.state.captureSlots.add(slotId); else this.state.captureSlots.delete(slotId);
  }

  /**
   * Send this actor's component transforms now that `moved` changed, a Scene Layer actor's after the next layout
   * (`flushComponentTransforms`).
   */
  emitComponentTransforms(actor: Actor, slotId: number, moved: ActorComponent): void {
    this.queueComponentTransforms(actor, moved);
    if (actor.sceneLayerId) return;
    this.state.dirtyComponentTransformActors.delete(actor);
    this.sendComponentTransforms(actor, slotId);
  }

  /**
   * The actor's component transforms, then the bindings that carry a moved component's pose in their transform chain
   * (`POSED_BINDING_CLASSES`): they are not Play renderables, so the transforms command does not place them.
   */
  private sendComponentTransforms(actor: Actor, slotId: number): void {
    this.sendRenderableTransforms(actor, slotId);
    const carried = this.state.dirtyPosedBindings.get(actor);
    if (!carried) return;
    this.state.dirtyPosedBindings.delete(actor);
    if (carried.has("RenderTargetCaptureComponent")) this.emitRenderTargetCapture(actor, slotId);
    if (carried.has("FogVolumeComponent")) this.emitActorFogVolumes(actor, slotId);
    if (carried.has("DecalComponent")) this.emitActorDecals(actor, slotId);
    if (carried.has("ReflectionProbeComponent")) this.emitActorReflectionProbes(actor, slotId);
    if (carried.has("AreaRectLightComponent")) this.emitActorAreaLights(actor, slotId);
    if (carried.has(LIGHT_2D_CLASS_ID)) this.emitActorLights2D(actor, slotId);
  }

  private sendRenderableTransforms(actor: Actor, slotId: number): void {
    const renderables = playRenderablesOf(actor.components, actorOverlayButtons(actor, this.host.world()), this.host.physicsKind());
    const ids = new Set(renderables.map(component => component.guid));
    const components = new Map(actor.components.map(component => [component.guid, component]));
    this.host.emit({ type: "setComponentTransforms", slotId, parts: renderables.map(component => ({
      componentId: component.guid, parentId: nearestVisualParentId(component, components, ids),
      transform: { position: { ...component.transform.position }, rotation: { ...component.transform.rotation }, scale: { ...component.transform.scale } },
      ...nonVisualParents(component, components, ids),
    })) });
  }

  /** Send a Scene Layer actor's mesh assignment again when its 2D Buttons no longer click and draw as the last one said. */
  refreshOverlayButtons(actor: Actor, slotId: number): void {
    const sent = this.state.overlayButtons.get(slotId);
    if (sent !== undefined && sent !== overlayPicks(actor, this.host.world()).state) this.emitMeshAssignment(actor, slotId);
  }

  emitMeshAssignment(actor: Actor, slotId: number): void {
    if (this.host.world().classRegistry.isA(actor.classId, "SceneStreamingActor")) return;
    const picks = actor.sceneLayerId ? overlayPicks(actor, this.host.world()) : undefined;
    if (picks) this.state.overlayButtons.set(slotId, picks.state);
    this.emitRenderTargetCapture(actor, slotId);
    this.emitActorOutlines(actor, slotId);
    this.emitActorDeformers(actor, slotId);
    this.emitActorFogVolumes(actor, slotId);
    this.emitActorDecals(actor, slotId);
    this.emitActorReflectionProbes(actor, slotId);
    this.emitActorAreaLights(actor, slotId);
    this.emitActorLights2D(actor, slotId);
    this.emitActorOccluders2D(actor, slotId);
    const renderables = playRenderablesOf(this.host.isStreamActor(actor)
      ? actor.components.filter((component) => component.classId !== "SkyboxComponent")
      : actor.components, picks ? picks.buttons : actorOverlayButtons(actor, this.host.world()), this.host.physicsKind());
    if (renderables.length > 0) {
      const primary = renderables[0]!;
      const meshKind = playMeshKindOf(primary);
      const panelComp = renderables.find(
        (component) => component.classId === "2DPanelComponent",
      );
      const overlayPanel = panelComp
        ? {
            ...parseOverlayPanelProperties(overlayPanelVariables(panelComp)),
            ...(overlayPanelLayoutDest.get(panelComp) ?? overlayPanelDestFromScale(
              actor.transform.scale.x,
              actor.transform.scale.y,
            )),
          }
        : null;
      const assetGuid =
        primary.classId === POST_PROCESSING_PANEL_CLASS_ID ? null
        : overlayPanel
          ? overlayPanel.source === "material"
            ? overlayPanel.materialGuid
            : overlayPanel.textureGuid
          : visualAssetGuid(primary);
      const renderableIds = new Set(renderables.map((component) => component.guid));
      const componentsByGuid = new Map(
        actor.components.map((component) => [component.guid, component]),
      );
      const parts = playPartsNeeded(renderables) ||
        renderables.some((component) => component.classId === SPRING_ARM_COMPONENT_CLASS_ID)
        ? renderables.map((component) => {
            // A Joystick reads its variables for both its visual style and its own properties.
            const variables = component.classId === "2DJoystickComponent" ? Object.fromEntries(component.variables) : undefined;
            // An arm's Camera Probe runs while its visual is in the scene.
            if (component.classId === SPRING_ARM_COMPONENT_CLASS_ID) this.host.springArmProbes().assign(component);
            return {
              ...playMeshPartOf(
                component,
                nearestVisualParentId(
                  component,
                  componentsByGuid,
                  renderableIds,
                ),
                component.classId === "2DRichTextComponent" ? this.richTextDraw(component) : undefined,
              ),
              ...(supportsOverlayVisualStyle(component.classId) ? { overlayStyle: parseOverlayVisualStyle(variables ?? Object.fromEntries(component.variables)) } : {}),
              ...(component.classId === "CableComponent" ? { cable: this.host.cables().assign(component) } : {}),
              ...(component.classId === "2DPanelComponent" ? { overlayPanel: {
                ...parseOverlayPanelProperties(overlayPanelVariables(component)),
                ...(overlayPanelLayoutDest.get(component) ?? overlayPanelDestFromScale(actor.transform.scale.x * component.transform.scale.x, actor.transform.scale.y * component.transform.scale.y)),
              } } : {}),
              ...(variables ? { joystick: parseJoystick2DProperties(variables) } : {}),
              ...(isUIControl2DClass(component.classId) ? { uiControl: { classId: component.classId, properties: this.host.uiControls().payload(component) } } : {}),
              ...(component.classId === "2DPainterComponent" ? { painter: this.host.painters().payload(component) } : {}),
              ...(component.classId === BACKGROUND_BLUR_CLASS_ID ? { backgroundBlur: parseBackgroundBlurProperties(Object.fromEntries(component.variables)) } : {}),
              ...(component.classId === "DynamicRuntimeMeshComponent" ? { dynamicMesh: this.host.dynamicMeshes().assign(component) } : {}),
              ...(component.classId === "LightComponent" || component.classId === "HemisphericFillLightComponent" ? { light: this.lightPayload(component) } : {}),
              ...(component.classId === "CameraComponent" ? { camera: this.cameraAssignPayload(component) } : {}),
              ...nonVisualParents(component, componentsByGuid, renderableIds),
              ...(picks?.parts.has(component.guid) ? { pick: picks.parts.get(component.guid)! } : {}),
            };
          })
        : undefined;
      const skyboxComp = renderables.find(
        (component) => component.classId === "SkyboxComponent",
      );
      const text3dComp = renderables.find(
        (component) => component.classId === "Text3DComponent",
      );
      const text2dComp = renderables.find(
        (component) =>
          component.classId === "2DTextComponent" ||
          component.classId === "2DRichTextComponent",
      );
      // An actor is looked through its first Camera component.
      const camera = renderables.find(component => component.classId === "CameraComponent");
      const light = renderables.find(component => component.classId === "LightComponent" || component.classId === "HemisphericFillLightComponent");
      this.host.emit({
        type: "assignMesh",
        slotId,
        meshAssetGuid: assetGuid,
        meshKind,
        actorGuid: actor.guid,
        ...(!parts
          ? {
              primaryComponentId: primary.guid,
              ...(primary.getVariable("visible") === false ? { hidden: true } : {}),
              castShadows: componentCastsShadows(primary.classId, primary.getVariable("castShadows")),
              receiveShadows: primary.getVariable("receiveShadows") !== false,
              ...playOccluderOf(primary),
            }
          : {}),
        ...(supportsOverlayVisualStyle(primary.classId) ? { overlayStyle: parseOverlayVisualStyle(Object.fromEntries(primary.variables)) } : {}),
        ...(meshKind === "sprite" || meshKind === "tilemap"
          ? { ...playSortingOf(primary), ...playShadingOf(primary), ...playSpriteLookOf(primary) }
          : {}),
        ...(actor.sceneLayerId
          ? {
              sceneLayerId: actor.sceneLayerId,
              ...picks!.actor,
            }
          : {}),
        ...(skyboxComp
          ? {
              skybox: parseSkyboxProperties(Object.fromEntries(skyboxComp.variables)),
            }
          : {}),
        ...(text3dComp
          ? {
              text3d: text3dAssignPayload(text3dComp),
            }
          : {}),
        ...(text2dComp ? { text2d: text2dAssignPayload(text2dComp,
          text2dComp.classId === "2DRichTextComponent" ? this.richTextDraw(text2dComp) : undefined) } : {}),
        ...(camera ? { camera: this.cameraAssignPayload(camera) } : {}),
        ...(light ? { light: this.lightPayload(light) } : {}),
        ...(overlayPanel ? { overlayPanel } : {}),
        ...(parts ? { parts } : {}),
      });
      this.state.meshSlots.add(slotId);
      this.emitMaterialAssignments(renderables, slotId, Boolean(parts));
      return;
    }
    const capture = captureComponent(actor);
    if (capture) {
      this.host.emit({ type: "assignMesh", slotId, actorGuid: actor.guid, meshAssetGuid: null, meshKind: "renderTargetCapture", parts: [playMeshPartOf(capture)] });
      this.state.meshSlots.add(slotId);
      return;
    }
    const audio = actor.components.find(
      (component) =>
        component.classId === "AudioComponent" && !component.destroyed,
    );
    if (audio) {
      this.host.emit({
        type: "assignMesh",
        slotId,
        meshAssetGuid: null,
        meshKind: "audio",
        parts: [playMeshPartOf(audio)],
      });
      this.state.meshSlots.add(slotId);
      return;
    }
    const particle = actor.components.find(
      (component) =>
        component.classId === "ParticleComponent" && !component.destroyed,
    );
    if (particle) {
      this.host.emit({
        type: "assignMesh",
        slotId,
        meshAssetGuid: null,
        meshKind: "particle",
        parts: [playMeshPartOf(particle)],
      });
      this.state.meshSlots.add(slotId);
      return;
    }
    const rigid = actor.components.find(
      (component) =>
        component.classId === "RigidBodyComponent" && !component.destroyed,
    );
    if (rigid) {
      this.host.emit({
        type: "assignMesh",
        slotId,
        meshAssetGuid: null,
        meshKind: "rigidbody",
        parts: [playMeshPartOf(rigid)],
      });
      this.state.meshSlots.add(slotId);
    } else if (this.state.fogVolumeSlots.has(slotId) || this.state.reflectionProbeSlots.has(slotId)) {
      this.host.emit({ type: "assignMesh", slotId, meshAssetGuid: null, meshKind: null });
      this.state.meshSlots.delete(slotId);
    } else if (this.state.meshSlots.delete(slotId)) {
      // The last visual stopped rendering (Render in Game off, Editor Only on): send the empty one.
      this.host.emit({ type: "assignMesh", slotId, actorGuid: actor.guid, meshAssetGuid: null, meshKind: null,
        ...(actor.sceneLayerId ? { sceneLayerId: actor.sceneLayerId } : {}) });
    }
  }

  emitMaterialAssignments(
    renderables: readonly ActorComponent[],
    slotId: number,
    multipart: boolean,
  ): void {
    for (const component of renderables) {
      if (component.classId === "2DTextComponent" || component.classId === "2DRichTextComponent") continue;
      // Its Material is a pass the Scene Layer compositor runs (`sceneLayerPostProcessPanels`), never a surface.
      if (component.classId === POST_PROCESSING_PANEL_CLASS_ID) continue;
      const material = component.getVariable("materialObject");
      // The renderer may have rebuilt the slot and lost earlier writes, so the next write of each parameter is sent.
      if (material instanceof MaterialObject) this.host.materialParameters().resend(material);
      const value = componentMaterialGuid(component);
      const guid = typeof value === "string" && value.trim() ? value : null;
      if (guid) this.componentsWithMaterialAssignment.add(component);
      else if (
        !this.componentsWithMaterialAssignment.delete(component) &&
        component.getVariable("materialSource") !== "override"
      ) {
        // Untouched model components retain their authored material slots.
        continue;
      }
      this.host.emit({
        type: "assignMaterial",
        slotId,
        materialAssetGuid: guid,
        ...(multipart || component.classId === "MeshComponent"
          ? { componentId: component.guid }
          : {}),
      });
      if (component.materialInstance?.materialGuid === guid && material instanceof MaterialObject) {
        for (const [parameterName, parameter] of Object.entries(this.host.materialParameters().captureOverrides(material) ?? {})) {
          this.host.emit({ type: "setMaterialParameter", slotId, componentId: component.guid,
            materialAssetGuid: material.materialAssetGuid, parameterName, parameter });
        }
      }
    }
  }
}

/** What a live actor's 2D Buttons are (`overlayButtons`); undefined without any. */
export function actorOverlayButtons(actor: Actor, world: World): OverlayButtons | undefined {
  if (!hasLiveComponent(actor, "2DButtonComponent")) return undefined;
  // Read only for an actor that draws nothing of its own.
  return overlayButtons(overlaySlotActor(actor), {
    get parent() { const parentId = actorParentGuid(actor), parent = parentId ? world.findActor(parentId) : undefined; return parent && overlaySlotActor(parent); },
    get holdsActors() { return overlayButtonChildren(world, actor).some((child) => !child.destroyed && isOverlayElementActor(child)); },
  });
}

/** The Material a component draws: its Material, or for a 2D Button the one of its current state. */
function componentMaterialGuid(component: ActorComponent): unknown {
  if (component.classId !== "2DButtonComponent") return component.getVariable("materialGuid");
  const properties: Record<string, unknown> = Object.fromEntries(component.variables);
  return overlayButtonCurrentMaterial(layerElementTurnedOff(component) ? { ...properties, enabled: false } : properties);
}

/**
 * The asset a component's visual is built from, as its properties name it now. `ActorComponent.assetGuid` keeps the one
 * the component was placed with: it follows a write of `assetGuid`, not of the property another class names its asset in.
 */
function visualAssetGuid(component: ActorComponent): string | null {
  const guid = component.getVariable("assetGuid") || (component.classId === "MeshComponent" ? null
    : component.getVariable("fontAssetGuid") || component.getVariable("textureGuid") || componentMaterialGuid(component));
  return typeof guid === "string" && guid ? guid : null;
}

const hasLiveComponent = (actor: Actor, classId: string): boolean =>
  actor.components.some((component) => !component.destroyed && component.classId === classId);

/** Set Visibility on a light, a decal or anything else that is no mesh part: hidden, it is off. */
const offWhenHidden = (component: ActorComponent): { enabled?: false } => component.getVariable("visible") === false ? { enabled: false } : {};

/** The actor's live components as a core binding builder reads them; only `classId` ones carry properties. */
/** The component classes whose bindings carry their transform chain, so a move of any component in it resends them. */
const POSED_BINDING_CLASSES: ReadonlySet<string> = new Set([
  "RenderTargetCaptureComponent", "FogVolumeComponent", "DecalComponent", "ReflectionProbeComponent", "AreaRectLightComponent", LIGHT_2D_CLASS_ID,
]);

/**
 * The posed binding classes `moved` carries: its own and those of the live components under it. Only these are sent
 * again, as a resent binding costs its renderer work (a Reflection Probe captures again).
 */
function posedBindingClassesUnder(actor: Actor, moved: ActorComponent): Set<string> | undefined {
  let carried: Set<string> | undefined;
  let components: Map<string, ActorComponent> | undefined;
  for (const component of actor.components) {
    if (component.destroyed || !POSED_BINDING_CLASSES.has(component.classId) || carried?.has(component.classId)) continue;
    components ??= new Map(actor.components.map((entry) => [entry.guid, entry]));
    const visited = new Set<string>();
    for (let node: ActorComponent | undefined = component; node && !visited.has(node.guid); node = node.parentId ? components.get(node.parentId) : undefined) {
      if (node === moved) { (carried ??= new Set()).add(component.classId); break; }
      visited.add(node.guid);
    }
  }
  return carried;
}

function liveBindingInputs(actor: Actor, classId: string, properties: (component: ActorComponent) => Record<string, unknown>): SerializedComponent[] {
  return actor.components.filter((component) => !component.destroyed).map((component) => {
    const { position, rotation, scale } = component.transform;
    const own = component.classId === classId;
    return {
      id: component.guid, classId: component.classId, parentId: component.parentId,
      properties: own ? properties(component) : {},
      ...(own && component.materialInstance ? { materialInstance: component.materialInstance } : {}),
      transform: { position: [position.x, position.y, position.z], rotation: [rotation.x, rotation.y, rotation.z, rotation.w], scale: [scale.x, scale.y, scale.z] },
    };
  });
}

function sizeTuple(component: ActorComponent): [number, number, number] | undefined {
  const size = component.getVariable("size");
  return size == null ? undefined : rgbTuple(size);
}

export function liveOverlayButtons(actor: Actor): ActorComponent[] {
  return actor.components.filter(
    (component) =>
      component.classId === "2DButtonComponent" && !component.destroyed,
  );
}

/** `actor`'s live direct children in world order, from the World's parent index rather than a scan of every actor. */
export function overlayButtonChildren(world: World, actor: Actor): Actor[] {
  const children = world.getChildren(actor.guid);
  if (!children || children.size === 0) return [];
  const ordered = [...children];
  // The index holds children in link order; world order is spawn order.
  if (ordered.length > 1) ordered.sort((a, b) => a.spawnOrder - b.spawnOrder);
  return ordered;
}

/**
 * The click areas (`overlayButtons`) of child actors that draw nothing, which make `actor`'s own visual clickable. A
 * child with a visual or a label (a dialog's OK button) takes its clicks there, and a layout box has no visual for a
 * button to make clickable.
 */
export function overlayButtonHelpers(world: World, actor: Actor): ActorComponent[] {
  const children = overlayButtonChildren(world, actor).filter((child) => hasLiveComponent(child, "2DButtonComponent"));
  if (!children.length || !overlayActorDraws(overlaySlotActor(actor))) return [];
  return children.filter((child) => !overlayActorDraws(overlaySlotActor(child))).flatMap((child) => {
    const areas = actorOverlayButtons(child, world)!.areas;
    return liveOverlayButtons(child).filter((button) => areas.includes(button.guid));
  });
}

/** Whether a control or button is off: by its own Enabled, or by that of a 2D Button that holds it. */
const isOff = (component: ActorComponent | undefined): boolean => component?.getVariable("enabled") === false || !!component && layerElementTurnedOff(component);

/** A form control or joystick, which takes its own taps while it is on, whatever holds it. */
const takesOwnTaps = (component: ActorComponent): boolean => component.classId === "2DJoystickComponent" || isInteractiveUIControl2DClass(component.classId);

/** A form control, joystick or 2D Button that is off: inside a button that is on it then leaves the tap to that one. */
export const isLayerControlOff = (component: ActorComponent): boolean => !component.destroyed && isOff(component) &&
  (component.classId === "2DButtonComponent" || takesOwnTaps(component));

/**
 * What the picks of other actors take from `actor`'s own 2D Buttons, to compare two of them: whether each is an element or
 * makes the actor's visual clickable, which keeps a child actor's button from doing so also while it is off, and the Hit
 * Test of one that is on.
 */
export function overlayButtonsGiven(actor: Actor, world: World): string {
  const buttons = actorOverlayButtons(actor, world);
  return liveOverlayButtons(actor).map((button) => `${button.guid}|${buttons?.elements.has(button.guid)}|${isOff(button) ? "off" : parseSceneLayerHitTest(button.getVariable("hitTest"), "block")}`).join();
}

/**
 * The 2D Buttons that are on and a click on what holds child actor `actor` goes to, and the actor that draws it: those of
 * the nearest parent with one, whose root visual is the button or is made clickable by it.
 */
function overlayButtonsHolding(actor: Actor, world: World): { owner: Actor; buttons: ActorComponent[] } | undefined {
  const visited = new Set([actor]);
  for (let parentId = actorParentGuid(actor); parentId;) {
    const owner = world.findActor(parentId);
    if (!owner || owner.destroyed || owner.sceneLayerId !== actor.sceneLayerId || visited.has(owner)) return undefined;
    visited.add(owner);
    const root = overlayActorRootVisual(owner);
    if (root) {
      const clicked = actorOverlayButtons(owner, world)?.clicked({ id: root.guid, classId: root.classId, parentId: root.parentId }).buttons ?? [];
      const own = liveOverlayButtons(owner).filter((button) => clicked.includes(button.guid));
      const buttons = (own.length ? own : overlayButtonHelpers(world, owner)).filter((button) => !isOff(button));
      if (buttons.length) return { owner, buttons };
    }
    parentId = actorParentGuid(owner);
  }
  return undefined;
}

type OverlayPick = NonNullable<NonNullable<Extract<CommandMessage, { type: "assignMesh" }>["parts"]>[number]["pick"]>;

/**
 * What a Scene Layer actor's mesh assignment says of clicks: how its visual takes a hit and which 2D Button it goes to
 * (`actor`), and each part that differs, as an element button and what it holds beside others do (`parts`). `state`
 * compares two of them.
 */
function overlayPicks(actor: Actor, world: World): { buttons: OverlayButtons | undefined; actor: OverlayPick; parts: ReadonlyMap<string, OverlayPick>; state: string } {
  const buttons = actorOverlayButtons(actor, world), own = liveOverlayButtons(actor);
  const takesPointer = layerActorTakesPointer(actor, (guid) => world.findActor(guid));
  // A disabled button and all in it leave the tap to the button that holds it, as Unreal cuts a disabled widget from the path.
  const clicked = (component: ActorComponent) => buttons?.clicked({ id: component.guid, classId: component.classId, parentId: component.parentId },
    (id) => isOff(own.find((button) => button.guid === id)));
  const free = (component: ActorComponent) => !buttons?.elements.has(clicked(component)?.buttons[0] ?? "");
  let childButtons: ActorComponent[] | undefined;
  /** Child actors' buttons, which an actor whose every visual has a button of its own never asks for. */
  const helpers = () => childButtons ??= overlayButtonHelpers(world, actor);
  // With no button to make them clickable, each visual takes a tap by its own setting.
  const unclicked = !own.length && !helpers().length;
  const pickOf = (component: ActorComponent | undefined): OverlayPick => {
    const click = component && clicked(component), ownList = own.filter((button) => click?.buttons.includes(button.guid));
    // What is off and has no button of its own actor that is on goes to the button that holds its actor.
    const off = !!component && isLayerControlOff(component), leaves = !!component && (off || !takesOwnTaps(component)) && (ownList.length ? ownList.every(isOff) : off);
    const holder = leaves ? overlayButtonsHolding(actor, world) : undefined;
    // Own buttons take precedence over child actors'.
    const list = holder?.buttons ?? (ownList.length ? ownList : helpers());
    const takes = takesPointer && (!list[0] || list[0].owner !== actor || layerComponentTakesInput(list[0]));
    // A disabled control in a button is one with it for the pointer.
    const disabledInButton = off && component.classId !== "2DButtonComponent" && (!!holder || !!ownList.length && click?.holds === true);
    // Beside buttons, a visual none makes clickable, or one in front of its button, takes a hit only as its own Hit Test says.
    const visualHitTest = component && click && !disabledInButton && (!list.length || click.behind) ? parseSceneLayerHitTest(component.getVariable("hitTest"), "ignore") : undefined;
    return {
      hitTest: !takes || visualHitTest === "ignore" ? "ignore" : component && unclicked && !list.length ? visualHitTestOf(component) : !list.length && visualHitTest ? visualHitTest : overlayHitTestOf(actor, list[0]),
      hasButton: list.length > 0,
      ...(list.length === 1 ? { buttonComponentId: list[0]!.guid } : {}),
      ...(holder ? { buttonActorGuid: holder.owner.guid } : {}),
      ...(disabledInButton ? { disabledInButton } : {}),
      // A disabled button turns off what it holds: a control shows that it is off, and the view takes nothing for it.
      ...(component && (takesOwnTaps(component) || isUIControl2DClass(component.classId)) && layerElementTurnedOff(component) ? { turnedOff: true as const } : {}),
    };
  };
  const drawn = playRenderablesOf(actor.components, buttons, "2d").filter((component) => !isOverlayLayoutClass(component.classId));
  // Not Hit-Testable (and what such an element holds) takes no pointer input: its picks fall through as Ignore does.
  const passes = (component: ActorComponent) => !takesPointer || !layerComponentTakesInput(component);
  const passed = (pick: OverlayPick): OverlayPick => ({ ...pick, hitTest: "ignore", notHitTestable: true });
  const base = pickOf(drawn.find(free) ?? drawn[0]), whole = !takesPointer || drawn.length > 0 && drawn.every(passes) ? passed(base) : base;
  // Without a button of its own and with every control on, all an actor draws takes a hit alike.
  const alike = !own.length && !drawn.some((component) => layerElementTurnedOff(component) || isLayerControlOff(component));
  const parts = new Map(drawn.map((component) => {
    const pick = alike && !unclicked ? base : pickOf(component);
    return [component.guid, passes(component) ? passed(pick) : pick] as const;
  }).filter(([, pick]) => pick.hitTest !== whole.hitTest || pick.hasButton !== whole.hasButton || pick.buttonComponentId !== whole.buttonComponentId ||
    pick.buttonActorGuid !== whole.buttonActorGuid || pick.notHitTestable !== whole.notHitTestable || pick.disabledInButton !== whole.disabledInButton || pick.turnedOff !== whole.turnedOff));
  return { buttons, actor: whole, parts, state: JSON.stringify([whole, [...parts], [...buttons?.drawn ?? []]]) };
}

function overlayPanelVariables(component: ActorComponent): Record<string, unknown> {
  return {
    source: component.getVariable("source"),
    textureGuid: component.getVariable("textureGuid"),
    materialGuid: component.getVariable("materialGuid"),
    marginLeft: component.getVariable("marginLeft"),
    marginRight: component.getVariable("marginRight"),
    marginTop: component.getVariable("marginTop"),
    marginBottom: component.getVariable("marginBottom"),
    hitTest: component.getVariable("hitTest"),
  };
}

/** Components that contribute visuals, illumination or camera poses to Play. */
function playRenderablesOf(
  components: readonly ActorComponent[],
  buttons: OverlayButtons | undefined,
  physics: PhysicsWorldKind,
): ActorComponent[] {
  return components.filter(component => isPlayRenderable(component, buttons, physics));
}

/** How a visual that no button makes clickable takes a tap: by its Hit Test, and a joystick or control that works always. */
function visualHitTestOf(component: ActorComponent): "ignore" | "block" | "passThrough" {
  if (component.classId === "2DJoystickComponent" || isInteractiveUIControl2DClass(component.classId)) return component.getVariable("enabled") === false ? "ignore" : "block";
  return parseSceneLayerHitTest(component.getVariable("hitTest"), "ignore");
}

function overlayHitTestOf(
  actor: Actor,
  button: ActorComponent | undefined,
): "ignore" | "block" | "passThrough" {
  if (button) {
    return parseSceneLayerHitTest(button.getVariable("hitTest"), "block");
  }
  if (actor.components.some(component => component.classId === "2DJoystickComponent" && !component.destroyed && component.getVariable("enabled") !== false)) return "block";
  if (actor.components.some(component => isInteractiveUIControl2DClass(component.classId) && !component.destroyed && component.getVariable("enabled") !== false)) return "block";
  const visual = actor.components.find(
    (component) =>
      (component.classId === "2DTextureComponent" ||
        component.classId === "2DMaterialComponent" ||
        component.classId === "2DPanelComponent" ||
        component.classId === BACKGROUND_BLUR_CLASS_ID ||
        component.classId === "2DPainterComponent" ||
        component.classId === "2DTextComponent" ||
        component.classId === "2DRichTextComponent") &&
      !component.destroyed,
  );
  if (visual) {
    return parseSceneLayerHitTest(visual.getVariable("hitTest"), "ignore");
  }
  return "ignore";
}

function playSortingOf(component: ActorComponent): {
  sortingLayer: string;
  orderInLayer: number;
} {
  const layer = component.getVariable("sortingLayer");
  const order = component.getVariable("orderInLayer");
  return {
    sortingLayer:
      typeof layer === "string" && layer.trim() !== "" ? layer : "Default",
    orderInLayer:
      typeof order === "number" && Number.isFinite(order) ? Math.round(order) : 0,
  };
}

/** A sprite or tilemap's Shading Mode when it is not the default 2D; a Scene Layer draws unlit, so its actors send none. */
function playShadingOf(component: ActorComponent): { shadingMode?: "3d" | "unlit" } {
  if (component.owner?.sceneLayerId) return {};
  const mode = parseSurfaceShadingMode(component.getVariable("shadingMode"));
  return mode === "2d" ? {} : { shadingMode: mode };
}

/** A Sprite's Tint and flips when they are not white and unflipped (`setSpriteLook` sends later changes). */
function playSpriteLookOf(component: ActorComponent): { spriteLook?: SpriteLook } {
  if (component.classId !== "SpriteComponent") return {};
  const look = spriteLookOfComponent(component);
  return isDefaultSpriteLook(look) ? {} : { spriteLook: look };
}

/** A Sprite component's Tint, Flip X and Flip Y as it holds them now. */
export function spriteLookOfComponent(component: ActorComponent): SpriteLook {
  return parseSpriteLook({ tint: component.getVariable("tint"), flipX: component.getVariable("flipX"), flipY: component.getVariable("flipY") });
}

function isIdentityTransform({ position, rotation, scale }: Transform): boolean {
  return (
    position.x === 0 &&
    position.y === 0 &&
    position.z === 0 &&
    rotation.x === 0 &&
    rotation.y === 0 &&
    rotation.z === 0 &&
    rotation.w === 1 &&
    scale.x === 1 &&
    scale.y === 1 &&
    scale.z === 1
  );
}

/**
 * Whether what holds an actor's only visual places it apart from the actor: an undrawn component with a transform of its
 * own, or on a Scene Layer any component, as the layout places what one holds after the visual is first sent.
 */
function heldApart(component: ActorComponent): boolean {
  const owner = component.owner;
  if (!owner || !component.parentId) return false;
  if (owner.sceneLayerId) return true;
  return nonVisualParents(component, new Map(owner.components.map((entry) => [entry.guid, entry])), new Set())
    .parentTransforms.some((transform) => !isIdentityTransform(transform));
}

function playPartsNeeded(components: readonly ActorComponent[]): boolean {
  return (
    components.some((component) => isUIControl2DClass(component.classId)) ||
    components.some((component) => isOverlayLayoutClass(component.classId) || component.classId === "LightComponent" || component.classId === "HemisphericFillLightComponent" || component.classId === "CameraComponent") ||
    components.some((component) => component.classId === "2DJoystickComponent") ||
    components.some((component) => component.classId === "2DPainterComponent" || component.classId === BACKGROUND_BLUR_CLASS_ID) ||
    components.some((component) => component.classId === "CableComponent" || component.classId === "MirrorComponent" || component.classId === PORTAL_CLASS_ID) ||
    components.some((component) => component.classId === "DynamicRuntimeMeshComponent") ||
    components.some((component) => waterKindForClass(component.classId) !== null || component.classId === "WaterRemovalVolumeComponent") ||
    components.length > 1 ||
    components.some((component) => component.classId === "LandscapeComponent" || component.classId === "FoliageComponent") ||
    components.some((component) => !isIdentityTransform(component.transform) || heldApart(component))
  );
}

function text3dAssignPayload(
  component: ActorComponent,
): NonNullable<Extract<CommandMessage, { type: "assignMesh" }>["text3d"]> {
  return parseText3DProperties({
    text: component.getVariable("text"),
    size: component.getVariable("size"),
    color: component.getVariable("color"),
    fontAssetGuid: component.getVariable("fontAssetGuid"),
    alignment: component.getVariable("alignment"),
  });
}

/** A 2D Rich Text's reveal position, letter poses and the text it draws (`Text2DAppearRuntime.displayText`). */
type RichTextDraw = { progress: number; poses: Float32Array | number[] | undefined; text: unknown };

/** A 2D Text's or 2D Rich Text's assignment; a 2D Text, without `richText`, draws its text fully revealed. */
function text2dAssignPayload(
  component: ActorComponent,
  richText?: RichTextDraw,
): NonNullable<Extract<CommandMessage, { type: "assignMesh" }>["text2d"]> {
  const letterPoses = richText?.poses;
  const parsed = parseText2DProperties(
    {
      text: richText ? richText.text : component.getVariable("text"),
      materialGuid: component.getVariable("materialGuid"),
      materialUv: component.getVariable("materialUv"),
      fontAssetGuid: component.getVariable("fontAssetGuid"),
      size: component.getVariable("size"),
      pixelScale: component.getVariable("pixelScale"),
      color: component.getVariable("color"),
      renderer: component.getVariable("renderer"),
      outline: component.getVariable("outline"),
      outlineColor: component.getVariable("outlineColor"),
      alignment: component.getVariable("alignment"),
      verticalAlignment: component.getVariable("verticalAlignment"),
      bold: component.getVariable("bold"),
      italic: component.getVariable("italic"),
      underline: component.getVariable("underline"),
      wrapWidth: component.getVariable("wrapWidth"),
      wrapHeight: component.getVariable("wrapHeight"),
      overflowPolicy: component.getVariable("overflowPolicy"),
      [TEXT2D_LINE_WRAP_KEY]: component.getVariable(TEXT2D_LINE_WRAP_KEY),
      appearModes: component.getVariable("appearModes"),
      appearTransition: component.getVariable("appearTransition"),
      appearInterval: component.getVariable("appearInterval"),
      appearDuration: component.getVariable("appearDuration"),
      appearStart: component.getVariable("appearStart"),
      appearSizeToRevealed: component.getVariable("appearSizeToRevealed"),
    },
    { rich: component.classId === "2DRichTextComponent" },
  );
  return {
    text: parsed.text,
    materialGuid: parsed.materialGuid,
    materialUv: parsed.materialUv,
    fontAssetGuid: parsed.fontAssetGuid,
    size: parsed.size,
    pixelScale: parsed.pixelScale,
    color: parsed.color,
    renderer: parsed.renderer,
    outline: parsed.outline,
    outlineColor: parsed.outlineColor,
    alignment: parsed.alignment,
    verticalAlignment: parsed.verticalAlignment,
    bold: parsed.bold,
    italic: parsed.italic,
    underline: parsed.underline,
    wrapWidth: parsed.wrapWidth,
    wrapHeight: parsed.wrapHeight,
    ...(parsed.overflowPolicy !== "overflow" ? { overflowPolicy: parsed.overflowPolicy } : {}),
    ...(parsed.layoutLineWrap !== null ? { layoutLineWrap: parsed.layoutLineWrap } : {}),
    appearModes: parsed.appearModes,
    appearTransition: parsed.appearTransition,
    appearInterval: parsed.appearInterval,
    appearDuration: parsed.appearDuration,
    appearStart: parsed.appearStart,
    appearSizeToRevealed: parsed.appearSizeToRevealed,
    appearProgress: richText?.progress ?? 1,
    ...(letterPoses?.length ? { letterPoses } : {}),
  };
}

function lightAssignPayload(component: ActorComponent): PlayLightProperties {
  const fill = component.classId === "HemisphericFillLightComponent";
  const ground = component.getVariable("groundColor");
  return {
    color: rgbTuple(component.getVariable("color")),
    intensity: Number(component.getVariable("intensity") ?? (fill ? 0.9 : 1)),
    // Set Visibility off turns the light off too, like Set Light Enabled.
    enabled: component.getVariable("enabled") !== false && component.getVariable("visible") !== false,
    ...(fill ? { groundColor: ground == null ? [0, 0, 0] as [number, number, number] : rgbTuple(ground) } : {
      range: Number(component.getVariable("range") ?? DEFAULT_LIGHT_RANGE),
      innerAngle: Number(component.getVariable("innerAngle") ?? 30),
      outerAngle: Number(component.getVariable("outerAngle") ?? 45),
      castShadows: component.getVariable("castShadows") === true,
      shadowPriority: Number(component.getVariable("shadowPriority") ?? 0),
    }),
  };
}

/** A Mesh component's Occluder, sent only when it is not Auto. */
function playOccluderOf(component: ActorComponent): { occluder?: "always" | "never" } {
  const occluder = component.classId === "MeshComponent" ? component.getVariable("occluder") : undefined;
  return occluder === "always" || occluder === "never" ? { occluder } : {};
}

function playMeshPartOf(
  component: ActorComponent,
  parentId = component.parentId,
  richText?: RichTextDraw,
): NonNullable<Extract<CommandMessage, { type: "assignMesh" }>["parts"]>[number] {
  const { position, rotation, scale } = component.transform;
  return {
    componentId: component.guid,
    ...(component.getVariable("visible") === false ? { hidden: true } : {}),
    ...(component.classId === "LandscapeComponent" ? { landscape: parseLandscapeProperties(Object.fromEntries(
      ["width", "depth", "subdivisions", "heights", "weights", "data", "materialGuid", "collisionsEnabled"].map((key) => [key, component.getVariable(key)]),
    )) } : {}),
    ...(component.classId === "FoliageComponent" ? { foliage: parseFoliageProperties({ groupId: component.getVariable("groupId"), batches: component.getVariable("batches") }) } : {}),
    castShadows: componentCastsShadows(component.classId, component.getVariable("castShadows")),
    receiveShadows: component.getVariable("receiveShadows") !== false,
    ...playOccluderOf(component),
    meshKind: playMeshKindOf(component),
    meshAssetGuid: visualAssetGuid(component),
    parentId,
    position: [position.x, position.y, position.z],
    rotation: [rotation.x, rotation.y, rotation.z, rotation.w],
    scale: [scale.x, scale.y, scale.z],
    ...(waterKindForClass(component.classId) ? { water: normalizeWaterBody(Object.fromEntries(component.variables), waterKindForClass(component.classId)!) } : {}),
    ...(component.classId === "WaterRemovalVolumeComponent" ? { waterRemoval: normalizeWaterRemoval(Object.fromEntries(component.variables)) } : {}),
    // A Mirror surface never casts shadows.
    ...(component.classId === "MirrorComponent" ? { mirror: parseMirrorProperties(Object.fromEntries(component.variables)), castShadows: false } : {}),
    ...(component.classId === PORTAL_CLASS_ID ? { portal: playPortalOf(component), castShadows: false, receiveShadows: false } : {}),
    ...(component.classId === "Text3DComponent"
      ? {
          text3d: text3dAssignPayload(component),
        }
      : {}),
    ...(component.classId === "2DTextComponent" ||
    component.classId === "2DRichTextComponent"
      ? { text2d: text2dAssignPayload(component, richText) }
      : {}),
    ...(component.classId === "SpriteComponent" ||
    component.classId === "TilemapComponent"
      ? { ...playSortingOf(component), ...playShadingOf(component), ...playSpriteLookOf(component) }
      : {}),
    ...(component.classId === SPRING_ARM_COMPONENT_CLASS_ID
      ? { springArm: springArmAssignPayload(component) }
      : {}),
  };
}

function springArmAssignPayload(
  component: ActorComponent,
): ReturnType<typeof parseSpringArmProperties> {
  return parseSpringArmProperties({
    armLength: component.getVariable("armLength"),
    enableLocationLag: component.getVariable("enableLocationLag"),
    locationLagSpeed: component.getVariable("locationLagSpeed"),
    maxLocationLagDistance: component.getVariable("maxLocationLagDistance"),
    enableRotationLag: component.getVariable("enableRotationLag"),
    rotationLagSpeed: component.getVariable("rotationLagSpeed"),
    drawDebugLag: component.getVariable("drawDebugLag"),
  });
}

/**
 * The poses of the nonvisual components between `component` and its nearest visual parent, nearest first, and their
 * ids (sent only when there is one): the renderer gives each its own node, which carries a layout box's render transform.
 */
function nonVisualParents(component: ActorComponent, components: ReadonlyMap<string, ActorComponent>, renderableIds: ReadonlySet<string>): { parentTransforms: Transform[]; parentIds?: string[] } {
  const transforms: Transform[] = [];
  const ids: string[] = [];
  const visited = new Set<string>([component.guid]);
  let parentId = component.parentId;
  while (parentId && !visited.has(parentId) && !renderableIds.has(parentId)) {
    visited.add(parentId);
    const parent = components.get(parentId);
    if (!parent || parent.destroyed) break;
    transforms.push({ position: { ...parent.transform.position }, rotation: { ...parent.transform.rotation }, scale: { ...parent.transform.scale } });
    ids.push(parent.guid);
    parentId = parent.parentId;
  }
  return ids.length ? { parentTransforms: transforms, parentIds: ids } : { parentTransforms: transforms };
}

/**
 * Whether a layout would change how the actor's visuals are drawn and send nothing for it, so that a new layer sends
 * them first and lays out after. A visual under a component that draws nothing (such as an Audio, Particle or Rigid Body
 * one) is drawn from that component's pose, which goes out with the visuals only (`nonVisualParents`); a stored
 * `visible` of false hides a visual until its next send, though the layout writes `visible` anew.
 */
export function drawsAsFirstSent(actor: Actor, world: World): boolean {
  if (actor.components.some((component) => component.getVariable("visible") === false)) return true;
  if (!actor.components.some((component) => component.parentId)) return false;
  const renderables = playRenderablesOf(actor.components, actorOverlayButtons(actor, world), "2d");
  const components = new Map(actor.components.map((component) => [component.guid, component]));
  const ids = new Set(renderables.map((component) => component.guid));
  return renderables.some((component) => nonVisualParents(component, components, ids).parentTransforms.length > 0);
}

function nearestVisualParentId(
  component: ActorComponent,
  componentsByGuid: ReadonlyMap<string, ActorComponent>,
  renderableIds: ReadonlySet<string>,
): string | null {
  const visited = new Set<string>();
  let parentId = component.parentId;
  while (parentId && !visited.has(parentId)) {
    if (renderableIds.has(parentId)) return parentId;
    visited.add(parentId);
    parentId = componentsByGuid.get(parentId)?.parentId ?? null;
  }
  return null;
}

function rgbTuple(value: unknown): [number, number, number] {
  if (Array.isArray(value) && value.length >= 3) {
    return [
      Number(value[0]) || 0,
      Number(value[1]) || 0,
      Number(value[2]) || 0,
    ];
  }
  if (value && typeof value === "object") {
    const row = value as { x?: unknown; y?: unknown; z?: unknown };
    if (typeof row.x === "number") {
      return [
        row.x,
        typeof row.y === "number" ? row.y : 0,
        typeof row.z === "number" ? row.z : 0,
      ];
    }
  }
  return [1, 1, 1];
}
