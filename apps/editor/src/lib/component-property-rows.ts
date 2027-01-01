import { overlayVisibilityRow } from "./overlay-visibility-rows";
import { componentPaddingPropertyRows, componentSizeLimitPropertyRows, componentSlotPropertyRows, withComponentLayoutAxes } from "./overlay-slot-property-rows";
import { saveGamePropertyRows } from "./save-game-property-rows";
import { isClassAssetType, isDefaultActorClassId, isUIControl2DClass } from "@haptic/core";
import { uiControlPropertyRows } from "./ui-control-property-rows";
import { waterKindForClass } from "@haptic/core";
import { isOverlayLayoutClass, isOverlayVisibilityComponentClass, overlayComponentVisibility, overlaySlotParentClassUsesPadding, storedOverlayVisibility } from "@haptic/core";
import { overlayLayoutPropertyRows } from "./overlay-layout-property-rows";
import type { MarginValue, PropertyRow } from "@haptic/editor-kit";
import {
  walkAncestry,
  type ClassPickerEntry,
} from "@haptic/editor-kit";
import {
  quaternionToEulerDegrees,
  isEditorGraphClass,
  parseDeformerProperties,
  type EngineComponentClassId,
  variableOverrideMemberId,
  type SerializedComponent,
} from "@haptic/core";
import { defaultComponentAuthoringProperties } from "@haptic/runtime/component-authoring";
import { MODEL_MATERIALS_PICKER_VALUE, patchInspectorComponentField } from "./mesh-material-properties";
import {
  ENGINE_BASE_CLASS_IDS,
  ENGINE_COMPONENT_CLASS_IDS,
  isCreatableObjectChain,
  isHiddenEngineBaseClassId,
  isLockedEngineClassId,
} from "@haptic/object-model";
import { classParentLookup, classIdFromClassAsset } from "./content-browser-helpers";
import { classAssetLabels } from "./class-asset-lookup";
import { namedClassEntries } from "./class-picker-entries";
import { engineClassDisplayName } from "./code-members";
import { componentTypeLabel } from "../panels/add-component-catalog";
import { physicsConstraintPropertyRows } from "./physics-constraint-property-rows";
import { deformerPropertyRows } from "./deformer-property-rows";
import { movementPropertyRows } from "./movement-property-rows";
import { focusPropertyRows } from "./focus-property-rows";
import { painterPropertyRows } from "./painter-property-rows";
import {
  assetRow,
  genericRows,
  guidValue,
  type ComponentPropertyContext,
  type ComponentPropertyUpdate,
  type ComponentRowBuilder,
} from "./component-property-row-helpers";
import {
  animationGraphPropertyRows,
  audioPropertyRows,
  behaviourTreePropertyRows,
  codeComponentPropertyRows,
  particlePropertyRows,
  sceneStreamingPropertyRows,
  spritePropertyRows,
  tilemapPropertyRows,
} from "./asset-component-property-rows";
import { cameraPropertyRows, renderTargetCapturePropertyRows, springArmPropertyRows } from "./camera-property-rows";
import { areaRectLightPropertyRows, hemisphericFillLightPropertyRows, light2DPropertyRows, lightPropertyRows } from "./light-property-rows";
import { cableComponentPropertyRows, dynamicRuntimeMeshPropertyRows, meshPropertyRows } from "./mesh-property-rows";
import { navAgentPropertyRows, navMeshBlockerPropertyRows, navMeshPropertyRows } from "./navigation-property-rows";
import { backgroundBlurPropertyRows, joystick2DPropertyRows, panel2DPropertyRows, postProcessingPanelPropertyRows, visual2DPropertyRows } from "./overlay-element-property-rows";
import { jsonEqual } from "./component-overrides";
import { splinePropertyRows } from "./path-property-rows";
import { foliagePropertyRows, landscapePropertyRows } from "./landscape-property-rows";
import { colliderPropertyRows, ragdollPropertyRows, rigidBodyPropertyRows } from "./physics-body-property-rows";
import {
  fogVolumePropertyRows,
  decalPropertyRows,
  mirrorPropertyRows,
  portalPropertyRows,
  outlinePropertyRows,
  reflectionProbePropertyRows,
  skyboxPropertyRows,
} from "./render-feature-property-rows";
import { text2DPropertyRows, text3DPropertyRows } from "./text-property-rows";
import { layerComponentPropertyRows } from "./layer-component-property-rows";
import { waterBodyPropertyRows, waterBuoyancyPropertyRows, waterRemovalPropertyRows } from "./water-property-rows";

export type { AssetPickRequest, ComponentPropertyContext, ComponentPropertyUpdate } from "./component-property-row-helpers";

function uiControlComponentRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  return uiControlPropertyRows(actorId, component, update, context, (key, label, types) => assetRow(actorId, component, key, label, types, update, context, `Pick ${label}`, "None", types.includes("Material") ? "ui" : undefined));
}

function overlayLayoutComponentRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  return overlayLayoutPropertyRows(actorId, component, update, context.sceneLayerClasses, context.classAssetGuid);
}

function focusTargetComponentRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  return focusPropertyRows(actorId, component, update, context.focusTargets);
}

function genericComponentRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
): PropertyRow[] {
  return genericRows(actorId, component, update, new Set());
}

/** Engine components with their own Details rows, by class id. Any other class gets generic rows. */
const COMPONENT_ROW_BUILDERS = {
  SaveGameComponent: saveGamePropertyRows,
  MovementComponent: movementPropertyRows,
  PhysicsConstraintComponent: physicsConstraintPropertyRows,
  DeformerComponent: deformerPropertyRows,

  MeshComponent: meshPropertyRows,
  DynamicRuntimeMeshComponent: dynamicRuntimeMeshPropertyRows,
  CableComponent: cableComponentPropertyRows,

  SpriteComponent: spritePropertyRows,
  TilemapComponent: tilemapPropertyRows,
  AnimationGraphComponent: animationGraphPropertyRows,
  BehaviourTreeComponent: behaviourTreePropertyRows,
  CodeComponent: codeComponentPropertyRows,
  AudioComponent: audioPropertyRows,
  ParticleComponent: particlePropertyRows,
  SceneStreamingComponent: sceneStreamingPropertyRows,

  RigidBodyComponent: rigidBodyPropertyRows,
  ColliderComponent: colliderPropertyRows,
  RagdollComponent: ragdollPropertyRows,

  NavMeshComponent: navMeshPropertyRows,
  NavAgentComponent: navAgentPropertyRows,
  NavMeshBlockerComponent: navMeshBlockerPropertyRows,

  LightComponent: lightPropertyRows,
  HemisphericFillLightComponent: hemisphericFillLightPropertyRows,
  Light2DComponent: light2DPropertyRows,
  AreaRectLightComponent: areaRectLightPropertyRows,

  CameraComponent: cameraPropertyRows,
  SpringArmComponent: springArmPropertyRows,
  RenderTargetCaptureComponent: renderTargetCapturePropertyRows,

  SkyboxComponent: skyboxPropertyRows,
  OutlineComponent: outlinePropertyRows,
  FogVolumeComponent: fogVolumePropertyRows,
  DecalComponent: decalPropertyRows,
  MirrorComponent: mirrorPropertyRows,
  PortalComponent: portalPropertyRows,
  ReflectionProbeComponent: reflectionProbePropertyRows,

  SplineComponent: splinePropertyRows,
  LandscapeComponent: landscapePropertyRows,
  FoliageComponent: foliagePropertyRows,
  WaterRemovalVolumeComponent: waterRemovalPropertyRows,
  WaterBuoyancyComponent: waterBuoyancyPropertyRows,

  Text3DComponent: text3DPropertyRows,
  LayerComponent: layerComponentPropertyRows,
  "2DTextComponent": text2DPropertyRows,
  "2DRichTextComponent": text2DPropertyRows,

  "2DPainterComponent": painterPropertyRows,
  "2DJoystickComponent": joystick2DPropertyRows,
  "2DFocusTargetComponent": focusTargetComponentRows,
  "2DButtonComponent": visual2DPropertyRows,
  "2DTextureComponent": visual2DPropertyRows,
  "2DMaterialComponent": visual2DPropertyRows,
  "2DPanelComponent": panel2DPropertyRows,
  "2DBackgroundBlurComponent": backgroundBlurPropertyRows,
  "2DPostProcessingPanelComponent": postProcessingPanelPropertyRows,
} satisfies Partial<Record<EngineComponentClassId, ComponentRowBuilder>>;

/** A Map, not property access, so a project class named toString or constructor still gets generic rows. */
const BUILDERS: ReadonlyMap<string, ComponentRowBuilder> = new Map(Object.entries(COMPONENT_ROW_BUILDERS));

/** UI controls, overlay layouts and water bodies match by family before any exact class id. */
function builderFor(classId: string): ComponentRowBuilder {
  if (isUIControl2DClass(classId)) return uiControlComponentRows;
  if (isOverlayLayoutClass(classId)) return overlayLayoutComponentRows;
  if (waterKindForClass(classId)) return waterBodyPropertyRows;
  return BUILDERS.get(classId) ?? genericComponentRows;
}

/**
 * A component's Details rows in the Inspector's two sections. **Layout** is how its parent places it: its slot rows
 * (only those its parent's schema has), its Size Limits, and on a slot parent that is not a layout box its Container
 * rows (Padding, Size to Content, Clipping). The **own** section is the class's rows in their order; a layout box's own
 * rows end with its Clipping, as its box-size rows are its own.
 */
export interface ComponentPropertySections {
  layout: PropertyRow[];
  own: PropertyRow[];
}

/**
 * Typed Details rows for a serialized component, by Inspector section (`ComponentPropertySections`). `template` is the
 * Class's component a placed or inherited one follows: each row then Resets to what the Class has there.
 */
export function componentPropertySections(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
  template?: SerializedComponent,
): ComponentPropertySections {
  if (template) return templatedPropertySections(actorId, component, update, context, template);
  const siblings = context.actorComponents?.(actorId) ?? [component];
  const family = siblings.some((entry) => entry.id === component.id) ? siblings : [...siblings, component];
  const container = componentPaddingPropertyRows(actorId, component, update, context.componentClipping?.(actorId, component), context.elementSizeToContent?.(actorId, component), family);
  const boxContainer = !overlaySlotParentClassUsesPadding(component.classId);
  // Every row Resets to its engine default (`defaultComponentAuthoringProperties`) unless its builder set one; a
  // component of a Class then Resets to the Class's value instead (`template`).
  const engineDefaults = defaultComponentAuthoringProperties(component.classId, context.physicsWorld, context.viewportMode);
  const withDefaults = (rows: PropertyRow[]) => withPropertyDefaults(rows, component.classId, engineDefaults, true);
  return {
    layout: withDefaults([
      ...componentSlotPropertyRows(actorId, component, family, update),
      ...componentSizeLimitPropertyRows(actorId, component, family, update),
      ...(boxContainer ? [] : container),
    ]),
    own: withDefaults([
      // An axis a slot sizes shows its laid-out size, disabled (a Fill text's wraps, a Fill control's Width and Height).
      ...withComponentLayoutAxes(builderFor(component.classId)(actorId, component, update, context), actorId, component, context.componentLayoutAxes?.(actorId, component)),
      ...(boxContainer ? container : []),
      // A 2D component's Visibility (`overlay-visibility.ts`) ends its own rows.
      ...(isOverlayVisibilityComponentClass(component.classId) ? [overlayVisibilityRow(`${actorId}-${component.id}-visibility`, [overlayComponentVisibility(component)],
        (state) => update("visibility", storedOverlayVisibility(state)))] : []),
    ]),
  };
}

/** Typed Details rows for a serialized component: its Layout rows, then its own (`componentPropertySections`). */
export function componentPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const { layout, own } = componentPropertySections(actorId, component, update, context);
  return [...layout, ...own];
}

/** Engine GameInstance plus project Class assets in that lineage. */
export function gameInstanceClassEntries(
  assets: ReadonlyArray<{
    path?: string;
    header: { type: string; name: string; parentClass?: string | null };
  }>,
): ClassPickerEntry[] {
  const parentOf = classParentLookup(assets);
  const entries: Omit<ClassPickerEntry, "classId">[] = [
    { id: "GameInstance", name: "Game Instance", group: "Engine" },
  ];
  for (const asset of assets) {
    if (!isClassAssetType(asset.header.type)) continue;
    const id = classIdFromClassAsset(asset);
    if (id === "GameInstance") continue;
    const ancestry = walkAncestry(id, parentOf);
    if (!ancestry.includes("GameInstance")) continue;
    entries.push({ id, name: asset.header.name, group: "Project", ancestry });
  }
  return namedClassEntries(entries, assets);
}

const ENGINE_COMPONENTS: ReadonlySet<string> = new Set(ENGINE_COMPONENT_CLASS_IDS);

/**
 * Engine plus project Class assets assignable to a classRef constraint;
 * `creatableOnly` keeps the plain Object classes Create Object accepts.
 */
export function subclassClassEntries(
  baseClassId: string,
  assets: ReadonlyArray<{
    path?: string;
    header: {
      type: string;
      name: string;
      parentClass?: string | null;
      guid?: string;
    };
  }>,
  options?: { editorGraph?: boolean; creatableOnly?: boolean },
): ClassPickerEntry[] {
  const parentOf = classParentLookup(assets);
  const nameOf = classAssetLabels(assets);
  const entries: Omit<ClassPickerEntry, "classId">[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (seen.has(id)) return;
    // Hidden engine bases (Subsystem) stay known but are never offered.
    if (isHiddenEngineBaseClassId(id)) return;
    const ancestry = walkAncestry(id, parentOf);
    if (!ancestry.includes(baseClassId)) return;
    if (options?.editorGraph !== true && isEditorGraphClass(id, parentOf)) {
      return;
    }
    if (options?.creatableOnly && !isCreatableObjectChain(ancestry)) return;
    seen.add(id);
    // A component goes by the name Add Component and the Inspector give it, over its class id.
    entries.push(ENGINE_COMPONENTS.has(id) ? { id, name: componentTypeLabel(id), idLine: true, group: "Engine", ancestry }
      : isLockedEngineClassId(id) ? { id, name: engineClassDisplayName(id), group: "Engine", ancestry }
      : { id, name: nameOf(id) ?? id, group: "Project", ancestry });
  };
  // Order: the base, the engine bases and components, the project's Classes, then the default actor classes (one per
  // Place Actors kind: about sixty), so a picker's first rows still show the project's own Classes. Every class stays
  // searchable.
  add(baseClassId);
  for (const id of ENGINE_BASE_CLASS_IDS) if (!isDefaultActorClassId(id)) add(id);
  for (const id of ENGINE_COMPONENT_CLASS_IDS) add(id);
  for (const asset of assets) {
    if (!isClassAssetType(asset.header.type)) continue;
    add(classIdFromClassAsset(asset));
  }
  for (const id of ENGINE_BASE_CLASS_IDS) if (isDefaultActorClassId(id)) add(id);
  return namedClassEntries(entries, assets);
}

/** The four properties (Left, Top, Right, Bottom) a component Margin row edits, by its row id's last part. */
const MARGIN_ROW_PROPERTY_KEYS: Record<string, readonly string[]> = {
  nineSliceMargin: ["marginLeft", "marginTop", "marginRight", "marginBottom"],
  padding: ["paddingLeft", "paddingTop", "paddingRight", "paddingBottom"],
  inset: ["insetLeft", "insetTop", "insetRight", "insetBottom"],
  slotPadding: ["slotPaddingLeft", "slotPaddingTop", "slotPaddingRight", "slotPaddingBottom"],
};

/**
 * The rows of a component that follows `template`, each with its Reset at the Class's value: what the same row of the
 * Class's component shows, which holds for a row that edits a nested or converted property too; else, for a row the
 * Class does not show (another shape or mode), the property the Class stores under it.
 *
 * A write that puts a property as the Class has it stores what the Class stores there, or nothing: storing the shown
 * default would keep it on this component when the Class changes it later.
 */
function templatedPropertySections(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
  template: SerializedComponent,
): ComponentPropertySections {
  // The component's rows with other properties (and a Code Component's variables), by id. Their rotations remember no angles (those typed are this
  // component's, or another's of the selection), and no element Size to Content (the placed actor's), so their handlers reach nothing but `write`.
  const rowsWith = ({ properties, variables }: Pick<SerializedComponent, "properties" | "variables">, write: ComponentPropertyUpdate = () => {}): Map<string, ReadRow> => {
    const { layout, own } = componentPropertySections(actorId, { ...component, properties, variables }, write, { ...context, rotation: null, elementSizeToContent: undefined });
    return new Map([...layout, ...own].map((row) => [row.id, row as ReadRow]));
  };
  // By property: what the Class's row of the row being edited stores for the value it shows.
  let stored = new Map<string, unknown>();
  let edited: ReadRow | null = null;
  const shared = rowsWith(template, (property, value, alsoSet) => {
    for (const [key, entry] of [[property, value] as const, ...Object.entries(alsoSet ?? {})]) stored.set(key, entry);
  });
  /** Whether `property` with `value` is as the Class has it. */
  const follows = (property: string, value: unknown): boolean => {
    if (!edited) return false;
    if (stored.has(property)) return jsonEqual(value, stored.get(property));
    // A row over several properties (Lock Position) stores only what changes.
    if (template.properties[property] !== undefined) return jsonEqual(value, template.properties[property]);
    // One the Class does not store: its row reads the same with it. Only numbers and switches show all that they hold.
    return (typeof value === "number" || typeof value === "boolean") &&
      jsonEqual(rowsWith({ ...template, properties: { ...template.properties, [property]: value } }).get(edited.id)?.value, edited.value);
  };
  /**
   * What this component reads after a write: every row after a plain value, which may limit another; only the edited one
   * after a choice that sets others with it (a Collider's Shape its extents), since those are the Class's then.
   */
  const reads = (property: string, value: unknown, alsoSet: Readonly<Record<string, unknown>> | undefined, choice: boolean) => {
    const rows = rowsWith(patchInspectorComponentField(component, property, value, alsoSet));
    return choice ? rows.get(edited!.id)?.value : [...rows].map(([id, row]) => [id, row.value]);
  };
  const own = componentPropertySections(actorId, component, (property, value, alsoSet) => {
    // Coupled properties go back together or not at all; a sky's single face is written as it is.
    const coupled = Object.entries(alsoSet ?? {});
    if (!property.includes(".") && follows(property, value) && coupled.every(([key, entry]) => follows(key, entry))) {
      const shares = storedByClass(template, property);
      const alsoShares = alsoSet && Object.fromEntries(coupled.map(([key]) => [key, storedByClass(template, key)]));
      // A property of this component's own can limit what the Class stores (an Inner Angle by its Outer Angle).
      const choice = alsoSet !== undefined || (typeof value === "object" && value !== null);
      if (jsonEqual(reads(property, shares, alsoShares, choice), reads(property, value, alsoSet, choice))) return update(property, shares, alsoShares);
    }
    update(property, value, alsoSet);
  }, context);
  const templated = (section: keyof ComponentPropertySections): PropertyRow[] =>
    withPropertyDefaults(own[section], template.classId, template.properties, false).map((row) => {
      const same = shared.get(row.id);
      const { onChange, defaultValue } = row as { onChange?: (value: unknown) => void; defaultValue?: unknown };
      if (!onChange || same?.kind !== row.kind || same.value === undefined || !resetsToClass(component, row))
        return defaultValue === undefined ? row : { ...row, inherits: true };
      return {
        ...row,
        inherits: true,
        // What the row says of a component of its own does not hold for one that follows its Class.
        overridden: undefined,
        onReset: undefined,
        defaultValue: same.value,
        onChange: (value: unknown) => {
          stored = new Map();
          same.onChange?.(same.value);
          edited = same;
          try { onChange(value); } finally { edited = null; }
        },
      } as PropertyRow;
    });
  return { layout: templated("layout"), own: templated("own") };
}

type ReadRow = { id: string; kind: string; value?: unknown; onChange?: (value: unknown) => void };

/**
 * Whether a row can take the Class's value back: not a Save Game's variables, which are choices of this component, nor a
 * path's point count, which makes up or drops positions.
 */
function resetsToClass(component: SerializedComponent, row: PropertyRow): boolean {
  if ((row as { defaultValue?: unknown }).defaultValue !== undefined) return true;
  return component.classId !== "SaveGameComponent" && !row.id.endsWith("-pointCount");
}

/** What the Class stores under `property`; a Mesh's empty Material is nothing stored unless it is marked as None. */
function storedByClass(template: SerializedComponent, property: string): unknown {
  const memberId = variableOverrideMemberId(property);
  if (memberId !== null) return template.variables?.[memberId];
  const value = template.properties[property];
  return template.classId === "MeshComponent" && property === "materialGuid" && !value && template.properties.materialSource !== "override"
    ? undefined : value;
}

/**
 * Point each row's Reset at the stored value of the property its id ends with (`-<key>`), from `properties` in the
 * component's stored form. `fillOnly` keeps a default the row builder set itself.
 */
function withPropertyDefaults(
  rows: PropertyRow[],
  classId: string,
  properties: Record<string, unknown>,
  fillOnly: boolean,
): PropertyRow[] {
  // Save Game rows end in user variable names, not property keys.
  if (classId === "SaveGameComponent") return rows;
  const prefab = { classId, properties };
  return rows.map((row) => {
    if (fillOnly && (row as { defaultValue?: unknown }).defaultValue !== undefined) return row;
    if (row.kind === "margin") {
      // A four-sided row edits four properties; slot and container padding live in one object property instead.
      const suffix = row.id.endsWith("-slot-padding") ? null : row.id.slice(row.id.lastIndexOf("-") + 1);
      const keys = suffix ? MARGIN_ROW_PROPERTY_KEYS[suffix] : undefined;
      if (!keys || !keys.some((key) => key in prefab.properties)) return row;
      const side = (key: string, index: number) => {
        const value = prefab.properties[key];
        return typeof value === "number" ? value : row.defaultValue?.[index] ?? 0;
      };
      return { ...row, defaultValue: keys.map(side) as MarginValue };
    }
    if (prefab.classId === "DeformerComponent" && row.kind === "vector3") {
      const index = /-offset-(\d+)$/.exec(row.id)?.[1];
      if (index !== undefined) {
        const offsets = parseDeformerProperties(prefab.properties).offsets;
        const first = Number(index) * 3;
        return { ...row, defaultValue: [offsets[first] ?? 0, offsets[first + 1] ?? 0, offsets[first + 2] ?? 0] as [number, number, number] };
      }
    }
    for (const key of Object.keys(prefab.properties)) {
      if (!row.id.endsWith(`-${key}`)) continue;
      if (prefab.classId === "PhysicsConstraintComponent" && row.kind === "vector3") {
        const value = prefab.properties[key] as { x: number; y: number; z: number; w?: number };
        if (key === "frameA" || key === "frameB") {
          const angles = quaternionToEulerDegrees([value.x, value.y, value.z, value.w ?? 1]);
          return { ...row, defaultValue: (row.axes?.length === 1 ? [angles[2], 0, 0] : angles) as [number, number, number] };
        }
        return { ...row, defaultValue: [value.x, value.y, value.z] as [number, number, number] };
      }
      if ((prefab.classId === "PhysicsConstraintComponent" || prefab.classId === "CableComponent") && row.kind === "asset" && key === "targetActorId") {
        return { ...row, defaultValue: String(prefab.properties[key] ?? "") || null };
      }
      if ((prefab.classId === "CableComponent" && key === "targetComponentId" || prefab.classId === "MovementComponent" && key === "colliderComponentId") && row.kind === "enum") {
        return { ...row, defaultValue: String(prefab.properties[key] ?? "") };
      }
      if (
        key === "materialGuid" && prefab.classId === "MeshComponent" &&
        prefab.properties.assetGuid && !guidValue(prefab.properties.materialGuid) &&
        prefab.properties.materialSource !== "override"
      ) {
        return { ...row, defaultValue: MODEL_MATERIALS_PICKER_VALUE } as PropertyRow;
      }
      const defaultValue = rowFormDefault(row, prefab.properties[key]);
      return defaultValue === undefined ? row : { ...row, defaultValue } as PropertyRow;
    }
    return row;
  });
}

/**
 * A stored property value as the row's Reset target, in the form the row shows: a `{ x, y, z }` vector as a vector
 * row's axes, an empty asset guid as None. Undefined when the row shows the property in another form (a Generate enum
 * over a stored boolean, a color row over a hex string), so Reset never writes a value the row cannot show.
 */
function rowFormDefault(row: PropertyRow, value: unknown): unknown {
  if (value === undefined) return undefined;
  if (row.kind === "asset") return typeof value === "string" || value === null ? value || null : undefined;
  if (row.kind === "vector3" && value && typeof value === "object" && !Array.isArray(value)) {
    const { x, y, z } = value as { x?: unknown; y?: unknown; z?: unknown };
    if (typeof x !== "number" || typeof y !== "number" || typeof z !== "number") return undefined;
    // An axis the row hides (a 2D NavMesh's Bake Bounds Z) is no difference to Reset.
    const shown = row.axes?.length ?? 3;
    return [x, y, z].map((axis, index) => index < shown ? axis : row.value[index]);
  }
  const shown = row.value as unknown;
  if (shown === null || shown === undefined) return value;
  if (Array.isArray(shown)) return Array.isArray(value) && value.length === shown.length ? value : undefined;
  return typeof value === typeof shown ? value : undefined;
}
