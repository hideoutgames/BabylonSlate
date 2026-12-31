/**
 * Every engine component, from its own tables: what a new one holds, what its Inspector rows show and Reset to, what a
 * script reads and what a script's number is held to agree. It covers a component added later without a line here.
 *
 * It cannot see what a page says, what the renderer, physics or audio does with a value, or a property without a row.
 */
import { componentValueOptions, componentValueRange, ENGINE_COMPONENT_CLASS_IDS, holdEachToRange, holdToRange, type SerializedComponent } from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { engineScriptApiFor, isSceneLayerExclusiveComponent } from "@haptic/object-model";
import { componentVariableDefault, defaultComponentAuthoringProperties } from "@haptic/runtime/component-authoring";
import { describe, expect, it } from "vitest";
import { componentPropertySections } from "./component-property-rows";

type Write = { key: string; value: unknown; also: Record<string, unknown> };
type Edited = { key: string; row: PropertyRow; written: unknown; properties: Record<string, unknown> };

const worldOf = (classId: string) => isSceneLayerExclusiveComponent(classId) ? "2d" as const : "3d" as const;

/** The rows of a `classId` component with `properties`, each with the one property that giving it its own value writes. */
function rowsOf(classId: string, properties: Record<string, unknown>): { edited: Edited[]; choices: Write[] } {
  const component: SerializedComponent = { id: "part", classId, properties, parentId: null };
  let writes: Write[] = [];
  const update = (key: string, value: unknown, also: Readonly<Record<string, unknown>> = {}) => { writes.push({ key, value, also: { ...also } }); };
  const writtenBy = (row: PropertyRow, value: unknown): Write[] => {
    writes = [];
    (row as { onChange?: (next: unknown) => void }).onChange?.(value);
    return writes;
  };
  const { layout, own } = componentPropertySections("actor", component, update, {
    sortingLayers: ["Default"], collisionLayers: ["Default"], assetLabel: () => undefined, onPickAsset: () => {}, physicsWorld: worldOf(classId), viewportMode: worldOf(classId),
  });
  const edited: Edited[] = [], choices: Write[] = [];
  for (const row of [...layout, ...own]) {
    const [write, ...more] = writtenBy(row, (row as { value?: unknown }).value);
    if (write && more.length === 0) edited.push({ key: write.key, row, written: write.value, properties });
    if (row.kind === "enum") for (const option of row.options) choices.push(...writtenBy(row, option.value));
    if (row.kind === "boolean") for (const value of [true, false]) choices.push(...writtenBy(row, value));
  }
  return { edited, choices };
}

/** Every row a `classId` component can show, by its property: those of a new one, then those its switches and lists open. */
function allRows(classId: string): Edited[] {
  const start = defaultComponentAuthoringProperties(classId, worldOf(classId), worldOf(classId));
  const found = new Map<string, Edited>(), seen = new Set<string>();
  const visit = (properties: Record<string, unknown>, depth: number) => {
    const state = JSON.stringify(properties);
    if (seen.has(state)) return;
    seen.add(state);
    const { edited, choices } = rowsOf(classId, properties);
    for (const entry of edited) if (!found.has(entry.row.id)) found.set(entry.row.id, entry);
    if (depth > 0) for (const { key, value, also } of choices) visit({ ...properties, ...also, [key]: value }, depth - 1);
  };
  visit(start, 2);
  return [...found.values()];
}

const settable = (classId: string) => new Set((engineScriptApiFor(classId)?.variables ?? []).filter((variable) => !variable.getOnly).map((variable) => variable.propertyKey));

/** Rows that end before the component does: a script's value past the end is used as it is given. */
const USED_AS_GIVEN: ReadonlySet<string> = new Set([
  "CameraComponent.orthographicSize", "LightComponent.intensity", "HemisphericFillLightComponent.intensity", "Light2DComponent.intensity",
  "SkyboxComponent.size", "Text3DComponent.size", "RigidBodyComponent.gravityScale", "RigidBodyComponent.linearDamping", "RigidBodyComponent.angularDamping",
  "ColliderComponent.friction", "ColliderComponent.restitution",
  ...["2DTextComponent", "2DRichTextComponent"].flatMap((classId) => ["size", "outline", "wrapWidth", "wrapHeight"].map((key) => `${classId}.${key}`)),
]);
/** Rows another property limits as well (Inner Radius ends at Radius): the component applies that when it reads both, so the stored value may differ. */
const BY_ANOTHER: ReadonlySet<string> = new Set([
  "CameraComponent.nearClip", "CameraComponent.farClip", "RenderTargetCaptureComponent.farClip", "Light2DComponent.innerRadius", "Light2DComponent.innerAngle",
  "MovementComponent.radius", "MovementComponent.height", "PhysicsConstraintComponent.minAngle", "PhysicsConstraintComponent.maxAngle",
  "DeformerComponent.boundsMin", "DeformerComponent.boundsMax", "2DJoystickComponent.joystickRadius", "2DDropdownComponent.selectedIndex", "2DRangeSliderComponent.lowerValue", "2DRangeSliderComponent.upperValue",
  ...["2DSliderComponent", "2DRangeSliderComponent", "2DNumericInputComponent", "2DProgressBarComponent"].flatMap((classId) => ["min", "max", "value"].map((key) => `${classId}.${key}`)),
]);

const AXES_ROWS: ReadonlySet<string> = new Set(["vector3", "color", "color4"]);
/** Lists of what the project, the actor or the input assets hold, not of the component's own options. */
const PROJECT_LISTS: ReadonlySet<string> = new Set([
  "sortingLayer", "layer", "targetComponentId", "targetMeshComponentId", "colliderComponentId", "layerActorClassId", "itemClassId", "collisionPreset",
  "focusUp", "focusDown", "focusLeft", "focusRight", "horizontalControl", "verticalControl",
]);
/** One side of a Padding, Inset or Nine Slice Margin row, or one toggle of a Lock row, which write only what an edit changes. */
const SIDES = /^(padding|inset|slotPadding|margin)(Left|Top|Right|Bottom)$|^lock(Position|Rotation)[XYZ]$/;
/** Used, but edited by a field of its own, together with another property, or by scripts only. */
const EDITED_ELSEWHERE: ReadonlySet<string> = new Set([
  "overlapMask", "Text3DComponent.text", "2DTextComponent.text", "2DRichTextComponent.text", "2DRichTextComponent.appearModes", "2DDropdownComponent.options",
  "2DGridPanelComponent.columnFill", "2DGridPanelComponent.rowFill", "RenderTargetCaptureComponent.actorIds", "LayerComponent.layerAssetGuid",
  "PhysicsConstraintComponent.minAngle", "PhysicsConstraintComponent.maxAngle",
  ...["2DPainterComponent", "2DJoystickComponent", "2DTextComponent", "2DRichTextComponent"].map((classId) => `${classId}.tint`),
]);

/** Offered to scripts without a use: a virtualized collection is always its Width by its Height (`overlayBoxFixedAxes`). */
const WITHOUT_USE: ReadonlySet<string> = new Set(["2DVirtualizedListComponent", "2DVirtualizedGridComponent"].flatMap((classId) => ["widthMode", "heightMode"].map((key) => `${classId}.${key}`)));

describe("every engine component", () => {
  it.each(ENGINE_COMPONENT_CLASS_IDS)("%s starts with, shows, Resets to and reads one default", (classId) => {
    const world = worldOf(classId);
    const defaults = defaultComponentAuthoringProperties(classId, world, world);
    const wrong: string[] = [];
    for (const { propertyKey } of engineScriptApiFor(classId)?.variables ?? []) {
      const read = componentVariableDefault(classId, propertyKey, world, world);
      if (defaults[propertyKey] !== undefined && JSON.stringify(read) !== JSON.stringify(defaults[propertyKey])) wrong.push(`a script reads ${propertyKey} as ${JSON.stringify(read)}`);
    }
    for (const { key, row, written } of rowsOf(classId, defaults).edited) {
      const { value, defaultValue } = row as { value?: unknown; defaultValue?: unknown };
      if (defaultValue !== undefined && JSON.stringify(defaultValue) !== JSON.stringify(value)) wrong.push(`${row.label} shows ${JSON.stringify(value)} and Resets to ${JSON.stringify(defaultValue)}`);
      const held = defaults[key] ?? componentVariableDefault(classId, key, world, world);
      // An empty text is None, and an empty optional size stores nothing.
      if (held !== undefined && written !== undefined && JSON.stringify(written || null) !== JSON.stringify(held || null)) wrong.push(`${row.label} writes ${JSON.stringify(written)} for ${JSON.stringify(held)}`);
    }
    expect(wrong).toEqual([]);
  });

  it.each(ENGINE_COMPONENT_CLASS_IDS)("%s holds a script's number to what its row takes and shows", (classId) => {
    const set = settable(classId);
    const wrong: string[] = [];
    for (const { key, row, properties } of allRows(classId)) {
      const name = `${classId}.${key}`, range = componentValueRange(classId, key) ?? {}, authored = properties[key];
      const axes = AXES_ROWS.has(row.kind) && Array.isArray(authored) && key !== "offsets" ? authored.length : 0;
      if (!set.has(key) || (row.kind !== "number" && row.kind !== "slider" && !axes)) continue;
      if (!axes) {
        const { min } = row as { min?: number }, max = row.kind === "slider" ? row.fieldMax ?? row.max : (row as { max?: number }).max;
        if (min !== range.min && !USED_AS_GIVEN.has(name) && !BY_ANOTHER.has(name)) wrong.push(`${row.label} takes ${min} up, a script ${range.min}`);
        if (max !== range.max && !USED_AS_GIVEN.has(name) && !BY_ANOTHER.has(name)) wrong.push(`${row.label} takes up to ${max}, a script ${range.max}`);
      }
      if (BY_ANOTHER.has(name)) continue;
      for (const given of [-1e6, -1, 0, 0.004, 0.5, 1.5, 300, 1e6]) {
        const stored = axes ? holdEachToRange(Array<number>(axes).fill(given), range) : holdToRange(given, range);
        const after = rowsOf(classId, { ...properties, [key]: stored }).edited.find((entry) => entry.row.id === row.id);
        const value = (after?.row as { value?: number | number[] } | undefined)?.value, shown = axes ? (value as number[]).slice(0, axes) : value;
        if (JSON.stringify(shown) !== JSON.stringify(stored)) wrong.push(`${row.label} stores ${JSON.stringify(stored)} and shows ${JSON.stringify(shown)}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it.each(ENGINE_COMPONENT_CLASS_IDS)("%s takes from a script the options its row lists, and shows each", (classId) => {
    const set = settable(classId);
    const wrong: string[] = [];
    for (const { key, row, properties } of allRows(classId)) {
      if (!set.has(key) || PROJECT_LISTS.has(key) || (row.kind !== "enum" && row.kind !== "alignment")) continue;
      const listed = row.options.map((option) => option.value), options = componentValueOptions(classId, key);
      // A list of numbers is a range of its own.
      const taken = options ?? componentValueRange(classId, key)?.oneOf?.map(String);
      if (JSON.stringify(listed) !== JSON.stringify(taken)) wrong.push(`${row.label} lists ${listed.join()}, a script takes ${taken?.join()}`);
      // Without a Font that has an atlas, a text's Renderer row shows Bitmap whatever is stored.
      for (const option of key === "renderer" ? [] : options ?? []) {
        const after = rowsOf(classId, { ...properties, [key]: option }).edited.find((entry) => entry.row.id === row.id);
        const value = (after?.row as { value?: unknown } | undefined)?.value;
        if (value !== option) wrong.push(`${row.label} stores ${option} and shows ${String(value)}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it.each(ENGINE_COMPONENT_CLASS_IDS)("%s has no Set for a property it does not use: a row shows each, or it is listed", (classId) => {
    const shown = new Set(allRows(classId).map(({ key }) => key));
    const unseen = [...settable(classId)].filter((key) => !shown.has(key) && !SIDES.test(key) && !EDITED_ELSEWHERE.has(key) && !EDITED_ELSEWHERE.has(`${classId}.${key}`) && !WITHOUT_USE.has(`${classId}.${key}`));
    expect(unseen).toEqual([]);
  });
});
