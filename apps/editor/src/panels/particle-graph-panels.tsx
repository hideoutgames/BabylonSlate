import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { GlobalParameterNodePicker } from "../components/global-parameter-node-picker";
import { EditButton } from "../components/edit-button";
import { NodeDocumentation } from "../components/node-documentation";
import { useGlobalParameterCatalog } from "../lib/global-parameter-catalog";
import type { IDockviewPanelProps } from "dockview-react";
import {
  AssetPicker,
  EntryListEditor,
  ModuleStack,
  ModuleStage,
  PanelFrame,
  PropertyGrid,
  WindowedList,
  useTwoLineRowHeight,
  assetRowIdentity,
  mergePropertyRows,
  useDocumentation,
  type DocumentationHost,
  type NestedMenuItem,
  type PropertyRow,
  humanizePropertyLabel,
  useEditorReadOnly,
} from "@haptic/editor-kit";
import { GraphEditor, type GraphDiagnostic } from "@haptic/graph-ui";
import { particleLibraryEmitterKey, type ParticleLibrary } from "@haptic/assets";
import {
  PARTICLE_BILLBOARD_MODE_IDS,
  PARTICLE_BLEND_MODE_IDS,
  PARTICLE_CAPACITY_DEFAULT,
  PARTICLE_CURVE_MAX_KEYS,
  PARTICLE_CURVE_MIN_KEYS,
} from "@haptic/core";
import {
  PARTICLE_ANGLE_UNIT_OPTIONS,
  PARTICLE_GLOBAL_PARAMETER_NODE_TYPE,
  PARTICLE_PARAMETER_NODE_TYPE,
  selectParticleGlobalParameter,
  PARTICLE_CONDITION_TESTS,
  PARTICLE_LOCAL_VARIABLE_SCOPES,
  PARTICLE_MESH_SHAPE_SOURCES,
  PARTICLE_GRAPH_LIMITS,
  PARTICLE_OUTPUT_NODE_TYPE,
  PARTICLE_RANDOM_LOCKS,
  PARTICLE_REROUTE_NODE_TYPE,
  PARTICLE_SPAWN_LIMITS,
  PARTICLE_SPAWN_PRESETS,
  PARTICLE_SPRITE_SHEET_LIMITS,
  PARTICLE_UNSUPPORTED_V1_TYPES,
  PARTICLE_VALUE_TYPE_OPTIONS,
  clampParticlePinValue,
  convertParticleConstantToParameter,
  convertParticleParameterToConstant,
  createDefaultParticleGraphSettings,
  PARTICLE_ALIGN_ANGLE_DEFAULT_DEGREES,
  hydrateParticleGraphForEditor,
  listUnconnectedParticlePinDefaults,
  normalizeParticleGraphSettings,
  normalizeParticleParameterName,
  particleConnectionIsAllowed,
  particleConstantValueType,
  particleGradientStops,
  particleGraphToSerialized,
  particleNodeAngleUnit,
  particleNodeDefinitionFor,
  particleNodeValueType,
  particlePaletteNodes,
  particleParameterSnapshots,
  particlePinDefaultPropertyKey,
  particlePinsAreCompatible,
  particleSpawnSettings,
  particleSpriteSheetSettings,
  reconcileParticleParameters,
  resizeParticleValue,
  serializedToParticleGraph,
  setParticleNodeAngleUnit,
  setParticleNodeValueType,
  withParticleParameter,
  withParticleSpawnPreset,
  type ParticleAngleUnit,
  type ParticleGradientStop,
  type ParticleGraphDocument,
  type ParticleGraphNode,
  type ParticleNumericType,
} from "@haptic/particle-graph";
import { Empty, EmptyDescription, EmptyTitle } from "@haptic/ui/components/empty";
import { ScrollArea } from "@haptic/ui/components/scroll-area";
import { useRegistryState } from "../context/document-context";
import {
  useParticleGraphEditing,
  type ParticleGraphBuildDiagnostic,
} from "../context/particle-graph-editing-context";
import { useEditorSessionState } from "../context/editor-session-state-context";
import { useGraphSessionViewport } from "../lib/graph-session-viewport";
import {
  PARTICLE_BILLBOARD_LABELS,
  PARTICLE_BLEND_MODE_LABELS,
} from "../lib/particle-value-modes";
import {
  PREVIEW_EMITTER_GUID,
  PREVIEW_SYSTEM_GUID,
  emitterPreviewLibrary,
} from "../lib/play-particles";
import { MessageDetails } from "../components/message-details";
import { DiagnosticResultRow } from "../components/diagnostic-result-row";
import { useDrawerResults, type ShownGraphRow } from "../lib/document-diagnostics";
import { diagnosticLocation, diagnosticRowDetails } from "../lib/diagnostic-details";
import { useRevealResultWindow } from "../lib/use-reveal-result-window";
import { useResultsDrawer } from "../shell/results-drawer";
import { primaryDockPanel } from "../shell/window-catalog";
import { ParticlePreviewCanvas } from "../components/particle-preview-canvas";
import { useSpawnPreviewEmitters } from "../lib/use-spawn-preview-emitters";
import { usePreviewLoopActive } from "../lib/preview-loop";
import { ParticlePreviewSurface } from "../components/particle-preview-surface";
import { ParticleMaterialPicker } from "../components/particle-material-picker";
import { newParticleParameterId, particleParameterValueRow } from "../lib/particle-parameter-rows";
import { documentBatch, type DocumentBatch } from "../lib/document-batch";
import { PARTICLE_GRAPH_DOCUMENTATION } from "../lib/graph-documentation";

type Commit = (next: ParticleGraphDocument, mergeKey?: string) => void;
type SetProperties = (patch: Record<string, unknown>, mergeKey?: string) => void;

/** One undo entry per gesture on a Details field of one node. */
function particleGraphFieldMergeKey(nodeId: string, field: string): string {
  return `particle-graph-field:${nodeId}:${field}`;
}

function withNode(
  document: ParticleGraphDocument,
  node: ParticleGraphNode,
): ParticleGraphDocument {
  return {
    ...document,
    nodes: document.nodes.map((entry) => (entry.id === node.id ? node : entry)),
  };
}

/**
 * Rows for a node's unconnected inputs, written back as `default:<pinId>`; each explained by its pin's row on the
 * node's documentation page.
 */
function pinDefaultRows(
  document: ParticleGraphDocument,
  node: ParticleGraphNode,
  setProperties: (patch: Record<string, unknown>, mergeKey?: string) => void,
  docs: DocumentationHost | null,
): PropertyRow[] {
  const definition = particleNodeDefinitionFor(node);
  return listUnconnectedParticlePinDefaults(document, node.id).map((entry): PropertyRow => {
    const pin = definition?.inputs.find((input) => input.id === entry.pinId);
    const fallback = pin?.defaultValue
      ? resizeParticleValue(pin.defaultValue, entry.type)
      : undefined;
    const write = (value: number[]) =>
      setProperties(
        { [particlePinDefaultPropertyKey(entry.pinId)]: clampParticlePinValue(value, entry) },
        particleGraphFieldMergeKey(node.id, entry.pinId),
      );
    const [x = 0, y = 0, z = 0, w = 1] = entry.value;
    const base = {
      id: entry.pinId,
      // The unit follows the value, never the label: "Angle (Degrees)" reads "Angle … °".
      label: entry.name.replace(/ \((Radians|Degrees)\)$/, ""),
      unit: entry.unit,
      description: docs?.pinDescription("particle", node.type, "in", entry.name),
    };
    switch (entry.type) {
      case "float":
        return {
          ...base,
          kind: "number",
          value: x,
          defaultValue: fallback?.[0],
          min: entry.min,
          max: entry.max,
          onChange: (value) => write([value]),
        };
      case "vec2":
        return {
          ...base,
          kind: "vector3",
          axes: ["X", "Y"],
          value: [x, y, 0],
          defaultValue: fallback ? [fallback[0]!, fallback[1]!, 0] : undefined,
          onChange: (value) => write([value[0], value[1]]),
        };
      case "vec3":
        return {
          ...base,
          kind: "vector3",
          value: [x, y, z],
          defaultValue: fallback ? [fallback[0]!, fallback[1]!, fallback[2]!] : undefined,
          onChange: (value) => write([value[0], value[1], value[2]]),
        };
      case "color":
        return {
          ...base,
          kind: "color4",
          value: [x, y, z, w],
          defaultValue: fallback
            ? [fallback[0]!, fallback[1]!, fallback[2]!, fallback[3]!]
            : undefined,
          onChange: (value) => write([...value]),
        };
    }
  });
}

function numbersOf(value: unknown, type: ParticleNumericType): number[] {
  return resizeParticleValue(Array.isArray(value) ? value : undefined, type);
}

/** Value, Random, Condition, Shape and Align Angle properties that are not pins. */
function nodePropertyRows(
  node: ParticleGraphNode,
  setProperties: (patch: Record<string, unknown>, mergeKey?: string) => void,
  replaceNode: (node: ParticleGraphNode) => void,
): PropertyRow[] {
  const rows: PropertyRow[] = [];
  const field = (name: string) => particleGraphFieldMergeKey(node.id, name);
  const valueType = particleNodeValueType(node.type, node.properties);
  // A Parameter node takes its parameter's type; Details picks the parameter instead.
  if (valueType && node.type !== "input.parameter") {
    rows.push({
      id: "valueType",
      kind: "enum",
      label: "Value Type",
      value: valueType,
      options: PARTICLE_VALUE_TYPE_OPTIONS.map((option) => ({
        value: option.id,
        label: option.label,
      })),
      onChange: (next) =>
        replaceNode(setParticleNodeValueType(node, next as ParticleNumericType)),
    });
  }
  const angleUnit = particleNodeAngleUnit(node.type, node.properties);
  if (angleUnit) {
    rows.push({
      id: "angleUnit",
      kind: "enum",
      label: "Angle Unit",
      value: angleUnit,
      description: "Switching converts the Angle input's value.",
      options: PARTICLE_ANGLE_UNIT_OPTIONS.map((option) => ({
        value: option.id,
        label: option.label,
      })),
      onChange: (next) => replaceNode(setParticleNodeAngleUnit(node, next as ParticleAngleUnit)),
    });
  }
  switch (node.type) {
    case "random.range": {
      const lock = node.properties.lock === "everyRead" ? "everyRead" : "perParticle";
      rows.push({
        id: "lock",
        kind: "enum",
        label: "Lock Mode",
        value: lock,
        description:
          lock === "everyRead"
            ? "Rolls a new value every time the value is read."
            : "One roll per particle: fixed in Create Particle inputs, re-rolled every frame in Update inputs.",
        options: PARTICLE_RANDOM_LOCKS.map((option) => ({
          value: option.id,
          label: option.label,
        })),
        onChange: (next) => setProperties({ lock: next }),
      });
      break;
    }
    case "logic.condition":
      rows.push(
        {
          id: "test",
          kind: "enum",
          label: "Test",
          value: String(node.properties.test ?? "lessThan"),
          options: PARTICLE_CONDITION_TESTS.map((option) => ({
            value: option.id,
            label: option.label,
          })),
          onChange: (test) => setProperties({ test }),
        },
        {
          id: "epsilon",
          kind: "number",
          label: "Epsilon",
          value: Number(node.properties.epsilon ?? 0),
          min: 0,
          onChange: (epsilon) => setProperties({ epsilon }, field("epsilon")),
        },
      );
      break;
    case "trigger.spawn": {
      const spawn = particleSpawnSettings(node.properties);
      rows.push(
        {
          id: "limit",
          kind: "number",
          label: "Limit",
          value: spawn.limit,
          min: PARTICLE_SPAWN_LIMITS.limit.min,
          max: PARTICLE_SPAWN_LIMITS.limit.max,
          precision: 0,
          description: "Spawned emitters of this node playing at once; spawns beyond it are skipped.",
          onChange: (limit) => setProperties({ limit }, field("limit")),
        },
        {
          id: "minInterval",
          kind: "number",
          label: "Min Interval",
          unit: "s",
          value: spawn.minInterval,
          min: PARTICLE_SPAWN_LIMITS.minInterval.min,
          max: PARTICLE_SPAWN_LIMITS.minInterval.max,
          description: "Simulated seconds between two spawns of this node.",
          onChange: (minInterval) => setProperties({ minInterval }, field("minInterval")),
        },
        {
          id: "inheritVelocity",
          kind: "boolean",
          label: "Inherit Velocity",
          value: spawn.inheritVelocity,
          description: "A spawned emitter keeps moving at the particle's velocity when it fired.",
          onChange: (inheritVelocity) => setProperties({ inheritVelocity }),
        },
      );
      break;
    }
    case "sprite.setup": {
      const sheet = particleSpriteSheetSettings(node.properties);
      const last = sheet.columns * sheet.rows - 1;
      // Each edit stores the normalized sheet, so the cells stay within a resized grid.
      const setSheet = (patch: Record<string, unknown>, name: string) =>
        setProperties({ ...particleSpriteSheetSettings({ ...sheet, ...patch }) }, field(name));
      rows.push(
        {
          id: "columns",
          kind: "number",
          label: "Columns",
          value: sheet.columns,
          min: PARTICLE_SPRITE_SHEET_LIMITS.columns.min,
          max: PARTICLE_SPRITE_SHEET_LIMITS.columns.max,
          precision: 0,
          onChange: (columns) => setSheet({ columns }, "columns"),
        },
        {
          id: "rows",
          kind: "number",
          label: "Rows",
          value: sheet.rows,
          min: PARTICLE_SPRITE_SHEET_LIMITS.rows.min,
          max: PARTICLE_SPRITE_SHEET_LIMITS.rows.max,
          precision: 0,
          onChange: (rows) => setSheet({ rows }, "rows"),
        },
        {
          id: "startCell",
          kind: "number",
          label: "Start Cell",
          value: sheet.startCell,
          min: 0,
          max: last,
          precision: 0,
          description: "Cells are numbered from 0 at the top left, left to right, then row by row downwards.",
          onChange: (startCell) => setSheet({ startCell }, "startCell"),
        },
        {
          id: "endCell",
          kind: "number",
          label: "End Cell",
          value: sheet.endCell,
          min: sheet.startCell,
          max: last,
          precision: 0,
          onChange: (endCell) => setSheet({ endCell }, "endCell"),
        },
        {
          id: "framesPerSecond",
          kind: "number",
          label: "Frames per Second",
          value: sheet.framesPerSecond,
          min: PARTICLE_SPRITE_SHEET_LIMITS.framesPerSecond.min,
          max: PARTICLE_SPRITE_SHEET_LIMITS.framesPerSecond.max,
          description: "How fast Animate Sprite Sheet steps through the cells, over each particle's age. 0 holds the first cell.",
          onChange: (framesPerSecond) => setSheet({ framesPerSecond }, "framesPerSecond"),
        },
        {
          id: "loop",
          kind: "boolean",
          label: "Loop",
          value: sheet.loop,
          description: "After End Cell, Animate Sprite Sheet starts again at Start Cell. Off, it stays on End Cell.",
          onChange: (loop) => setSheet({ loop }, "loop"),
        },
        {
          id: "randomStartCell",
          kind: "boolean",
          label: "Random Start Cell",
          value: sheet.randomStartCell,
          description: "Each particle is born on a random cell from Start Cell to End Cell.",
          onChange: (randomStartCell) => setSheet({ randomStartCell }, "randomStartCell"),
        },
      );
      break;
    }
    case "shape.mesh":
      rows.push(
        {
          id: "source",
          kind: "enum",
          label: "Source",
          value: node.properties.source === "model" ? "model" : "ownerMesh",
          description: node.properties.source === "model"
            ? undefined
            : "The actor's first mesh, in its rest pose. Previews show a sphere.",
          options: PARTICLE_MESH_SHAPE_SOURCES.map((option) => ({ value: option.id, label: option.label })),
          onChange: (source) => setProperties({ source }),
        },
        {
          id: "useMeshNormals",
          kind: "boolean",
          label: "Use Mesh Normals",
          value: node.properties.useMeshNormals !== false,
          description: "Particles move along the surface normal instead of between Direction 1 and Direction 2.",
          onChange: (useMeshNormals) => setProperties({ useMeshNormals }),
        },
        {
          id: "useMeshColor",
          kind: "boolean",
          label: "Use Mesh Color",
          value: node.properties.useMeshColor === true,
          description: "Particles take the mesh's vertex colour, where it has one.",
          onChange: (useMeshColor) => setProperties({ useMeshColor }),
        },
      );
      break;
    case "utility.localVariable": {
      const scope = node.properties.scope === "loop" ? "loop" : "particle";
      rows.push({
        id: "scope",
        kind: "enum",
        label: "Scope",
        value: scope,
        description: scope === "loop"
          ? "One value per frame, shared by every particle."
          : "One value per particle, read the first time and kept for its whole life.",
        options: PARTICLE_LOCAL_VARIABLE_SCOPES.map((option) => ({ value: option.id, label: option.label })),
        onChange: (next) => setProperties({ scope: next }),
      });
      break;
    }
    case "shape.sphere":
      rows.push({
        id: "hemisphere",
        kind: "boolean",
        label: "Hemispheric",
        value: node.properties.hemisphere === true,
        onChange: (hemisphere) => setProperties({ hemisphere }),
      });
      break;
    case "shape.cone":
      rows.push({
        id: "emitFromSpawnPointOnly",
        kind: "boolean",
        label: "Emit From Spawn Point Only",
        value: node.properties.emitFromSpawnPointOnly === true,
        onChange: (emitFromSpawnPointOnly) => setProperties({ emitFromSpawnPointOnly }),
      });
      break;
    case "force.gravity":
      rows.push({
        id: "localGravity",
        kind: "boolean",
        label: "Local Gravity",
        description: "In a Local Space Particle System, gravity turns with the actor instead of falling down the world.",
        value: node.properties.local === true,
        onChange: (local) => setProperties({ local }),
      });
      break;
    case "update.alignAngle":
      rows.push({
        id: "alignment",
        kind: "number",
        label: "Alignment",
        unit: "°",
        value: Number(node.properties.alignment ?? PARTICLE_ALIGN_ANGLE_DEFAULT_DEGREES),
        onChange: (alignment) => setProperties({ alignment }, field("alignment")),
      });
      break;
    case "const.float":
      rows.push({
        id: "value",
        kind: "number",
        label: "Value",
        value: numbersOf(node.properties.value, "float")[0]!,
        onChange: (value) => setProperties({ value: [value] }, field("value")),
      });
      break;
    case "const.vec2": {
      const [x, y] = numbersOf(node.properties.value, "vec2");
      rows.push({
        id: "value",
        kind: "vector3",
        label: "Value",
        axes: ["X", "Y"],
        value: [x!, y!, 0],
        onChange: (value) => setProperties({ value: [value[0], value[1]] }, field("value")),
      });
      break;
    }
    case "const.vec3": {
      const [x, y, z] = numbersOf(node.properties.value, "vec3");
      rows.push({
        id: "value",
        kind: "vector3",
        label: "Value",
        value: [x!, y!, z!],
        onChange: (value) =>
          setProperties({ value: [value[0], value[1], value[2]] }, field("value")),
      });
      break;
    }
    case "const.color": {
      const [r, g, b, a] = numbersOf(node.properties.value, "color");
      rows.push({
        id: "value",
        kind: "color4",
        label: "Value",
        value: [r!, g!, b!, a!],
        onChange: (value) => setProperties({ value: [...value] }, field("value")),
      });
      break;
    }
  }
  return rows;
}

/** Kit curve and gradient editors keep their end keys at 0 and 1. */
function stopTime(stops: readonly ParticleGradientStop[], index: number): number {
  if (index === 0) return 0;
  if (index === stops.length - 1) return 1;
  return stops[index]!.position;
}

/** Gradient node stops: Color → GradientField, Float → CurveField, vectors → a stop list. */
function GradientStopsEditor({
  node,
  setProperties,
}: {
  node: ParticleGraphNode;
  setProperties: (patch: Record<string, unknown>, mergeKey?: string) => void;
}) {
  const valueType = particleNodeValueType(node.type, node.properties) ?? "color";
  const stops = particleGradientStops(node.properties.stops, valueType);
  const commitStops = (next: ParticleGradientStop[], mergeKey?: string) =>
    setProperties({ stops: next }, mergeKey);
  const continuous = particleGraphFieldMergeKey(node.id, "stops");
  if (valueType === "color") {
    return (
      <PropertyGrid
        rows={[
          {
            id: "stops",
            kind: "gradient",
            label: "Stops",
            value: stops.map((stop, index) => {
              const [r = 1, g = 1, b = 1, a = 1] = stop.value;
              return { t: stopTime(stops, index), color: [r, g, b, a] };
            }),
            minStops: PARTICLE_CURVE_MIN_KEYS,
            maxStops: PARTICLE_CURVE_MAX_KEYS,
            defaultExpanded: true,
            onChange: (next) =>
              commitStops(
                next.map((stop) => ({ position: stop.t, value: [...stop.color] })),
                continuous,
              ),
          },
        ]}
      />
    );
  }
  if (valueType === "float") {
    return (
      <PropertyGrid
        rows={[
          {
            id: "stops",
            kind: "curve",
            label: "Stops",
            value: stops.map((stop, index) => ({
              t: stopTime(stops, index),
              value: stop.value[0] ?? 0,
            })),
            axisLabels: { start: "0", end: "1" },
            minKeys: PARTICLE_CURVE_MIN_KEYS,
            maxKeys: PARTICLE_CURVE_MAX_KEYS,
            defaultExpanded: true,
            onChange: (next) =>
              commitStops(
                next.map((key) => ({ position: key.t, value: [key.value] })),
                continuous,
              ),
          },
        ]}
      />
    );
  }
  const axes = valueType === "vec2" ? ["X", "Y"] : ["X", "Y", "Z"];
  return (
    <div className="p-2">
      <EntryListEditor<ParticleGradientStop>
        title="Stops"
        items={stops}
        minItems={PARTICLE_CURVE_MIN_KEYS}
        maxItems={PARTICLE_CURVE_MAX_KEYS}
        addLabel="Add Stop"
        countNoun={{ one: "stop", other: "stops" }}
        onCreate={() => ({ position: 0.5, value: resizeParticleValue([0], valueType) })}
        onChange={(next) => commitStops(next)}
        renderItemHeader={({ index }) => (
          <span className="px-1 text-xs font-medium text-muted-foreground">
            {`Stop ${index + 1}`}
          </span>
        )}
        renderItem={({ item, index }) => {
          const replace = (stop: ParticleGradientStop, name: string) =>
            commitStops(
              stops.map((entry, at) => (at === index ? stop : entry)),
              particleGraphFieldMergeKey(node.id, `stops.${index}.${name}`),
            );
          const [x = 0, y = 0, z = 0] = item.value;
          return (
            <PropertyGrid
              density="compact"
              rows={[
                {
                  id: `stop-${index}-position`,
                  kind: "number",
                  label: "Position",
                  value: item.position,
                  min: 0,
                  max: 1,
                  // Stops list by position, so a stop moves once, where the edit ends, and the field stays on its own.
                  commitOnEnd: true,
                  onChange: (position) => replace({ ...item, position }, "position"),
                },
                {
                  id: `stop-${index}-value`,
                  kind: "vector3",
                  label: "Value",
                  axes,
                  value: [x, y, z],
                  onChange: (value) =>
                    replace(
                      { ...item, value: resizeParticleValue(value, valueType) },
                      "value",
                    ),
                },
              ]}
            />
          );
        }}
        data-testid="particle-graph-gradient-stops"
      />
    </div>
  );
}

/**
 * A Parameter node's rows: its own parameter's **Name**, **Type** and **Default** (each
 * parameter has one node). A taken name gets a `_N` suffix; retyping resizes the default and
 * retypes the node. None while the parameter is missing.
 */
function particleParameterNodeRows(
  edit: DocumentBatch<ParticleGraphDocument>,
  node: ParticleGraphNode,
  multi: boolean,
): PropertyRow[] {
  const parameter = (edit.read().parameters ?? []).find((entry) => entry.id === node.properties.parameterId);
  if (!parameter) return [];
  const update = (next: typeof parameter, mergeKey?: string) =>
    edit.write(withParticleParameter(edit.read(), next), mergeKey);
  return [
    // A parameter's name is its own, so a multi-selection never sets one name on several.
    ...(multi ? [] : [{
      id: "parameterName",
      kind: "text" as const,
      label: "Name",
      value: parameter.name,
      onChange: () => undefined,
      onCommit: (text: string) => {
        const name = normalizeParticleParameterName(text);
        if (name && name !== parameter.name) update({ ...parameter, name });
      },
    }]),
    {
      id: "parameterType",
      kind: "enum",
      label: "Type",
      value: parameter.type,
      options: PARTICLE_VALUE_TYPE_OPTIONS.map((option) => ({ value: option.id, label: option.label })),
      onChange: (type) => update({ ...parameter, type: type as ParticleNumericType }),
    },
    particleParameterValueRow({
      id: "parameterDefault",
      label: "Default",
      type: parameter.type,
      value: parameter.defaultValue,
      onChange: (defaultValue) =>
        update({ ...parameter, defaultValue }, particleGraphFieldMergeKey(node.id, "parameterDefault")),
    }),
  ];
}

/** Header, pin defaults and properties of one selected node. */
function setParticleNodeProperties(
  edit: DocumentBatch<ParticleGraphDocument>,
  nodeId: string,
  patch: Record<string, unknown>,
  mergeKey?: string,
) {
  const document = edit.read();
  const node = document.nodes.find((entry) => entry.id === nodeId);
  if (!node) return;
  edit.write(withNode(document, { ...node, properties: { ...node.properties, ...patch } }), mergeKey);
}

/**
 * A node's Details rows: its parameter, properties, unconnected inputs and
 * asset rows. Callbacks read and write through `edit`, so a multi-selection's
 * batch applies every node's change to one document.
 */
function particleNodeRows(
  edit: DocumentBatch<ParticleGraphDocument>,
  node: ParticleGraphNode,
  assetRow: ParticleNodeAssetRow,
  docs: DocumentationHost | null,
  multi = false,
): PropertyRow[] {
  const setProperties: SetProperties = (patch, mergeKey) =>
    setParticleNodeProperties(edit, node.id, patch, mergeKey);
  const replaceNode = (next: ParticleGraphNode) => edit.write(withNode(edit.read(), next));
  const rows = [
    ...(node.type === PARTICLE_PARAMETER_NODE_TYPE ? particleParameterNodeRows(edit, node, multi) : []),
    ...nodePropertyRows(node, setProperties, replaceNode),
    ...pinDefaultRows(edit.read(), node, setProperties, docs),
  ];
  if (node.type === "trigger.spawn") {
    rows.unshift(assetRow(node, setProperties, { property: "emitterGuid", label: "Emitter", assetTypes: ["ParticleEmitter", "ParticleGraph"], placeholder: "No Emitter",
      description: "The Particle Emitter or Particle Graph played at the particle. It runs one Duration, then its particles fade out." }));
  }
  if (node.type === "update.noise") {
    rows.unshift(assetRow(node, setProperties, { property: "textureGuid", label: "Texture", assetTypes: ["Texture"], placeholder: "Built-In Noise",
      description: typeof node.properties.textureGuid === "string"
        ? "Its red channel sets the push; each particle reads it at its own random point."
        : "Without a Texture the built-in noise is used." }));
  }
  if (node.type === "shape.mesh" && node.properties.source === "model") {
    rows.splice(rows.findIndex((row) => row.id === "source") + 1, 0, assetRow(node, setProperties, { property: "modelGuid", label: "Model",
      assetTypes: ["Model"], placeholder: "No Model",
      description: "Particles spawn on the Model's triangles, placed at the emitter." }));
  }
  return rows;
}

function ParticleNodeDetails({
  document,
  node,
  onChange,
}: {
  document: ParticleGraphDocument;
  node: ParticleGraphNode;
  onChange: Commit;
}) {
  const definition = particleNodeDefinitionFor(node);
  const edit = documentBatch(document, onChange);
  const setProperties: SetProperties = (patch, mergeKey) =>
    setParticleNodeProperties(edit, node.id, patch, mergeKey);
  const assets = useParticleNodeAssetPicker((property, guid) => setProperties({ [property]: guid }));
  const docs = useDocumentation();
  if (!definition) {
    return (
      <ModuleStack data-testid="particle-graph-node-details">
        <ModuleStage
          id="node"
          title={PARTICLE_UNSUPPORTED_V1_TYPES[node.type] ?? node.type}
        >
          <p className="px-2 py-1 text-xs text-muted-foreground">
            This node is not available in Particle Graphs. Remove it to build the graph.
          </p>
        </ModuleStage>
      </ModuleStack>
    );
  }
  const parameterMissing = node.type === PARTICLE_PARAMETER_NODE_TYPE &&
    !(document.parameters ?? []).some((entry) => entry.id === node.properties.parameterId);
  const rows = particleNodeRows(edit, node, assets.row, docs);
  return (
    <ModuleStack data-testid="particle-graph-node-details">
      <ModuleStage
        id="node"
        title={definition.title}
        hint={docs?.nodeSummary("particle", node.type)}
      >
        {parameterMissing ? (
          <p className="px-2 py-1 text-xs text-destructive" data-testid="particle-parameter-missing">
            Its parameter is missing. Convert the node to a Constant or delete it.
          </p>
        ) : null}
        {rows.length > 0 ? <NodeDocumentation graph="particle" nodeIds={[node.type]}><PropertyGrid rows={rows} /></NodeDocumentation> : null}
        {node.type === PARTICLE_GLOBAL_PARAMETER_NODE_TYPE ? (
          <GlobalParameterNodePicker
            collectionGuid={typeof node.properties.collectionGuid === "string" ? node.properties.collectionGuid : ""}
            parameterId={typeof node.properties.parameterId === "string" ? node.properties.parameterId : ""}
            onChange={(collectionGuid, parameter) => onChange(selectParticleGlobalParameter(document, node.id, collectionGuid, parameter))}
            testId="particle-global-parameter"
          />
        ) : null}
        {assets.picker}
        {node.type === "trigger.spawn" ? (
          <div className="flex flex-wrap items-center gap-1 px-2 py-1" data-testid="particle-spawn-presets">
            <span className="text-xs text-muted-foreground">Condition</span>
            {PARTICLE_SPAWN_PRESETS.map((preset) => (
              <EditButton key={preset.id} type="button" variant="outline" size="xs" title={preset.description}
                data-testid={`particle-spawn-preset-${preset.id}`}
                onClick={() => onChange(withParticleSpawnPreset(document, node.id, preset.id))}>
                {preset.label}
              </EditButton>
            ))}
          </div>
        ) : null}
        {node.type === "gradient.sample" ? (
          <GradientStopsEditor node={node} setProperties={setProperties} />
        ) : null}
      </ModuleStage>
    </ModuleStack>
  );
}

/** Several selected nodes: the rows every one has under the same name and type. */
function ParticleNodesDetails({
  document,
  nodes,
  onChange,
}: {
  document: ParticleGraphDocument;
  nodes: readonly ParticleGraphNode[];
  onChange: Commit;
}) {
  const edit = documentBatch(document, onChange);
  // A picked asset goes to every selected node through the shared row.
  const rowsRef = useRef<PropertyRow[]>([]);
  const assets = useParticleNodeAssetPicker((property, guid) => {
    const row = rowsRef.current.find((entry) => entry.id === property);
    if (row?.kind === "asset") row.onChange(guid);
  });
  const docs = useDocumentation();
  const definitions = nodes.map((node) => particleNodeDefinitionFor(node));
  const rows = mergePropertyRows(
    nodes.map((node, index) => (definitions[index] ? particleNodeRows(edit, node, assets.row, docs, true) : [])),
    { batch: edit.batch },
  );
  rowsRef.current = rows;
  return (
    <ModuleStack data-testid="particle-graph-node-details">
      <ModuleStage
        id="node"
        title={`${nodes.length} Nodes`}
      >
        {rows.length > 0 ? <NodeDocumentation graph="particle" nodeIds={nodes.map((node) => node.type)}><PropertyGrid rows={rows} /></NodeDocumentation> : null}
        {assets.picker}
      </ModuleStage>
    </ModuleStack>
  );
}

type ParticleNodeAssetType = "Texture" | "Model" | "ParticleEmitter" | "ParticleGraph";

type ParticleNodeAssetRow = (
  node: ParticleGraphNode,
  setProperties: SetProperties,
  spec: { property: string; label: string; assetTypes: readonly ParticleNodeAssetType[]; placeholder: string; description: string },
) => PropertyRow;

/** Rows for a node's asset properties (Noise **Texture**, Mesh Shape **Model**) and their shared picker, which hands its pick to `pick`; None clears one. */
function useParticleNodeAssetPicker(
  pick: (property: string, guid: string | null) => void,
): {
  row: ParticleNodeAssetRow;
  picker: ReactNode;
} {
  const { assetRegistry } = useRegistryState();
  const [picking, setPicking] = useState<{ property: string; assetTypes: readonly ParticleNodeAssetType[] } | null>(null);
  const assetsOf = (assetTypes: readonly ParticleNodeAssetType[]) => (assetRegistry?.list() ?? [])
    .filter((asset) => (assetTypes as readonly string[]).includes(asset.header.type))
    .map((asset) => ({ guid: asset.header.guid, name: asset.header.name, type: asset.header.type, path: asset.path }));
  return {
    row: (node, setProperties, { property, label, assetTypes, placeholder, description }) => {
      const guid = typeof node.properties[property] === "string" ? (node.properties[property] as string) : null;
      const selected = guid ? assetsOf(assetTypes).find((asset) => asset.guid === guid) : undefined;
      return {
        id: property,
        kind: "asset",
        label,
        value: guid,
        placeholder,
        description,
        onPick: () => setPicking({ property, assetTypes }),
        onChange: (next) => setProperties({ [property]: next }),
        ...assetRowIdentity(selected ? { name: selected.name, type: selected.type } : undefined),
      };
    },
    picker: picking ? (
      <AssetPicker
        open
        onOpenChange={(open) => { if (!open) setPicking(null); }}
        assets={assetsOf(picking.assetTypes)}
        allowedTypes={[...picking.assetTypes]}
        allowNone
        onPick={(next) => {
          pick(picking.property, next);
          setPicking(null);
        }}
        data-testid={`particle-node-${picking.property}-picker`}
      />
    ) : null,
  };
}

/** Material and emitter settings; the Emitter Output shows the same rows. */
function ParticleGraphSettingsDetails({
  document,
  onChange,
}: {
  document: ParticleGraphDocument;
  onChange: Commit;
}) {
  const { assetRegistry } = useRegistryState();
  const docs = useDocumentation();
  const [picking, setPicking] = useState(false);
  const { settings, materialGuid } = document;
  const output = document.nodes.find((node) => node.type === PARTICLE_OUTPUT_NODE_TYPE);
  const anchor = output?.id ?? PARTICLE_OUTPUT_NODE_TYPE;
  const material = materialGuid ? assetRegistry?.getByGuid(materialGuid) : undefined;
  const defaults = createDefaultParticleGraphSettings();

  /** `field` names the undo merge key of a continuous edit; discrete edits omit it. */
  const edit = (patch: Record<string, unknown>, field?: string) =>
    onChange(
      { ...document, settings: normalizeParticleGraphSettings({ ...settings, ...patch }) },
      field ? particleGraphFieldMergeKey(anchor, field) : undefined,
    );
  const setOutputProperties = (patch: Record<string, unknown>, mergeKey?: string) => {
    if (!output) return;
    onChange(
      withNode(document, { ...output, properties: { ...output.properties, ...patch } }),
      mergeKey,
    );
  };

  const rows: PropertyRow[] = [
    {
      id: "material",
      kind: "asset",
      label: "Material",
      value: materialGuid,
      placeholder: "No Material",
      status: materialGuid ? undefined : "Choose a Material with the Particle domain.",
      onPick: () => setPicking(true),
      onChange: (guid) => onChange({ ...document, materialGuid: guid }),
      ...assetRowIdentity(
        material ? { name: material.header.name, type: material.header.type } : undefined,
      ),
    },
    {
      id: "capacity",
      kind: "number",
      label: "Capacity",
      value: settings.capacity,
      defaultValue: PARTICLE_CAPACITY_DEFAULT,
      min: PARTICLE_GRAPH_LIMITS.capacity.min,
      max: PARTICLE_GRAPH_LIMITS.capacity.max,
      onChange: (capacity) => edit({ capacity }, "capacity"),
    },
    {
      id: "loop",
      kind: "enum",
      label: "Loop",
      value: settings.loop,
      defaultValue: defaults.loop,
      options: [
        { value: "infinite", label: "Infinite" },
        { value: "once", label: "Once" },
      ],
      onChange: (loop) => edit({ loop }),
    },
    {
      id: "duration",
      kind: "number",
      label: "Duration",
      unit: "s",
      description:
        settings.loop === "once"
          ? "How long the emitter spawns before it stops."
          : "Length of one loop.",
      value: settings.duration,
      defaultValue: defaults.duration,
      min: PARTICLE_GRAPH_LIMITS.duration.min,
      max: PARTICLE_GRAPH_LIMITS.duration.max,
      onChange: (duration) => edit({ duration }, "duration"),
    },
    {
      id: "prewarm",
      kind: "number",
      label: "Pre Warm",
      unit: "s",
      disabled: settings.loop === "once",
      description:
        settings.loop === "once" ? "Pre Warm applies to Infinite loops only." : undefined,
      value: settings.prewarm,
      defaultValue: defaults.prewarm,
      min: PARTICLE_GRAPH_LIMITS.prewarm.min,
      max: PARTICLE_GRAPH_LIMITS.prewarm.max,
      onChange: (prewarm) => edit({ prewarm }, "prewarm"),
    },
    {
      id: "blendMode",
      kind: "enum",
      label: "Blend Mode",
      value: settings.blendMode,
      defaultValue: defaults.blendMode,
      options: PARTICLE_BLEND_MODE_IDS.map((mode) => ({
        value: mode,
        label: PARTICLE_BLEND_MODE_LABELS[mode],
      })),
      onChange: (blendMode) => edit({ blendMode }),
    },
    {
      id: "billboard",
      kind: "enum",
      label: "Billboard",
      value: settings.billboard,
      defaultValue: defaults.billboard,
      options: PARTICLE_BILLBOARD_MODE_IDS.map((mode) => ({
        value: mode,
        label: PARTICLE_BILLBOARD_LABELS[mode],
      })),
      onChange: (billboard) => edit({ billboard }),
    },
    // Emit Rate while its pin is unconnected.
    ...(output ? pinDefaultRows(document, output, setOutputProperties, docs) : []),
  ];

  return (
    <>
      <ModuleStack data-testid="particle-graph-settings">
        <ModuleStage
          id="emitter-output"
          title="Emitter Output"
        >
          <PropertyGrid rows={rows} />
        </ModuleStage>
      </ModuleStack>
      <ParticleMaterialPicker
        open={picking}
        onOpenChange={setPicking}
        onPick={(guid) => onChange({ ...document, materialGuid: guid })}
        testId="particle-graph-material-picker"
      />
    </>
  );
}

/**
 * Particle Graph Details: the emitter settings with nothing (or the Emitter
 * Output) selected, the selected node's header, pin defaults and properties,
 * or the rows several selected nodes share.
 */
export function ParticleGraphDetails({
  document,
  selectedNodeIds,
  onChange,
}: {
  document: ParticleGraphDocument;
  selectedNodeIds: readonly string[];
  /** `mergeKey` groups one gesture's edits into one undo entry. */
  onChange: Commit;
}) {
  const nodes = selectedNodeIds.flatMap((id) => document.nodes.find((entry) => entry.id === id) ?? []);
  if (nodes.length > 1) {
    return (
      <ParticleNodesDetails
        key={nodes.map((node) => `${node.id}:${node.type}`).join("|")}
        document={document}
        nodes={nodes}
        onChange={onChange}
      />
    );
  }
  const node = nodes[0];
  if (node && node.type !== PARTICLE_OUTPUT_NODE_TYPE) {
    // Keyed so field drafts and list focus never carry over to another node, or across a conversion.
    return (
      <ParticleNodeDetails key={`${node.id}:${node.type}`} document={document} node={node} onChange={onChange} />
    );
  }
  return <ParticleGraphSettingsDetails document={document} onChange={onChange} />;
}

/**
 * The last valid build keeps playing while the graph has errors; with no
 * earlier build the Preview explains why it is empty.
 */
export function ParticleGraphPreview({
  document,
  previewDocument,
  errorCount,
  onChange,
  onBuildDiagnostics,
  active = true,
}: {
  document: ParticleGraphDocument;
  previewDocument: ParticleGraphDocument | null;
  errorCount: number;
  onChange: Commit;
  /** Whether the preview is on screen; its canvas requests no frames otherwise. */
  active?: boolean;
  /** The running build's service diagnostics and the library that build ran. */
  onBuildDiagnostics?: (
    diagnostics: readonly ParticleGraphBuildDiagnostic[],
    applied: ParticleLibrary,
  ) => void;
}) {
  const [picking, setPicking] = useState(false);
  const spawned = useSpawnPreviewEmitters(previewDocument);
  const library = useMemo(
    () =>
      previewDocument
        ? emitterPreviewLibrary({ kind: "graph", document: previewDocument }, spawned)
        : null,
    [previewDocument, spawned],
  );
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="particle-graph-preview">
      <div className="min-h-0 flex-1">
        {library ? (
          <ParticlePreviewCanvas
            library={library}
            systemGuid={PREVIEW_SYSTEM_GUID}
            testId="particle-graph-preview-canvas"
            onPickMaterial={() => setPicking(true)}
            onDiagnostics={onBuildDiagnostics}
            active={active}
          />
        ) : (
          <ParticlePreviewSurface
            state={{
              status: "empty",
              title: "Graph Has Errors",
              description: "Fix the errors in Compiler Results to preview.",
              testId: "particle-preview-graph-errors",
            }}
            paused={false}
            onPausedChange={() => undefined}
            onRestart={() => undefined}
            loop={false}
            onLoopChange={() => undefined}
            stats={null}
          />
        )}
      </div>
      {library && errorCount > 0 ? (
        <p
          role="status"
          className="shrink-0 px-2 py-1 text-xs text-destructive"
          data-testid="particle-graph-preview-stale"
        >
          {`Graph has ${errorCount} ${errorCount === 1 ? "error" : "errors"}. Preview shows the last valid build.`}
        </p>
      ) : null}
      <ParticleMaterialPicker
        open={picking}
        onOpenChange={setPicking}
        onPick={(materialGuid) => onChange({ ...document, materialGuid })}
        testId="particle-preview-material-picker"
      />
    </div>
  );
}

/** Where a Particle Graph diagnostic points: the graph, the node as its header names it and the pin. */
function particleDiagnosticLocation(row: ShownGraphRow, document: ParticleGraphDocument): string | undefined {
  const node = row.nodeId ? document.nodes.find((entry) => entry.id === row.nodeId) : undefined;
  if (!node) return diagnosticLocation(document.name);
  const definition = particleNodeDefinitionFor(node);
  const pin = row.pinId
    ? [...(definition?.inputs ?? []), ...(definition?.outputs ?? [])].find((entry) => entry.id === row.pinId)?.name ?? humanizePropertyLabel(row.pinId)
    : undefined;
  return diagnosticLocation(document.name, definition?.title ?? humanizePropertyLabel(node.type), pin);
}

function diagnosticDetails(row: ShownGraphRow, document: ParticleGraphDocument): string {
  return diagnosticRowDetails({ severity: row.severity, code: row.code, message: row.message, location: particleDiagnosticLocation(row, document) });
}

function sameDiagnostic(a: ShownGraphRow, b: ShownGraphRow): boolean {
  return (
    a.code === b.code &&
    a.message === b.message &&
    a.nodeId === b.nodeId &&
    a.pinId === b.pinId
  );
}

/**
 * Validation and build diagnostics. Tapping a row focuses its node; a
 * double-tap or **Open** also brings the graph window forward (`onReveal`).
 */
function ParticleGraphCompilerResults({
  document,
  rows,
  onFocusNode,
  onReveal,
}: {
  document: ParticleGraphDocument;
  rows: readonly ShownGraphRow[];
  onFocusNode: (nodeId: string) => void;
  onReveal: (open: boolean) => void;
}) {
  const twoLineRowHeight = useTwoLineRowHeight();
  const [selectedRow, setSelectedRow] = useState<ShownGraphRow | null>(null);
  const selected =
    selectedRow && rows.some((row) => sameDiagnostic(row, selectedRow)) ? selectedRow : null;
  const choose = (row: ShownGraphRow, open: boolean) => {
    setSelectedRow(row);
    if (row.nodeId) onFocusNode(row.nodeId);
    onReveal(open);
  };
  return (
    <>
      {rows.length === 0 ? (
        <Empty>
          <EmptyTitle>No Issues</EmptyTitle>
          <EmptyDescription>This Particle Graph builds cleanly.</EmptyDescription>
        </Empty>
      ) : (
        <ScrollArea className="min-h-0 flex-1 py-1">
          <WindowedList itemCount={rows.length} rowHeight={twoLineRowHeight}>
            {(index) => {
              const row = rows[index]!;
              return (
                <DiagnosticResultRow
                  severity={row.severity}
                  message={row.message}
                  code={row.code}
                  selected={selected !== null && sameDiagnostic(row, selected)}
                  onSelect={() => choose(row, false)}
                  onOpen={() => choose(row, true)}
                  location={particleDiagnosticLocation(row, document)}
                  details={diagnosticDetails(row, document)}
                  testId={`particle-graph-diagnostic-${row.code}`}
                />
              );
            }}
          </WindowedList>
        </ScrollArea>
      )}
      {selected ? (
        <MessageDetails
          title="Diagnostic Details"
          message={diagnosticDetails(selected, document)}
          onClose={() => setSelectedRow(null)}
        />
      ) : null}
    </>
  );
}

/** The parameter a Parameter node reads, which its header title names. */
function renamedParameterOf(document: ParticleGraphDocument, nodeId: string) {
  const node = document.nodes.find((entry) => entry.id === nodeId);
  if (node?.type !== PARTICLE_PARAMETER_NODE_TYPE) return undefined;
  return (document.parameters ?? []).find((entry) => entry.id === node.properties.parameterId);
}

function ParticleGraphCanvas() {
  const readOnly = useEditorReadOnly();
  const editing = useParticleGraphEditing();
  const { document, commit, documentId, setSelectedNodeIds } = editing;
  const clipboard = useEditorSessionState().graphClipboard("particle");
  const { sessionViewport, onSessionViewportChange } = useGraphSessionViewport(documentId);
  const globalParameters = useGlobalParameterCatalog();
  const initialGraph = useMemo(
    () => hydrateParticleGraphForEditor(particleGraphToSerialized(document), document.parameters, globalParameters),
    [document, globalParameters],
  );
  // Connection vetoes read the graph as it is when the wire is dropped.
  const graphRef = useRef(initialGraph);
  graphRef.current = initialGraph;
  const canConnect = useCallback(
    (connection: { source: string; target: string; sourceHandle: string; targetHandle: string }) =>
      particleConnectionIsAllowed(graphRef.current, connection),
    [],
  );
  const paletteNodes = useMemo(() => particlePaletteNodes(), []);
  // Double-click or double-tap on a wire splits it with this knot.
  const reroute = useMemo(() => {
    const paletteNode = paletteNodes.find((entry) => entry.id === PARTICLE_REROUTE_NODE_TYPE);
    return paletteNode ? { paletteNode } : undefined;
  }, [paletteNodes]);
  // Menu actions read the document as it is when picked.
  const documentRef = useRef(document);
  documentRef.current = document;
  // A Parameter node's header title renames its parameter in place; nothing else here has a name of its own.
  const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null);
  const renamedParameter = useCallback((nodeId: string) => renamedParameterOf(documentRef.current, nodeId), []);
  const startRename = useCallback((nodeId: string) => {
    if (renamedParameter(nodeId)) setRenamingNodeId(nodeId);
  }, [renamedParameter]);
  const cancelRename = useCallback(() => setRenamingNodeId(null), []);
  const commitRename = useCallback((nodeId: string, text: string) => {
    setRenamingNodeId(null);
    const parameter = renamedParameter(nodeId);
    const name = normalizeParticleParameterName(text);
    // A taken name gets a `_N` suffix, as in the Inspector's Name row.
    if (parameter && name && name !== parameter.name) {
      commit(withParticleParameter(documentRef.current, { ...parameter, name }));
    }
  }, [commit, renamedParameter]);
  // The field closes when its node, or the node's parameter, is gone (Undo, a delete, a conversion).
  const activeRenameId = renamingNodeId && renamedParameterOf(document, renamingNodeId) ? renamingNodeId : null;
  // Forgotten too, so an Undo that brings the node back does not reopen the field.
  if (renamingNodeId && !activeRenameId) setRenamingNodeId(null);
  const contextMenuItemsForNode = useCallback(
    (nodeId: string): NestedMenuItem[] => {
      const node = documentRef.current.nodes.find((entry) => entry.id === nodeId);
      if (node && particleConstantValueType(node.type)) {
        return [{
          id: "convert-to-parameter",
          disabled: readOnly,
          label: "Convert to Parameter",
          testId: "particle-graph-convert-to-parameter",
          onSelect: () => {
            const next = convertParticleConstantToParameter(documentRef.current, nodeId, newParticleParameterId);
            if (next) commit(next);
          },
        }];
      }
      if (node?.type === PARTICLE_PARAMETER_NODE_TYPE) {
        return [...(renamedParameter(nodeId) ? [{
          id: "rename",
          disabled: readOnly,
          label: "Rename",
          testId: "particle-graph-rename",
          onSelect: () => startRename(nodeId),
        }] : []), {
          id: "convert-to-constant",
          disabled: readOnly,
          label: "Convert to Constant",
          testId: "particle-graph-convert-to-constant",
          onSelect: () => {
            const next = convertParticleParameterToConstant(documentRef.current, nodeId);
            if (next) commit(next);
          },
        }];
      }
      return [];
    },
    [commit, readOnly, renamedParameter, startRename],
  );
  // Pin ids stay on the rows so the canvas rings the offending pin.
  const diagnostics = useMemo<GraphDiagnostic[]>(
    () =>
      editing.diagnostics.map((row) => ({
        nodeId: row.nodeId,
        pinId: row.pinId,
        severity: row.severity,
        message: row.message,
      })),
    [editing.diagnostics],
  );
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="particle-graph-editor">
      <GraphEditor
        initialGraph={initialGraph}
        diagnostics={diagnostics}
        paletteNodes={paletteNodes}
        reroute={reroute}
        documentation={PARTICLE_GRAPH_DOCUMENTATION}
        pinCompatibility={particlePinsAreCompatible}
        addNodeHistoryScope="particle"
        clipboard={clipboard}
        canConnect={canConnect}
        sessionViewport={sessionViewport}
        onSessionViewportChange={onSessionViewportChange}
        onSelectionChange={setSelectedNodeIds}
        focusedNodeId={editing.focusedNodeId ?? undefined}
        focusRequest={editing.focusRequest}
        commitPositionsOnDragEnd
        contextMenuItemsForNode={contextMenuItemsForNode}
        renamingNodeId={activeRenameId}
        onNodeTitleDoubleClick={startRename}
        onNodeRenameCommit={commitRename}
        onNodeRenameCancel={cancelRename}
        onChange={(next, meta) =>
          commit(
            // New Parameter entries declare their parameter; pasted nodes bring theirs back.
            reconcileParticleParameters(document, serializedToParticleGraph(next, document), {
              newId: newParticleParameterId,
              snapshots: particleParameterSnapshots(next),
            }),
            meta?.kind === "position" && meta.transactionId
              ? `particle-graph-node-move:${meta.transactionId}`
              : undefined,
          )
        }
      />
    </div>
  );
}

export function ParticleGraphCanvasPanel(_props: IDockviewPanelProps) {
  void _props;
  return (
    <PanelFrame className="flex-1" data-testid="particle-graph-canvas-panel">
      <ParticleGraphCanvas />
    </PanelFrame>
  );
}

export function ParticleGraphPreviewPanel(props: IDockviewPanelProps) {
  const active = usePreviewLoopActive(props.api);
  const editing = useParticleGraphEditing();
  const { reportBuildDiagnostics } = editing;
  // Tag each report with the build that produced it, so a late report from the
  // previous build never lands on a pending edit.
  const onBuildDiagnostics = useCallback(
    (diagnostics: readonly ParticleGraphBuildDiagnostic[], applied: ParticleLibrary) => {
      const entry = applied.emitters.get(PREVIEW_EMITTER_GUID);
      if (entry) reportBuildDiagnostics(particleLibraryEmitterKey(entry), diagnostics);
    },
    [reportBuildDiagnostics],
  );
  return (
    <PanelFrame className="flex-1" data-testid="particle-graph-preview-panel">
      <ParticleGraphPreview
        document={editing.document}
        previewDocument={editing.previewDocument}
        errorCount={editing.errorCount}
        onChange={editing.commit}
        onBuildDiagnostics={onBuildDiagnostics}
        active={active}
      />
    </PanelFrame>
  );
}

export function ParticleGraphDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const editing = useParticleGraphEditing();
  return (
    <PanelFrame className="flex-1" data-testid="particle-graph-details-panel">
      <ParticleGraphDetails
        document={editing.document}
        selectedNodeIds={editing.selectedNodeIds}
        onChange={editing.commit}
      />
    </PanelFrame>
  );
}

export function ParticleGraphCompilerResultsPanel(props: IDockviewPanelProps) {
  const editing = useParticleGraphEditing();
  const revealGraph = useRevealResultWindow(props, primaryDockPanel("particle-graph"));
  const rows = editing.diagnostics;
  useResultsDrawer(props, rows.length === 0, useDrawerResults(editing.documentId));
  return (
    <PanelFrame className="flex-1" data-testid="particle-graph-compiler-results">
      <ParticleGraphCompilerResults
        document={editing.document}
        rows={rows}
        onFocusNode={editing.focusNode}
        onReveal={revealGraph}
      />
    </PanelFrame>
  );
}
