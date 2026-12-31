import {
  holdToRange,
  LAYER_COMPONENT_RANGES,
  LAYER_COMPONENT_BLEND_MODE_LABELS,
  LAYER_COMPONENT_BLEND_MODES,
  LAYER_COMPONENT_SPACE_LABELS,
  LAYER_COMPONENT_SPACES,
  parseLayerComponentProperties,
  UPDATE_RATE_LABELS,
  UPDATE_RATES,
  type LayerComponentSource,
  type SerializedComponent,
} from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { engineClassDisplayName } from "./code-members";
import { customFrameSize, SCENE_LAYER_CANVAS_HEADER_META, sceneLayerDocumentCanvas } from "./scene-layer-canvas-header";
import { rowId, type ComponentPropertyContext, type ComponentPropertyUpdate } from "./component-property-row-helpers";

const CLASS_PREFIX = "class:";
const ASSET_PREFIX = "asset:";

/** The Source picker's value for a component's source: `class:<id>`, `asset:<guid>` or empty. */
export function layerSourceValue(source: LayerComponentSource | null): string {
  if (!source) return "";
  return source.kind === "class" ? `${CLASS_PREFIX}${source.classId}` : `${ASSET_PREFIX}${source.assetGuid}`;
}

/** The source a Source picker value names, null for None. */
export function parseLayerSourceValue(value: string): LayerComponentSource | null {
  if (value.startsWith(CLASS_PREFIX) && value.length > CLASS_PREFIX.length) return { kind: "class", classId: value.slice(CLASS_PREFIX.length) };
  if (value.startsWith(ASSET_PREFIX) && value.length > ASSET_PREFIX.length) return { kind: "asset", assetGuid: value.slice(ASSET_PREFIX.length) };
  return null;
}

/**
 * Inspector rows of a Layer Component. One Source picker lists Scene Layer Actor Classes and Scene Layer assets and
 * writes the matching reference field, clearing the other (`layerActorClassId` / `layerAssetGuid`); picking one with
 * a Custom frame or canvas size also sets Draw Size to it. World-only rows show only in World space.
 */
export function layerComponentPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const props = parseLayerComponentProperties(component.properties);
  const defaults = parseLayerComponentProperties({});
  const id = (key: string) => rowId(actorId, component.id, key);
  const classes = context.sceneLayerClasses ?? [];
  const layers = context.sceneLayerAssets ?? [];
  const source = props.layerActorClassId
    ? { kind: "class" as const, classId: props.layerActorClassId }
    : props.layerAssetGuid ? { kind: "asset" as const, assetGuid: props.layerAssetGuid } : null;
  const value = layerSourceValue(source);
  const known = !source || (source.kind === "class"
    ? classes.some((entry) => entry.id === source.classId)
    : layers.some((entry) => entry.guid === source.assetGuid));
  const missing = source && !known
    ? source.kind === "class"
      ? `${source.classId} is not a Scene Layer Actor Class, so nothing shows.`
      : "This Scene Layer no longer exists, so nothing shows."
    : undefined;
  const sourceRow: PropertyRow = {
    kind: "enum",
    id: id("source"),
    label: "Source",
    value,
    defaultValue: "",
    verbatim: true,
    openGuid: source?.kind === "class" ? context.classAssetGuid?.(source.classId) ?? null : source?.assetGuid ?? null,
    options: [
      { value: "", label: "None" },
      ...(!known && source ? [{ value, label: source.kind === "class" ? source.classId : source.assetGuid }] : []),
      ...classes.map((entry) => ({ value: `${CLASS_PREFIX}${entry.id}`, label: `${entry.group === "Engine" ? engineClassDisplayName(entry.id) : entry.name} (Scene Layer Actor)` })),
      ...layers.map((entry) => ({ value: `${ASSET_PREFIX}${entry.guid}`, label: `${entry.name} (Scene Layer)` })),
    ],
    ...(missing ? { error: missing } : {}),
    onChange: (next) => {
      const picked = parseLayerSourceValue(next);
      const size = picked ? context.layerSourceDrawSize?.(picked) ?? null : null;
      update(
        "layerActorClassId",
        picked?.kind === "class" ? picked.classId : "",
        { layerAssetGuid: picked?.kind === "asset" ? picked.assetGuid : "", ...(size ? { drawSize: [size[0], size[1]] } : {}) },
      );
    },
  };
  const world = props.space === "world";
  const rows: PropertyRow[] = [
    sourceRow,
    {
      kind: "enum", id: id("space"), label: "Space", value: props.space, defaultValue: defaults.space,
      options: LAYER_COMPONENT_SPACES.map((entry) => ({ value: entry, label: LAYER_COMPONENT_SPACE_LABELS[entry] })),
      onChange: (next) => update("space", next),
    },
    {
      kind: "vector3", id: id("drawSize"), label: "Draw Size", unit: "px", axes: ["X", "Y"],
      value: [props.drawSize[0], props.drawSize[1], 0], defaultValue: [defaults.drawSize[0], defaults.drawSize[1], 0], sensitivity: 1,
      onChange: (next) => update("drawSize", [holdToRange(next[0], LAYER_COMPONENT_RANGES.drawSize), holdToRange(next[1], LAYER_COMPONENT_RANGES.drawSize)]),
    },
    {
      kind: "vector3", id: id("pivot"), label: "Pivot", axes: ["X", "Y"],
      value: [props.pivot[0], props.pivot[1], 0], defaultValue: [defaults.pivot[0], defaults.pivot[1], 0], sensitivity: 0.01,
      onChange: (next) => update("pivot", [next[0], next[1]]),
    },
  ];
  if (world) {
    rows.push(
      {
        kind: "number", id: id("pixelsPerUnit"), label: "Pixels per Unit", value: props.pixelsPerUnit, defaultValue: defaults.pixelsPerUnit,
        min: LAYER_COMPONENT_RANGES.pixelsPerUnit.min, sensitivity: 1,
        onChange: (next) => update("pixelsPerUnit", holdToRange(next, LAYER_COMPONENT_RANGES.pixelsPerUnit)),
      },
      {
        kind: "enum", id: id("blendMode"), label: "Blend Mode", value: props.blendMode, defaultValue: defaults.blendMode,
        options: LAYER_COMPONENT_BLEND_MODES.map((entry) => ({ value: entry, label: LAYER_COMPONENT_BLEND_MODE_LABELS[entry] })),
        onChange: (next) => update("blendMode", next),
      },
      {
        kind: "boolean", id: id("twoSided"), label: "Two Sided", value: props.twoSided, defaultValue: defaults.twoSided,
        onChange: (next) => update("twoSided", next),
      },
    );
  }
  rows.push(
    {
      kind: "color", id: id("backgroundColor"), label: "Background Color",
      value: [props.backgroundColor[0], props.backgroundColor[1], props.backgroundColor[2]],
      defaultValue: parseLayerComponentProperties({}).backgroundColor.slice(0, 3) as [number, number, number],
      onChange: (next) => update("backgroundColor", [next[0], next[1], next[2], props.backgroundColor[3]]),
    },
    {
      kind: "slider", id: id("backgroundOpacity"), label: "Background Opacity", min: 0, max: 1, step: 0.01,
      value: props.backgroundColor[3], defaultValue: 0,
      onChange: (next) => update("backgroundColor", [props.backgroundColor[0], props.backgroundColor[1], props.backgroundColor[2], next]),
    },
    {
      kind: "boolean", id: id("receiveInput"), label: "Receive Input", value: props.receiveInput, defaultValue: defaults.receiveInput,
      onChange: (next) => update("receiveInput", next),
    },
    {
      kind: "number", id: id("maxDrawDistance"), label: "Max Draw Distance", value: props.maxDrawDistance, defaultValue: 0, min: LAYER_COMPONENT_RANGES.maxDrawDistance.min, sensitivity: 0.5,
      description: "0 draws it at any distance.",
      onChange: (next) => update("maxDrawDistance", holdToRange(next, LAYER_COMPONENT_RANGES.maxDrawDistance)),
    },
  );
  if (world) {
    rows.push(
      {
        kind: "enum", id: id("updateRate"), label: "Update Rate", value: props.updateRate, defaultValue: defaults.updateRate,
        options: UPDATE_RATES.map((entry) => ({ value: entry, label: UPDATE_RATE_LABELS[entry] })),
        onChange: (next) => update("updateRate", next),
      },
      {
        kind: "boolean", id: id("manualRedraw"), label: "Manual Redraw", value: props.manualRedraw, defaultValue: defaults.manualRedraw,
        description: "Draws the canvas once, then only on Request Redraw.",
        onChange: (next) => update("manualRedraw", next),
      },
    );
  } else {
    rows.push({
      kind: "number", id: id("zOrder"), label: "Z-Order", value: props.zOrder, defaultValue: defaults.zOrder, sensitivity: 1,
      onChange: (next) => update("zOrder", holdToRange(next, LAYER_COMPONENT_RANGES.zOrder)),
    });
  }
  return rows;
}

/**
 * The Layer Component parts of a component row context: the project's Scene Layer assets, and the Draw Size a source
 * offers, a Class's Custom Prefab frame or a Scene Layer's Custom canvas (its open tab's, else its saved one).
 */
export function layerComponentRowContext(
  assets: readonly { path: string; header: { guid: string; name: string; type: string; payload?: Record<string, unknown> } }[],
  classGraphs: Readonly<Record<string, { overlayDesign?: unknown }>>,
  openLayers: readonly { ref: { path: string }; content: unknown }[],
): Pick<ComponentPropertyContext, "sceneLayerAssets" | "layerSourceDrawSize"> {
  const layers = assets.filter((asset) => asset.header.type === "SceneLayer");
  const layerCanvas = (guid: string): unknown => {
    const asset = layers.find((entry) => entry.header.guid === guid);
    const open = asset && openLayers.find((doc) => doc.ref.path === asset.path && doc.content);
    return open ? sceneLayerDocumentCanvas(open.content) : asset?.header.payload?.[SCENE_LAYER_CANVAS_HEADER_META];
  };
  return {
    sceneLayerAssets: layers.map((asset) => ({ guid: asset.header.guid, name: asset.header.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    layerSourceDrawSize: (source) =>
      customFrameSize(source.kind === "class" ? classGraphs[source.classId]?.overlayDesign : layerCanvas(source.assetGuid)),
  };
}
