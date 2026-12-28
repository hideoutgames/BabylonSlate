import {
  AUDIO_COMPONENT_RANGES,
  CODE_ASSET_TYPE,
  CODE_COMPONENT_CODE_PROPERTY,
  ANIMATION_TICK_MODE_LABELS,
  ANIMATION_TICK_MODE_PROPERTY,
  ANIMATION_TICK_MODES,
  PARTICLE_RETRIGGER_LABELS,
  PARTICLE_RETRIGGER_MODES,
  parseAnimationTickMode,
  parseParticleRetrigger,
  parseSpriteLook,
  SPRITE_LOOK_KEYS,
  variableOverrideKey,
  type SerializedComponent,
} from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { normalizeModelPayload } from "@haptic/assets";
import { jsonEqual } from "./component-overrides";
import { variableDefaultPropertyRows } from "./graph-inspector";
import {
  asNumber,
  assetRow,
  componentPropertyGuid,
  genericRows,
  rowId,
  sortingLayerRow,
  shadingModeRow,
  unlitCastShadowsRow,
  type ComponentPropertyContext,
  type ComponentPropertyUpdate,
} from "./component-property-row-helpers";

export function spritePropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  return [
    assetRow(
      actorId,
      component,
      "assetGuid",
      "Asset",
      ["Sprite"],
      update,
      context,
      "Pick Sprite",
    ),
    sortingLayerRow(actorId, component, update, context.sortingLayers),
    shadingModeRow(actorId, component, update),
    unlitCastShadowsRow(actorId, component, update),
    ...spriteLookRows(actorId, component, update),
    ...genericRows(
      actorId,
      component,
      update,
      new Set(["assetGuid", "sortingLayer", "castShadows", "shadingMode", ...SPRITE_LOOK_KEYS]),
    ),
  ];
}

/** A Sprite's Tint, Flip X and Flip Y (`SpriteLook`): how its image draws, not its size or collider. */
function spriteLookRows(actorId: string, component: SerializedComponent, update: ComponentPropertyUpdate): PropertyRow[] {
  const look = parseSpriteLook(component.properties);
  return [
    { kind: "color4", id: rowId(actorId, component.id, "tint"), label: "Tint", value: look.tint, defaultValue: [1, 1, 1, 1],
      onChange: (value) => update("tint", value) },
    { kind: "boolean", id: rowId(actorId, component.id, "flipX"), label: "Flip X", value: look.flipX, defaultValue: false,
      description: "Mirrors the image left to right about its pivot. Its collider is unchanged.",
      onChange: (value) => update("flipX", value) },
    { kind: "boolean", id: rowId(actorId, component.id, "flipY"), label: "Flip Y", value: look.flipY, defaultValue: false,
      description: "Mirrors the image top to bottom about its pivot. Its collider is unchanged.",
      onChange: (value) => update("flipY", value) },
  ];
}

export function tilemapPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  return [
    assetRow(
      actorId,
      component,
      "assetGuid",
      "Asset",
      ["Tilemap"],
      update,
      context,
      "Pick Tilemap",
    ),
    sortingLayerRow(actorId, component, update, context.sortingLayers),
    shadingModeRow(actorId, component, update),
    unlitCastShadowsRow(actorId, component, update),
    ...genericRows(
      actorId,
      component,
      update,
      new Set(["assetGuid", "sortingLayer", "castShadows", "shadingMode"]),
    ),
  ];
}

/** Why a 3D Animation Graph cannot play on the actor: its Skeleton is not the one the actor's Model is on. */
function animationGraphSkeletonStatus(
  actorId: string,
  graphGuid: string | null,
  context: ComponentPropertyContext,
): string | undefined {
  if (!graphGuid || context.assetType?.(graphGuid) !== "AnimationGraph3D") return undefined;
  const graph = context.assetPayload?.(graphGuid);
  if (!graph) return undefined;
  const graphSkeleton = typeof graph.skeletonGuid === "string" && graph.skeletonGuid ? graph.skeletonGuid : null;
  const modelGuid = (context.actorComponents?.(actorId) ?? [])
    .flatMap((entry) => entry.classId === "MeshComponent" ? [componentPropertyGuid(entry, "assetGuid")] : [])
    .find((guid): guid is string => Boolean(guid) && context.assetType?.(guid) === "Model");
  if (!modelGuid) return undefined;
  const modelSkeleton = normalizeModelPayload(context.assetPayload?.(modelGuid) ?? {}).skeletonGuid;
  if (modelSkeleton === graphSkeleton) return undefined;
  return "The graph's Skeleton differs from the actor's Model's, so its Animations will not play.";
}

export function animationGraphPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const graphRow = assetRow(
    actorId,
    component,
    "graphGuid",
    "Animation Graph",
    ["AnimationGraph3D", "AnimationGraph2D"],
    update,
    context,
    "Pick Animation Graph",
  );
  const status = animationGraphSkeletonStatus(actorId, componentPropertyGuid(component, "graphGuid"), context);
  return [
    status ? { ...graphRow, status } : graphRow,
    {
      kind: "enum",
      id: rowId(actorId, component.id, ANIMATION_TICK_MODE_PROPERTY),
      label: "Tick Mode",
      value: parseAnimationTickMode(component.properties[ANIMATION_TICK_MODE_PROPERTY]),
      options: ANIMATION_TICK_MODES.map((mode) => ({ value: mode, label: ANIMATION_TICK_MODE_LABELS[mode] })),
      defaultValue: "always",
      description: "When Visible keeps the graph running but poses the actor only while a camera can see it; Never stops the graph.",
      onChange: (next) => update(ANIMATION_TICK_MODE_PROPERTY, next),
    },
    ...genericRows(actorId, component, update, new Set(["graphGuid", ANIMATION_TICK_MODE_PROPERTY])),
  ];
}

/**
 * A Code Component's Code asset (an Actor Component class) and one row per variable of that class,
 * which sets the component's own value; Reset returns it to the class's value.
 */
export function codeComponentPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  // Only a Code asset whose class is an Actor Component runs on a Code Component.
  const runsOnComponent = (entry: string) => context.classAncestry?.(entry).includes("ActorComponent") ?? true;
  const codeRow = assetRow(actorId, component, CODE_COMPONENT_CODE_PROPERTY, "Code", [CODE_ASSET_TYPE], update, context, "Pick Code",
    undefined, undefined, runsOnComponent);
  const guid = componentPropertyGuid(component, CODE_COMPONENT_CODE_PROPERTY);
  const header = guid ? context.assetPayload?.(guid) : undefined;
  // A binding that stopped being an Actor Component class (its Parent changed) stays, flagged.
  const rows: PropertyRow[] = [
    guid && context.classAncestry && context.classAncestry(guid).length > 0 && !runsOnComponent(guid)
      ? { ...codeRow, error: `${context.assetLabel(guid) ?? "This Code asset"} is not an Actor Component class, so it does not run on a Code Component.` }
      : codeRow,
  ];
  const variables = Array.isArray(header?.variables)
    ? header.variables as Array<{ id?: unknown; name?: unknown; typeId?: unknown; typeClassId?: unknown; container?: unknown }>
    : [];
  const defaults = header?.variableDefaults && typeof header.variableDefaults === "object" ? header.variableDefaults as Record<string, unknown> : {};
  for (const variable of variables) {
    if (typeof variable.name !== "string" || typeof variable.typeId !== "string") continue;
    const name = variable.name;
    // The component keeps its own value by the variable's member id (`code:<field>`), as for a graph Class's.
    const field = variableOverrideKey(typeof variable.id === "string" ? variable.id : `code:${name}`);
    const memberId = field.slice(4);
    const initial = defaults[name];
    const own = component.variables !== undefined && Object.hasOwn(component.variables, memberId);
    const current = own ? component.variables![memberId] : initial;
    // Its value, once stored, is the component's own even when it is the code's: Reset removes it.
    const pinned: { overridden?: true } = own && jsonEqual(current, initial) ? { overridden: true } : {};
    // Typed as the class header lists it, as a graph variable of the same type: an Array or Map has no row here.
    const options = {
      label: name, pinId: name,
      ...(typeof variable.typeClassId === "string" ? { typeClassId: variable.typeClassId } : {}),
      ...(variable.container === "array" || variable.container === "map" ? { container: variable.container as "array" | "map" } : {}),
    };
    const built = variableDefaultPropertyRows(variable.typeId, current, (next) => update(field, next), options);
    const resets = variableDefaultPropertyRows(variable.typeId, initial, () => undefined, options);
    built.forEach((row, index) => rows.push({
      ...row,
      id: rowId(actorId, component.id, `${name}${index ? `-${index}` : ""}`),
      ...(resets[index] && "value" in resets[index]! ? { defaultValue: resets[index]!.value, inherits: true, ...pinned } : {}),
      // One field of a Structure goes back alone, by its value.
      ...(built.length === 1 || pinned.overridden ? { onReset: () => update(field, undefined) } : {}),
    } as PropertyRow));
  }
  return rows;
}

export function behaviourTreePropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  return [
    assetRow(
      actorId,
      component,
      "treeGuid",
      "Behaviour Tree",
      ["BehaviourTree"],
      update,
      context,
      "Pick Behaviour Tree",
    ),
    assetRow(
      actorId,
      component,
      "blackboardGuid",
      "Blackboard",
      ["Blackboard"],
      update,
      context,
      "Pick Blackboard",
    ),
    ...genericRows(
      actorId,
      component,
      update,
      new Set(["treeGuid", "blackboardGuid"]),
    ),
  ];
}

export function audioPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  return [
    assetRow(
      actorId,
      component,
      "audioAssetGuid",
      "Audio",
      ["Audio"],
      update,
      context,
      "Pick Audio",
      "Pick Audio — Play on Start needs an asset",
    ),
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "playOnStart"),
      label: "Play on Start",
      value: component.properties.playOnStart !== false,
      onChange: (next) => update("playOnStart", next),
    },
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "loop"),
      label: "Loop",
      value: component.properties.loop === true,
      onChange: (next) => update("loop", next),
    },
    {
      kind: "number",
      id: rowId(actorId, component.id, "volume"),
      label: "Volume",
      value: asNumber(component.properties.volume, 1),
      ...AUDIO_COMPONENT_RANGES.volume,
      onChange: (next) => update("volume", next),
    },
    ...genericRows(
      actorId,
      component,
      update,
      new Set(["audioAssetGuid", "playOnStart", "loop", "volume"]),
    ),
  ];
}

export function particlePropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  return [
    assetRow(
      actorId,
      component,
      "particleSystemGuid",
      "Particle System",
      ["ParticleSystem"],
      update,
      context,
      "Pick Particle System",
    ),
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "playOnStart"),
      label: "Play on Start",
      value: component.properties.playOnStart !== false,
      onChange: (next) => update("playOnStart", next),
    },
    {
      kind: "enum",
      id: rowId(actorId, component.id, "retrigger"),
      label: "Retrigger",
      description: "What Play does while the effect is still on screen. Overlap lets it finish while a new run starts; Restart cuts it.",
      value: parseParticleRetrigger(component.properties.retrigger),
      options: PARTICLE_RETRIGGER_MODES.map((mode) => ({ value: mode, label: PARTICLE_RETRIGGER_LABELS[mode] })),
      onChange: (next) => update("retrigger", next),
    },
    sortingLayerRow(actorId, component, update, context.sortingLayers),
    ...genericRows(
      actorId,
      component,
      update,
      // Parameter Overrides has its own Parameters grid.
      new Set(["particleSystemGuid", "playOnStart", "retrigger", "sortingLayer", "parameterOverrides"]),
    ),
  ];
}

export function sceneStreamingPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  return [assetRow(actorId, component, "sceneGuid", "Target Scene", ["Scene"], update, context, "Pick Target Scene")];
}
