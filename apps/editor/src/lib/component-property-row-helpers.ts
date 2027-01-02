import { componentCastsShadows, componentValueOptions, componentValueRange, defaultCastShadows, isOverlayVisibilityComponentClass, OVERLAY_LAYOUT_BLOCK_KEYS, parseSkyboxFaces, parseSurfaceShadingMode, type CollisionPreset, type CustomEasingCurveRef, type SerializedComponent, type SkyboxFaceKey } from "@haptic/core";
import type { ModelMaterialSlot } from "@haptic/assets";
import { assetRowIdentity, humanizePropertyLabel, type ClassPickerEntry, type MarginValue, type PropertyRow } from "@haptic/editor-kit";
import type { MaterialDomain } from "@haptic/shader-graph";
import { materialSlotRowState, type MaterialDomainLookup } from "./material-asset-filters";
import type { ComponentLayoutAxes, ElementSizeToContent } from "./overlay-slot-property-rows";
import type { SaveGameVariables } from "./save-game-property-rows";

// Shared rows for the per-family Details builders (*-property-rows.ts) that
// componentPropertyRows dispatches to by class id. Builders are function
// declarations, and no builder module value-imports ./component-property-rows:
// it builds its dispatch table at load, so it must evaluate last.

export type AssetPickRequest = {
  componentId: string;
  property: string;
  allowedTypes: string[];
  title?: string;
  /** The Material domain the slot draws: offer only Materials of it, create new ones in it, refuse any other. */
  materialDomain?: MaterialDomain;
  /** Offer only the assets this accepts (a Code Component's Actor Component classes); a pick it refuses is ignored. */
  accepts?: (guid: string) => boolean;
};

/** The assets a picker for `request` offers: those its `accepts` takes, every one without it. */
export function pickRequestAssets<T extends { guid: string }>(request: AssetPickRequest | null | undefined, assets: readonly T[]): T[] {
  const accepts = request?.accepts;
  return accepts ? assets.filter((asset) => accepts(asset.guid)) : [...assets];
}

/** Whether a pick for `request` may be applied: None, or an asset its `accepts` takes. */
export function pickRequestTakes(request: AssetPickRequest | null | undefined, guid: string | null): boolean {
  return !guid || !request?.accepts || request.accepts(guid);
}


export type ComponentPropertyContext = {
  sortingLayers: readonly string[];
  collisionLayers: readonly string[];
  /** Project Collision Presets; the Collision Preset row lists them. Omitted: the default preset only. */
  collisionPresets?: readonly CollisionPreset[];
  assetLabel: (guid: string | null | undefined) => string | undefined;
  assetType?: (guid: string | null | undefined) => string | undefined;
  /** A Material's or Material Instance's domain (an Instance's root's); Material rows refuse and flag other domains. */
  materialDomain?: MaterialDomainLookup;
  /** An asset's header payload, for rows that compare assets (a 3D Animation Graph's Skeleton with the Model's). */
  assetPayload?: (guid: string) => Record<string, unknown> | undefined;
  /** A Class or Code asset's class ancestry (its class id first, its engine base last); empty for other assets. */
  classAncestry?: (guid: string) => readonly string[];
  modelMaterialSlots?: (guid: string) => readonly ModelMaterialSlot[];
  fontHasFacetype?: (guid: string | null | undefined) => boolean;
  fontHasMsdfJson?: (guid: string | null | undefined) => boolean;
  fontHasMsdfPng?: (guid: string | null | undefined) => boolean;
  /** The project's Default Font, which 2D Text without a Font draws with (`text2DEffectiveFontGuid`). */
  defaultFontGuid?: string | null;
  /** The Pixel Size 2D Text draws a Font with (the project default Font's for an empty guid); 0 for an ordinary font. */
  fontPixelSize?: (guid: string | null | undefined) => number;
  physicsWorld: "3d" | "2d";
  /** Whether an actor of the open 3D Scene has a Camera component; undefined where that says nothing (a 2D Scene, a Class). */
  sceneHasCamera?: boolean;
  /** Whether the open Scene has Scene Streaming actors, asked while a NavMesh is selected. */
  sceneStreams?: boolean;
  onPickAsset: (request: AssetPickRequest) => void;
  actorLabel?: (actorId: string) => string | undefined;
  actorComponents?: (actorId: string) => readonly SerializedComponent[];
  /** The Scenes that the open Scene's Scene Streaming actors stream, for a Portal linked into one. */
  streamedPortals?: import("./portal-links").StreamedPortalLookup;
  /**
   * The axes a Scene Layer slot sizes a component through its own properties, with its laid-out size
   * (`componentLayoutAxes`): those rows show the laid-out size, disabled. Omitted outside Scene Layer layout.
   */
  componentLayoutAxes?: (actorId: string, component: SerializedComponent) => ComponentLayoutAxes | null;
  /**
   * An actor's root visual's Size to Content as one element with the actor (`overlayElementSizeToContent`): its card row
   * shows and writes what the actor's Layout row does. Omitted where the component has no actor (a Prefab's stand-ins).
   */
  elementSizeToContent?: (actorId: string, component: SerializedComponent) => ElementSizeToContent | undefined;
  /** What a slot-container component's Clipping resolves to in the layout, shown for Inherit. Omitted outside Scene Layer layout. */
  componentClipping?: (actorId: string, component: SerializedComponent) => import("@haptic/core").OverlayEffectiveClipping | undefined;
  /** The variables a Save Game Component can select on the actor's Class (`saveGameVariables`), by member id. */
  actorSaveVariables?: (actorId: string) => SaveGameVariables;
  /** The variables a Save Game Component can select on a component of `classId` (`saveGameVariables`), by member id. */
  componentSaveVariables?: (classId: string) => SaveGameVariables;
  /** Opens the picker of a component's row that names another actor, or for a Portal another Portal. */
  onPickActor?: (componentId: string) => void;
  sceneLayerClasses?: readonly ClassPickerEntry[];
  /** The project's Scene Layer assets, which a Layer Component's Source lists beside its Scene Layer Actor Classes. */
  sceneLayerAssets?: readonly { guid: string; name: string }[];
  /** A Layer Component source's Custom frame or canvas size in pixels, which picking it copies to Draw Size; null when unknown. */
  layerSourceDrawSize?: (source: import("@haptic/core").LayerComponentSource) => readonly [number, number] | null;
  /** A Class's asset guid by its class id, for the Open Asset control of rows that pick a Class. */
  classAssetGuid?: (classId: string) => string | undefined;
  focusTargets?: readonly { value: string; label: string }[];
  /** Why an assigned emission Texture cannot light its emitter yet. */
  areaEmissionStatus?: (guid: string) => string | undefined;
  /** The project's custom easing curves (`class:<ClassId>`), which curve rows list after the built-in curves. */
  customEasingCurves?: readonly CustomEasingCurveRef[];
  /** The Scene's viewport mode: an orthographic Camera in a 2D Scene fits its planes to the content (`cameraFitsTwoDDepth`). */
  viewportMode?: import("@haptic/core").ViewportMode;
  /** The project's pixel-matched camera framing (`projectPixelMatchedLens`): Orthographic Size says what it resolves to. */
  pixelMatchedCamera?: import("./pixel-matched-camera-status").PixelMatchedCameraLens | null;
  /** Several components edited together: the selection a rotation row edits and this one of it (`rotationField`). Null for rows only read (`READ_ROTATION`). */
  rotation?: { field: string; item: string } | null;
};

export function rowId(actorId: string, componentId: string, key: string): string {
  return `${actorId}-${componentId}-${key}`;
}

export function guidValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

export function componentPropertyGuid(
  component: SerializedComponent,
  property: string,
): string | null {
  if (property.startsWith("faces.")) {
    const faces = parseSkyboxFaces(component.properties.faces);
    const key = property.slice("faces.".length) as SkyboxFaceKey;
    return guidValue(faces[key]);
  }
  return guidValue(component.properties[property]);
}

export function assetRow(
  actorId: string,
  component: SerializedComponent,
  property: string,
  label: string,
  allowedTypes: string[],
  update: (property: string, value: unknown) => void,
  context: ComponentPropertyContext,
  title?: string,
  placeholder = "None",
  materialDomain?: AssetPickRequest["materialDomain"],
  accepts?: AssetPickRequest["accepts"],
): PropertyRow {
  const value = componentPropertyGuid(component, property);
  const name = value ? context.assetLabel(value) : undefined;
  const type = value
    ? (context.assetType?.(value) ?? allowedTypes[0])
    : undefined;
  const identity =
    name && type ? assetRowIdentity({ name, type }) : {};
  return {
    kind: "asset",
    id: rowId(actorId, component.id, property),
    label,
    value,
    displayLabel: identity.displayLabel ?? name,
    displayType: identity.displayType,
    visual: identity.visual,
    placeholder,
    assetTypes: allowedTypes,
    ...materialSlotRowState(materialDomain, value, context.materialDomain),
    onPick: () =>
      context.onPickAsset({
        componentId: component.id,
        property,
        allowedTypes,
        title,
        ...(materialDomain ? { materialDomain } : {}),
        ...(accepts ? { accepts } : {}),
      }),
    onChange: (next) => update(property, next),
  };
}

/**
 * The Cast Shadows row of a visual whose class casts none by default (unlit sprites, tilemaps and 3D text): it shows
 * the class default until set.
 */
export function unlitCastShadowsRow(actorId: string, component: SerializedComponent, update: ComponentPropertyUpdate): PropertyRow {
  return {
    kind: "boolean",
    id: rowId(actorId, component.id, "castShadows"),
    label: "Cast Shadows",
    value: componentCastsShadows(component.classId, component.properties.castShadows),
    defaultValue: defaultCastShadows(component.classId),
    description: "Unlit, so it casts no shadow unless turned on.",
    onChange: (value) => update("castShadows", value),
  };
}

/** A Sprite or Tilemap's Shading Mode: lit by 2D Lights, lit by 3D lights, or always unlit. */
export function shadingModeRow(actorId: string, component: SerializedComponent, update: ComponentPropertyUpdate): PropertyRow {
  return {
    kind: "enum",
    id: rowId(actorId, component.id, "shadingMode"),
    label: "Shading Mode",
    value: parseSurfaceShadingMode(component.properties.shadingMode),
    defaultValue: "2d",
    description: "2D is lit by 2D Lights and unlit while the Scene has none; 3D is lit by 3D lights.",
    options: rowOptions(component.classId, "shadingMode", { "2d": "2D", "3d": "3D" }),
    onChange: (next) => update("shadingMode", next),
  };
}

export function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** A list row's options, from the values the component takes (`componentValueOptions`); `labels` where the value does not read as its label. */
export function rowOptions(classId: string, key: string, labels: Readonly<Record<string, string>> = {}): { value: string; label: string }[] {
  return (componentValueOptions(classId, key) ?? []).map((value) => ({ value, label: labels[value] ?? humanizePropertyLabel(value) }));
}

/** A number row's limits: the range a write while the game runs is held to as well. */
export function rangeLimits(classId: string, key: string): { min?: number; max?: number } {
  const { min, max } = componentValueRange(classId, key) ?? {};
  return { min, max };
}

export function sliderRow(
  actorId: string,
  componentId: string,
  key: string,
  label: string,
  value: number,
  min: number,
  max: number,
  update: (property: string, value: unknown) => void,
  step?: number,
  defaultValue?: number,
): PropertyRow {
  return {
    kind: "slider",
    id: rowId(actorId, componentId, key),
    label,
    value,
    min,
    max,
    step,
    defaultValue,
    onChange: (next) => update(key, next),
  };
}

/**
 * One Margin row over four numeric properties, keyed Left, Top, Right, Bottom. An edit writes only the sides it
 * changed, in one update, so a prefab instance overrides just those sides.
 */
/**
 * What a Scene Layer layout length row (stored in pixels: padding, box sizes and gaps, control sizes) adds to a number
 * or Padding row: the `px` unit and a drag of one pixel per pointer pixel.
 */
export const LAYOUT_PIXEL_ROW = { unit: "px", sensitivity: 1 } as const;

/**
 * What a world length, speed or acceleration row (stored in centimetres) adds to a number, vector or range row: a drag of
 * one centimetre per pointer pixel. It shows no unit.
 */
export const WORLD_LENGTH_ROW = { sensitivity: 1 } as const;

/** `WORLD_LENGTH_ROW` for a length of a few centimetres (a cable's width, a bone's radius): one millimetre per pixel. */
export const FINE_LENGTH_ROW = { sensitivity: 0.1 } as const;

export function marginRow(
  actorId: string,
  componentId: string,
  key: string,
  label: string,
  keys: readonly [left: string, top: string, right: string, bottom: string],
  value: MarginValue,
  update: ComponentPropertyUpdate,
  limits: { min?: number; max?: number; defaultValue?: MarginValue; unit?: string; sensitivity?: number; description?: string } = {},
): PropertyRow {
  return {
    kind: "margin",
    id: rowId(actorId, componentId, key),
    label,
    value,
    ...limits,
    onChange: (next) => {
      updateProperties(update, keys.flatMap((property, side) => (next[side] !== value[side] ? [[property, next[side]] as const] : [])));
    },
  };
}

/** Names of generic rows whose key alone cannot say which words are prepositions (`in` is also a state, as in Fade In). */
const GENERIC_ROW_LABELS: Readonly<Record<string, string>> = { orderInLayer: "Order in Layer" };

export function genericRows(
  actorId: string,
  component: SerializedComponent,
  update: (property: string, value: unknown) => void,
  skip: ReadonlySet<string>,
): PropertyRow[] {
  const rows: PropertyRow[] = [];
  const overlayVisibility = isOverlayVisibilityComponentClass(component.classId);
  for (const [key, value] of Object.entries(component.properties)) {
    // Layout blocks, the render transform and a 2D component's Visibility have their own rows (`componentSlotPropertyRows`,
    // `componentRenderTransformPropertyRows`, `overlayVisibilityRow`).
    if (skip.has(key) || (OVERLAY_LAYOUT_BLOCK_KEYS as readonly string[]).includes(key) || key === "renderTransform" ||
      (key === "visibility" && overlayVisibility)) continue;
    const id = rowId(actorId, component.id, key);
    if (typeof value === "number") {
      rows.push({
        kind: "number",
        id,
        label: GENERIC_ROW_LABELS[key] ?? key,
        value,
        onChange: (next) => update(key, next),
      });
      continue;
    }
    if (typeof value === "boolean") {
      rows.push({
        kind: "boolean",
        id,
        label: GENERIC_ROW_LABELS[key] ?? key,
        value,
        onChange: (next) => update(key, next),
      });
      continue;
    }
    if (Array.isArray(value) && value.length === 3) {
      rows.push({
        kind: "vector3",
        id,
        label: GENERIC_ROW_LABELS[key] ?? key,
        value: value as [number, number, number],
        onChange: (next) => update(key, next),
      });
      continue;
    }
    rows.push({
      kind: "text",
      id,
      label: GENERIC_ROW_LABELS[key] ?? key,
      value: value === null || value === undefined ? "" : String(value),
      onChange: (next) => update(key, next === "" ? null : next),
    });
  }
  return rows;
}

export function sortingLayerRow(
  actorId: string,
  component: SerializedComponent,
  update: (property: string, value: unknown) => void,
  sortingLayers: readonly string[],
): PropertyRow {
  const value =
    typeof component.properties.sortingLayer === "string"
      ? component.properties.sortingLayer
      : "Default";
  const options = sortingLayers.includes(value)
    ? sortingLayers
    : [...sortingLayers, value];
  return {
    kind: "enum",
    id: rowId(actorId, component.id, "sortingLayer"),
    label: "Sorting Layer",
    value,
    options: options.map((layer) => ({ value: layer, label: layer })),
    onChange: (next) => update("sortingLayer", next),
  };
}

/**
 * Writes one Details property. `alsoSet` carries coupled properties that must
 * land in the same edit; callers apply every write to their render snapshot,
 * so a second call would discard the first.
 */
export type ComponentPropertyUpdate = (
  property: string,
  value: unknown,
  alsoSet?: Readonly<Record<string, unknown>>,
) => void;

/** Writes `changed` (property and value pairs) as one edit; nothing when it is empty. */
export function updateProperties(update: ComponentPropertyUpdate, changed: ReadonlyArray<readonly [property: string, value: unknown]>): void {
  const [first, ...rest] = changed;
  if (first) update(first[0], first[1], rest.length > 0 ? Object.fromEntries(rest) : undefined);
}

/** Details rows for one component class; componentPropertyRows picks one per class id. */
export type ComponentRowBuilder = (
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
) => PropertyRow[];
