import { isAnimGraphDocumentKind } from "@haptic/core";
import type { DockWindowDirection } from "@haptic/core";
import type { SceneMode } from "./scene-document-layout";

export type DockviewDocumentKind =
  | "scene"
  | "scene-layer"
  | "graph"
  | "prefab"
  | "enum"
  | "structure"
  | "data-definition"
  | "data-tree"
  | "float-curve"
  | "vector-curve"
  | "color-curve"
  | "global-parameter-collection"
  | "timeline"
  | "timeline-clip-2d"
  | "timeline-clip-3d"
  | "script-interface"
  | "global-event"
  | "sprite"
  | "sprite-animation"
  | "tileset"
  | "tilemap"
  | "material"
  | "material-function"
  | "material-instance"
  | "plugin-settings"
  | "anim-graph-3d"
  | "anim-graph-2d"
  | "blend-space"
  | "sprite-blend-space"
  | "behaviour-tree"
  | "audio"
  | "save-game"
  | "input-action"
  | "input-axis"
  | "audio-mixer"
  | "audio-channel"
  | "sound-attenuation"
  | "camera-shake"
  | "particle-emitter"
  | "particle-graph"
  | "particle-system"
  | "water"
  | "render-target"
  | "render-target-texture"
  | "model"
  | "skeleton"
  | "animation"
  | "skybox-creator"
  | "trace"
  | "texture"
  | "font"
  | "blackboard"
  | "extension-asset"
  | "extension-graph"
  | "source-control";
export type { DockWindowDirection };

const DOCKVIEW_KINDS = new Set<DockviewDocumentKind>([
  "scene",
  "scene-layer",
  "graph",
  "prefab",
  "enum",
  "structure",
  "data-definition",
  "data-tree",
  "float-curve",
  "vector-curve",
  "color-curve",
  "global-parameter-collection",
  "timeline",
  "timeline-clip-2d",
  "timeline-clip-3d",
  "script-interface",
  "global-event",
  "sprite",
  "sprite-animation",
  "tileset",
  "tilemap",
  "material",
  "material-function",
  "material-instance",
  "plugin-settings",
  "anim-graph-3d",
  "anim-graph-2d",
  "behaviour-tree",
  "audio",
  "save-game",
  "input-action",
  "input-axis",
  "audio-mixer",
  "audio-channel",
  "sound-attenuation",
  "camera-shake",
  "particle-emitter",
  "particle-graph",
  "particle-system",
  "water",
  "render-target",
  "render-target-texture",
  "model",
  "skeleton",
  "animation",
  "blend-space",
  "sprite-blend-space",
  "skybox-creator",
  "trace",
  "texture",
  "font",
  "blackboard",
  "extension-asset",
  "extension-graph",
  "source-control",
]);

export function isDockviewDocumentKind(
  kind: string | undefined,
): kind is DockviewDocumentKind {
  return kind !== undefined && DOCKVIEW_KINDS.has(kind as DockviewDocumentKind);
}

const CLASS_PANEL_TITLE = "Class";
/** Primary Class graph tab; function graphs open as tabs beside it. */
const EVENT_GRAPH_TITLE = "Event Graph";
/** About half the left stack so Class is not a 180px stub under Components. */
const CLASS_PANEL_INITIAL_HEIGHT = 400;
/** About 25% of a typical editor so the Material graph keeps ~75% width. */
const MATERIAL_SIDE_STACK_WIDTH = 360;

export type DockWindowOptions = {
  /** Actor-lineage class documents get Prefab + Components. Default true. */
  actorPrefab?: boolean;
  sceneMode?: SceneMode;
  /** The pinned Source Control document in Integrated mode: Changes beside Locks. */
  sourceControlIntegrated?: boolean;
};

/** Locks lives only in the pinned Source Control document. */
const SOURCE_CONTROL_WINDOWS: DockWindowDefinition[] = [
  { id: "locks", component: "locks", title: "Locks" },
];

/** Integrated mode: Changes, tabbed with History and Locks; the chosen asset's Items (its tree: actors, nodes, groups) and Diff to the right. */
const INTEGRATED_SOURCE_CONTROL_WINDOWS: DockWindowDefinition[] = [
  { id: "changes", component: "changes", title: "Changes" },
  { id: "history", component: "history", title: "History", defaultPosition: { referencePanelId: "changes", direction: "within" } },
  { id: "locks", component: "locks", title: "Locks", defaultPosition: { referencePanelId: "changes", direction: "within" } },
  { id: "diff-actors", component: "diff-actors", title: "Items", defaultPosition: { referencePanelId: "changes", direction: "right", initialWidthRatio: 0.75 } },
  { id: "diff", component: "diff", title: "Diff", defaultPosition: { referencePanelId: "diff-actors", direction: "right", initialWidthRatio: 0.5 } },
];

const DOCK_PRIMARY_PANEL: Record<DockviewDocumentKind, string> = {
  scene: "viewport",
  "scene-layer": "viewport",
  graph: "graph",
  prefab: "prefab-viewport",
  enum: "enum-members",
  structure: "structure-members",
  "data-definition": "data-definition-fields",
  "data-tree": "data-tree-entries",
  "float-curve": "curve-asset-editor",
  "vector-curve": "curve-asset-editor",
  "color-curve": "curve-asset-editor",
  "global-parameter-collection": "global-parameter-collection",
  timeline: "timeline-asset-clips",
  "timeline-clip-2d": "timeline-clip-viewport",
  "timeline-clip-3d": "timeline-clip-viewport",
  "script-interface": "script-interface-preview",
  "global-event": "global-event-graph",
  sprite: "sprite-preview",
  "sprite-animation": "sprite-animation-preview",
  tileset: "tileset-preview",
  tilemap: "tilemap-paint",
  material: "material-graph",
  "material-function": "material-function-graph",
  "material-instance": "material-instance-preview",
  "plugin-settings": "plugin-settings-details",
  "anim-graph-3d": "anim-graph-graph",
  "anim-graph-2d": "anim-graph-graph",
  "behaviour-tree": "behaviour-tree-graph",
  audio: "audio-preview",
  "save-game": "save-game-fields",
  "input-action": "input-bindings",
  "input-axis": "input-bindings",
  "audio-mixer": "audio-mixer",
  "audio-channel": "audio-channel-routing",
  "sound-attenuation": "sound-attenuation-falloff",
  "camera-shake": "camera-shake-preview",
  "particle-emitter": "particle-emitter-preview",
  "particle-graph": "particle-graph-canvas",
  "particle-system": "particle-system-preview",
  water: "water-preview",
  "render-target": "render-target-preview",
  "render-target-texture": "render-target-texture-preview",
  model: "model-preview",
  skeleton: "skeleton-preview",
  animation: "animation-preview",
  "blend-space": "blend-space-grid",
  "sprite-blend-space": "blend-space-grid",
  "skybox-creator": "skybox-creator-preview",
  "extension-asset": "extension-asset-details",
  "extension-graph": "extension-graph-canvas",
  trace: "trace-timeline",
  texture: "texture-preview",
  font: "font-preview",
  blackboard: "blackboard-keys",
  "source-control": "locks",
};

export function primaryDockPanel(
  kind: DockviewDocumentKind,
  options?: DockWindowOptions,
): string {
  if ((kind === "scene" || kind === "scene-layer") && options?.sceneMode === "script") {
    return "graph";
  }
  if (kind === "source-control" && options?.sourceControlIntegrated) return "changes";
  return DOCK_PRIMARY_PANEL[kind];
}

/** The window that lists a document's problems (Compiler Results), or undefined for a kind without one. */
export function resultsDockPanel(kind: DockviewDocumentKind): string | undefined {
  return listDockWindows(kind).find((entry) => entry.title === "Compiler Results")?.id;
}

export interface DockWindowDefaultPosition {
  referencePanelId: string;
  direction: DockWindowDirection;
  initialWidth?: number;
  /** Fraction of the DockView host width (0–1). Wins over `initialWidth`. */
  initialWidthRatio?: number;
  initialHeight?: number;
}

/** DockView host width, or 0 while the dock has not been laid out. */
export function dockLayoutHostWidth(api: { width?: number }): number {
  return typeof api.width === "number" && Number.isFinite(api.width) && api.width > 0
    ? api.width
    : 0;
}

export function resolveDockInitialWidth(
  position: DockWindowDefaultPosition | undefined,
  hostWidth: number,
): number | undefined {
  if (!position) return undefined;
  if (
    typeof position.initialWidthRatio === "number" &&
    Number.isFinite(position.initialWidthRatio)
  ) {
    if (hostWidth <= 0) return undefined;
    return Math.round(hostWidth * position.initialWidthRatio);
  }
  return position.initialWidth;
}

export interface DockWindowDefinition {
  id: string;
  component: string;
  title: string;
  defaultPosition?: DockWindowDefaultPosition;
  /** False leaves the window out of a new document's layout; the Windows menu still opens it. */
  openByDefault?: boolean;
}

/** Lists every node breakpoint of the project; opened from the Windows menu. */
const BREAKPOINTS_WINDOW: DockWindowDefinition = {
  id: "breakpoints",
  component: "breakpoints",
  title: "Breakpoints",
  openByDefault: false,
  defaultPosition: {
    referencePanelId: "compiler-results",
    direction: "within",
  },
};

/** Lists the project's pin and variable watches with the followed object's values; Class documents and Scene and Scene Layer Script mode. */
const WATCHES_WINDOW: DockWindowDefinition = {
  id: "watches",
  component: "watches",
  title: "Watches",
  openByDefault: false,
  defaultPosition: {
    referencePanelId: "compiler-results",
    direction: "within",
  },
};

const LANDSCAPE_WINDOWS: DockWindowDefinition[] = [
  { id: "viewport", component: "viewport", title: "Viewport" },
  { id: "landscape-outliner", component: "landscape-outliner", title: "Landscape Outliner",
    defaultPosition: { referencePanelId: "viewport", direction: "left", initialWidth: 240 } },
  { id: "landscape-settings", component: "landscape-settings", title: "Landscape Settings",
    defaultPosition: { referencePanelId: "viewport", direction: "right", initialWidth: 280 } },
];

const FOLIAGE_WINDOWS: DockWindowDefinition[] = [
  { id: "viewport", component: "viewport", title: "Viewport" },
  { id: "foliage-groups", component: "foliage-groups", title: "Foliage Groups",
    defaultPosition: { referencePanelId: "viewport", direction: "left", initialWidth: 260 } },
  { id: "foliage-settings", component: "foliage-settings", title: "Foliage Settings",
    defaultPosition: { referencePanelId: "viewport", direction: "right", initialWidth: 280 } },
  { id: "foliage-outliner", component: "foliage-outliner", title: "Foliage Outliner",
    defaultPosition: { referencePanelId: "foliage-groups", direction: "below", initialHeight: 240 } },
];

const SCENE_WINDOWS: DockWindowDefinition[] = [
  { id: "viewport", component: "viewport", title: "Viewport" },
  {
    id: "scene-outliner",
    component: "scene-outliner",
    title: "Outliner",
    defaultPosition: {
      referencePanelId: "viewport",
      direction: "left",
      initialWidth: 260,
    },
  },
  {
    id: "scene-assets",
    component: "scene-assets",
    title: "Assets",
    defaultPosition: {
      referencePanelId: "scene-outliner",
      direction: "below",
      initialHeight: 320,
    },
  },
  {
    id: "scene-details",
    component: "scene-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "viewport",
      direction: "right",
      initialWidth: 300,
    },
  },
  {
    id: "output-log",
    component: "output-log",
    title: "Output Log",
    defaultPosition: {
      referencePanelId: "viewport",
      direction: "below",
      initialHeight: 160,
    },
  },
  {
    id: "compiler-results",
    component: "compiler-results",
    title: "Compiler Results",
    defaultPosition: {
      referencePanelId: "output-log",
      direction: "within",
    },
  },
  BREAKPOINTS_WINDOW,
];

/**
 * Scene and Scene Layer Script mode: the SceneScript / SceneLayerScript, laid
 * out like an Object Class (no Prefab or Components).
 */
const SCENE_SCRIPT_WINDOWS: DockWindowDefinition[] = [
  { id: "graph", component: "graph", title: EVENT_GRAPH_TITLE },
  {
    id: "my-class",
    component: "my-class",
    title: "Script",
    defaultPosition: {
      referencePanelId: "graph",
      direction: "left",
      initialWidth: 260,
    },
  },
  {
    id: "inspector",
    component: "inspector",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "graph",
      direction: "right",
      initialWidth: 280,
    },
  },
  {
    id: "compiler-results",
    component: "compiler-results",
    title: "Compiler Results",
    defaultPosition: {
      referencePanelId: "graph",
      direction: "below",
      initialHeight: 160,
    },
  },
  BREAKPOINTS_WINDOW,
  WATCHES_WINDOW,
];

/**
 * Scene and Scene Layer Timeline mode: the Viewport with the Outliner, the
 * document's Timeline Clips and the Timeline below the Viewport. New ids:
 * Trace already has `trace-timeline` and Audio `audio-clips`.
 */
const SCENE_TIMELINE_WINDOWS: DockWindowDefinition[] = [
  { id: "viewport", component: "viewport", title: "Viewport" },
  {
    id: "scene-outliner",
    component: "scene-outliner",
    title: "Outliner",
    defaultPosition: { referencePanelId: "viewport", direction: "left", initialWidth: 250 },
  },
  {
    id: "timeline-clips",
    component: "timeline-clips",
    title: "Clips",
    defaultPosition: { referencePanelId: "scene-outliner", direction: "below", initialHeight: 300 },
  },
  {
    id: "scene-details",
    component: "scene-details",
    title: "Inspector",
    defaultPosition: { referencePanelId: "viewport", direction: "right", initialWidth: 290 },
  },
  {
    id: "scene-timeline",
    component: "scene-timeline",
    title: "Timeline",
    defaultPosition: { referencePanelId: "viewport", direction: "below", initialHeight: 340 },
  },
  {
    id: "output-log",
    component: "output-log",
    title: "Output Log",
    defaultPosition: { referencePanelId: "scene-timeline", direction: "within" },
    openByDefault: false,
  },
  {
    id: "compiler-results",
    component: "compiler-results",
    title: "Compiler Results",
    defaultPosition: { referencePanelId: "scene-timeline", direction: "within" },
    openByDefault: false,
  },
  BREAKPOINTS_WINDOW,
];

const GRAPH_WINDOWS: DockWindowDefinition[] = [
  { id: "graph", component: "graph", title: EVENT_GRAPH_TITLE },
  {
    id: "prefab-viewport",
    component: "prefab-viewport",
    title: "Prefab",
    defaultPosition: {
      referencePanelId: "graph",
      direction: "within",
    },
  },
  {
    id: "actor-prefab",
    component: "actor-prefab",
    title: "Components",
    defaultPosition: {
      referencePanelId: "graph",
      direction: "left",
      initialWidth: 260,
    },
  },
  {
    id: "my-class",
    component: "my-class",
    title: CLASS_PANEL_TITLE,
    defaultPosition: {
      referencePanelId: "actor-prefab",
      direction: "below",
      initialHeight: CLASS_PANEL_INITIAL_HEIGHT,
    },
  },
  {
    id: "inspector",
    component: "inspector",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "graph",
      direction: "right",
      initialWidth: 280,
    },
  },
  {
    id: "compiler-results",
    component: "compiler-results",
    title: "Compiler Results",
    defaultPosition: {
      referencePanelId: "graph",
      direction: "below",
      initialHeight: 160,
    },
  },
  BREAKPOINTS_WINDOW,
  WATCHES_WINDOW,
];

/** Logic-free Prefab documents: no Graph, Class members or Compiler Results. */
const PREFAB_WINDOWS: DockWindowDefinition[] = [
  { id: "prefab-viewport", component: "prefab-viewport", title: "Prefab" },
  {
    id: "actor-prefab",
    component: "actor-prefab",
    title: "Components",
    defaultPosition: {
      referencePanelId: "prefab-viewport",
      direction: "left",
      initialWidth: 260,
    },
  },
  {
    id: "inspector",
    component: "inspector",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "prefab-viewport",
      direction: "right",
      initialWidth: 280,
    },
  },
];

const OBJECT_GRAPH_WINDOWS: DockWindowDefinition[] = [
  { id: "graph", component: "graph", title: EVENT_GRAPH_TITLE },
  {
    id: "my-class",
    component: "my-class",
    title: CLASS_PANEL_TITLE,
    defaultPosition: {
      referencePanelId: "graph",
      direction: "left",
      initialWidth: 260,
    },
  },
  {
    id: "inspector",
    component: "inspector",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "graph",
      direction: "right",
      initialWidth: 280,
    },
  },
  {
    id: "compiler-results",
    component: "compiler-results",
    title: "Compiler Results",
    defaultPosition: {
      referencePanelId: "graph",
      direction: "below",
      initialHeight: 160,
    },
  },
  BREAKPOINTS_WINDOW,
  WATCHES_WINDOW,
];

const ENUM_WINDOWS: DockWindowDefinition[] = [
  { id: "enum-members", component: "type-members", title: "Members" },
  {
    id: "enum-details",
    component: "type-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "enum-members",
      direction: "right",
      initialWidth: 280,
    },
  },
];

const STRUCTURE_WINDOWS: DockWindowDefinition[] = [
  { id: "structure-members", component: "type-members", title: "Members" },
  {
    id: "structure-details",
    component: "type-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "structure-members",
      direction: "right",
      initialWidth: 280,
    },
  },
];

const SCRIPT_INTERFACE_WINDOWS: DockWindowDefinition[] = [
  {
    id: "script-interface-preview",
    component: "script-interface-preview",
    title: "Preview",
  },
  {
    id: "script-interface-methods",
    component: "script-interface-methods",
    title: "Methods",
    defaultPosition: {
      referencePanelId: "script-interface-preview",
      direction: "left",
      initialWidth: 240,
    },
  },
  {
    id: "script-interface-details",
    component: "script-interface-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "script-interface-preview",
      direction: "right",
      initialWidth: 280,
    },
  },
];

/** A Global Event: its event node (read-only) and the Inspector that edits its Name and Fields. */
const GLOBAL_EVENT_WINDOWS: DockWindowDefinition[] = [
  { id: "global-event-graph", component: "global-event-graph", title: "Graph" },
  {
    id: "global-event-details",
    component: "global-event-details",
    title: "Inspector",
    defaultPosition: { referencePanelId: "global-event-graph", direction: "right", initialWidth: 320 },
  },
];

const MODEL_WINDOWS: DockWindowDefinition[] = [
  { id: "model-preview", component: "model-preview", title: "Preview" },
  {
    id: "model-colliders",
    component: "model-colliders",
    title: "Colliders",
    defaultPosition: {
      referencePanelId: "model-preview",
      direction: "left",
      initialWidth: 240,
    },
  },
  {
    id: "model-details",
    component: "model-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "model-preview",
      direction: "right",
      initialWidth: 280,
    },
  },
];

const SKELETON_WINDOWS: DockWindowDefinition[] = [
  { id: "skeleton-preview", component: "skeleton-preview", title: "Preview" },
  {
    id: "skeleton-details",
    component: "skeleton-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "skeleton-preview",
      direction: "right",
      initialWidth: 280,
    },
  },
];

/** Animation: the Preview, its event Timeline below it, and the Inspector on the right. */
const ANIMATION_WINDOWS: DockWindowDefinition[] = [
  { id: "animation-preview", component: "animation-preview", title: "Preview" },
  {
    id: "animation-timeline",
    component: "animation-timeline",
    title: "Timeline",
    defaultPosition: {
      referencePanelId: "animation-preview",
      direction: "below",
      initialHeight: 160,
    },
  },
  {
    id: "animation-details",
    component: "animation-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "animation-preview",
      direction: "right",
      initialWidth: 280,
    },
  },
];

/** Blend Space: the Grid in the middle, its Animations on the left, Preview above the Inspector on the right. */
const BLEND_SPACE_WINDOWS: DockWindowDefinition[] = [
  { id: "blend-space-grid", component: "blend-space-grid", title: "Grid" },
  {
    id: "blend-space-animations",
    component: "blend-space-animations",
    title: "Animations",
    defaultPosition: {
      referencePanelId: "blend-space-grid",
      direction: "left",
      initialWidth: 224,
    },
  },
  {
    id: "blend-space-details",
    component: "blend-space-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "blend-space-grid",
      direction: "right",
      initialWidth: 288,
    },
  },
  {
    id: "blend-space-preview",
    component: "blend-space-preview",
    title: "Preview",
    defaultPosition: {
      referencePanelId: "blend-space-details",
      direction: "above",
      initialHeight: 260,
    },
  },
];

const TRACE_WINDOWS: DockWindowDefinition[] = [
  { id: "trace-timeline", component: "trace-timeline", title: "Timeline" },
  {
    id: "trace-snapshot",
    component: "trace-snapshot",
    title: "Snapshot",
    defaultPosition: {
      referencePanelId: "trace-timeline",
      direction: "right",
      initialWidth: 320,
    },
  },
  {
    id: "trace-log",
    component: "trace-log",
    title: "Log",
    defaultPosition: {
      referencePanelId: "trace-timeline",
      direction: "below",
      initialHeight: 220,
    },
  },
];

const SPRITE_WINDOWS: DockWindowDefinition[] = [
  { id: "sprite-preview", component: "sprite-preview", title: "Preview" },
  {
    id: "sprite-details",
    component: "sprite-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "sprite-preview",
      direction: "right",
      initialWidth: 280,
    },
  },
];

const AUDIO_WINDOWS: DockWindowDefinition[] = [
  { id: "audio-preview", component: "audio-preview", title: "Preview" },
  {
    id: "audio-details",
    component: "audio-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "audio-preview",
      direction: "right",
      initialWidth: 280,
    },
  },
  {
    id: "audio-clips",
    component: "audio-clips",
    title: "Clips",
    defaultPosition: {
      referencePanelId: "audio-preview",
      direction: "below",
      initialHeight: 220,
    },
  },
];

const PARTICLE_EMITTER_WINDOWS: DockWindowDefinition[] = [
  {
    id: "particle-emitter-preview",
    component: "particle-emitter-preview",
    title: "Preview",
  },
  {
    id: "particle-emitter-details",
    component: "particle-emitter-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "particle-emitter-preview",
      direction: "right",
      initialWidth: MATERIAL_SIDE_STACK_WIDTH,
    },
  },
];

const WATER_WINDOWS: DockWindowDefinition[] = [
  { id: "water-preview", component: "water-preview", title: "Preview" },
  { id: "water-details", component: "water-details", title: "Inspector", defaultPosition: { referencePanelId: "water-preview", direction: "right", initialWidth: 300 } },
];

const PARTICLE_SYSTEM_WINDOWS: DockWindowDefinition[] = [
  {
    id: "particle-system-preview",
    component: "particle-system-preview",
    title: "Preview",
  },
  {
    id: "particle-system-details",
    component: "particle-system-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "particle-system-preview",
      direction: "right",
      initialWidth: MATERIAL_SIDE_STACK_WIDTH,
    },
  },
];

const SKYBOX_CREATOR_WINDOWS: DockWindowDefinition[] = [
  {
    id: "skybox-creator-preview",
    component: "skybox-creator-preview",
    title: "Preview",
  },
  {
    id: "skybox-creator-cubemap",
    component: "skybox-creator-cubemap",
    title: "Cubemap",
    defaultPosition: {
      referencePanelId: "skybox-creator-preview",
      direction: "below",
    },
  },
  {
    id: "skybox-creator-details",
    component: "skybox-creator-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "skybox-creator-preview",
      direction: "right",
      initialWidth: 280,
    },
  },
];

const TEXTURE_WINDOWS: DockWindowDefinition[] = [
  { id: "texture-preview", component: "texture-preview", title: "Preview" },
  {
    id: "texture-details",
    component: "texture-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "texture-preview",
      direction: "right",
      initialWidth: 300,
    },
  },
];

const FONT_WINDOWS: DockWindowDefinition[] = [
  { id: "font-preview", component: "font-preview", title: "Preview" },
  {
    id: "font-details",
    component: "font-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "font-preview",
      direction: "right",
      initialWidth: 300,
    },
  },
];

const BLACKBOARD_WINDOWS: DockWindowDefinition[] = [
  { id: "blackboard-keys", component: "blackboard-keys", title: "Keys" },
  {
    id: "blackboard-inspector",
    component: "blackboard-inspector",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "blackboard-keys",
      direction: "right",
      initialWidth: 340,
    },
  },
];

const SPRITE_ANIMATION_WINDOWS: DockWindowDefinition[] = [
  {
    id: "sprite-animation-preview",
    component: "sprite-animation-preview",
    title: "Preview",
  },
  {
    id: "sprite-animation-details",
    component: "sprite-animation-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "sprite-animation-preview",
      direction: "right",
      initialWidthRatio: 0.75,
    },
  },
];

const TILESET_WINDOWS: DockWindowDefinition[] = [
  { id: "tileset-preview", component: "tileset-preview", title: "Preview" },
  {
    // A tab beside the Preview: it carries its own sheet, so it also works alone on a phone.
    id: "tileset-autotiles",
    component: "tileset-autotiles",
    title: "Autotiles",
    defaultPosition: {
      referencePanelId: "tileset-preview",
      direction: "within",
    },
  },
  {
    id: "tileset-details",
    component: "tileset-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "tileset-preview",
      direction: "right",
      initialWidth: 280,
    },
  },
];

const TILEMAP_WINDOWS: DockWindowDefinition[] = [
  { id: "tilemap-paint", component: "tilemap-paint", title: "Paint" },
  {
    id: "tilemap-palette",
    component: "tilemap-palette",
    title: "Palette",
    defaultPosition: {
      referencePanelId: "tilemap-paint",
      direction: "left",
      initialWidth: 280,
    },
  },
  {
    id: "tilemap-details",
    component: "tilemap-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "tilemap-paint",
      direction: "right",
      initialWidth: 280,
    },
  },
];

const MATERIAL_WINDOWS: DockWindowDefinition[] = [
  { id: "material-graph", component: "material-graph", title: "Graph" },
  {
    id: "material-preview",
    component: "material-preview",
    title: "Preview",
    defaultPosition: {
      referencePanelId: "material-graph",
      direction: "left",
      initialWidth: MATERIAL_SIDE_STACK_WIDTH,
    },
  },
  {
    id: "material-details",
    component: "material-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "material-preview",
      direction: "below",
    },
  },
  {
    id: "material-compiler-results",
    component: "material-compiler-results",
    title: "Compiler Results",
    defaultPosition: {
      referencePanelId: "material-graph",
      direction: "below",
      initialHeight: 160,
    },
  },
];

/** Material Instance: Preview primary with the parameter overrides on the right and its warnings below. */
const MATERIAL_INSTANCE_WINDOWS: DockWindowDefinition[] = [
  { id: "material-instance-preview", component: "material-instance-preview", title: "Preview" },
  {
    id: "material-instance-details",
    component: "material-instance-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "material-instance-preview",
      direction: "right",
      initialWidth: MATERIAL_SIDE_STACK_WIDTH,
    },
  },
  {
    id: "material-compiler-results",
    component: "material-compiler-results",
    title: "Compiler Results",
    defaultPosition: {
      referencePanelId: "material-instance-preview",
      direction: "below",
      initialHeight: 160,
    },
  },
];

/** The Material layout: Graph primary, Preview and Inspector stacked on the left. */
const PARTICLE_GRAPH_WINDOWS: DockWindowDefinition[] = [
  {
    id: "particle-graph-canvas",
    component: "particle-graph-canvas",
    title: "Graph",
  },
  {
    id: "particle-graph-preview",
    component: "particle-graph-preview",
    title: "Preview",
    defaultPosition: {
      referencePanelId: "particle-graph-canvas",
      direction: "left",
      initialWidth: MATERIAL_SIDE_STACK_WIDTH,
    },
  },
  {
    id: "particle-graph-details",
    component: "particle-graph-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "particle-graph-preview",
      direction: "below",
    },
  },
  {
    id: "particle-graph-compiler-results",
    component: "particle-graph-compiler-results",
    title: "Compiler Results",
    defaultPosition: {
      referencePanelId: "particle-graph-canvas",
      direction: "below",
      initialHeight: 160,
    },
  },
];

const MATERIAL_FUNCTION_WINDOWS: DockWindowDefinition[] = [
  {
    id: "material-function-graph",
    component: "material-function-graph",
    title: "Graph",
  },
  {
    id: "material-function-interface",
    component: "material-function-interface",
    title: "Interface",
    defaultPosition: {
      referencePanelId: "material-function-graph",
      direction: "left",
      initialWidth: 300,
    },
  },
  {
    id: "material-details",
    component: "material-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "material-function-graph",
      direction: "right",
      initialWidth: 300,
    },
  },
  {
    id: "material-compiler-results",
    component: "material-compiler-results",
    title: "Compiler Results",
    defaultPosition: {
      referencePanelId: "material-function-graph",
      direction: "below",
      initialHeight: 160,
    },
  },
];

const PLUGIN_SETTINGS_WINDOWS: DockWindowDefinition[] = [
  {
    id: "plugin-settings-details",
    component: "plugin-settings-details",
    title: "Inspector",
  },
];

const AUDIO_MIXER_WINDOWS: DockWindowDefinition[] = [
  { id: "audio-mixer", component: "audio-mixer", title: "Mixer" },
];

const AUDIO_CHANNEL_WINDOWS: DockWindowDefinition[] = [
  { id: "audio-channel-routing", component: "audio-channel-routing", title: "Routing" },
  { id: "audio-channel-details", component: "audio-channel-details", title: "Inspector", defaultPosition: { referencePanelId: "audio-channel-routing", direction: "right", initialWidth: 300 } },
];

const SOUND_ATTENUATION_WINDOWS: DockWindowDefinition[] = [
  { id: "sound-attenuation-falloff", component: "sound-attenuation-falloff", title: "Falloff" },
  { id: "sound-attenuation-details", component: "sound-attenuation-details", title: "Inspector", defaultPosition: { referencePanelId: "sound-attenuation-falloff", direction: "right", initialWidth: 300 } },
];

const RENDER_TARGET_WINDOWS: DockWindowDefinition[] = [
  { id: "render-target-preview", component: "render-target-preview", title: "Preview" },
  { id: "render-target-details", component: "render-target-details", title: "Inspector", defaultPosition: { referencePanelId: "render-target-preview", direction: "right", initialWidth: 300 } },
];

const RENDER_TARGET_TEXTURE_WINDOWS: DockWindowDefinition[] = [
  { id: "render-target-texture-preview", component: "render-target-texture-preview", title: "Preview" },
  { id: "render-target-texture-details", component: "render-target-texture-details", title: "Inspector", defaultPosition: { referencePanelId: "render-target-texture-preview", direction: "right", initialWidth: 300 } },
];

const CAMERA_SHAKE_WINDOWS: DockWindowDefinition[] = [
  { id: "camera-shake-preview", component: "camera-shake-preview", title: "Preview" },
  {
    id: "camera-shake-details",
    component: "camera-shake-details",
    title: "Inspector",
    defaultPosition: { referencePanelId: "camera-shake-preview", direction: "right", initialWidth: 320 },
  },
];

/**
 * The State Machine canvas (Graph) and the Animation Object script share the centre group as tabs. The Preview stacks
 * above the Inspector and Preview Values under Variables, so the centre keeps its width.
 */
const ANIM_GRAPH_WINDOWS: DockWindowDefinition[] = [
  { id: "anim-graph-graph", component: "anim-graph-graph", title: "Graph" },
  {
    id: "anim-object-graph",
    component: "anim-object-graph",
    title: "Animation Object",
    defaultPosition: { referencePanelId: "anim-graph-graph", direction: "within" },
  },
  {
    id: "anim-graph-variables",
    component: "anim-graph-variables",
    title: "Variables",
    defaultPosition: {
      referencePanelId: "anim-graph-graph",
      direction: "left",
      initialWidth: 224,
    },
  },
  {
    id: "anim-graph-details",
    component: "anim-graph-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "anim-graph-graph",
      direction: "right",
      initialWidth: 288,
    },
  },
  {
    id: "anim-graph-compiler-results",
    component: "anim-graph-compiler-results",
    title: "Compiler Results",
    defaultPosition: {
      referencePanelId: "anim-graph-graph",
      direction: "below",
      initialHeight: 160,
    },
  },
  {
    id: "anim-graph-preview",
    component: "anim-graph-preview",
    title: "Preview",
    defaultPosition: {
      referencePanelId: "anim-graph-details",
      direction: "above",
      initialHeight: 260,
    },
  },
  {
    id: "anim-graph-preview-values",
    component: "anim-graph-preview-values",
    title: "Preview Values",
    defaultPosition: {
      referencePanelId: "anim-graph-variables",
      direction: "below",
      initialHeight: 200,
    },
  },
];

const BEHAVIOUR_TREE_WINDOWS: DockWindowDefinition[] = [
  {
    id: "behaviour-tree-graph",
    component: "behaviour-tree-graph",
    title: "Graph",
  },
  {
    id: "behaviour-tree-blackboard",
    component: "behaviour-tree-blackboard",
    title: "Blackboard",
    defaultPosition: {
      referencePanelId: "behaviour-tree-graph",
      direction: "left",
      initialWidth: 224,
    },
  },
  {
    id: "behaviour-tree-details",
    component: "behaviour-tree-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "behaviour-tree-graph",
      direction: "right",
      initialWidth: 288,
    },
  },
  {
    id: "behaviour-tree-compiler-results",
    component: "behaviour-tree-compiler-results",
    title: "Compiler Results",
    defaultPosition: {
      referencePanelId: "behaviour-tree-graph",
      direction: "below",
      initialHeight: 160,
    },
  },
];

/** An extension graph asset: Graph primary, Inspector on the right, Compiler Results below. */
const EXTENSION_GRAPH_WINDOWS: DockWindowDefinition[] = [
  {
    id: "extension-graph-canvas",
    component: "extension-graph-canvas",
    title: "Graph",
  },
  {
    id: "extension-graph-details",
    component: "extension-graph-details",
    title: "Inspector",
    defaultPosition: {
      referencePanelId: "extension-graph-canvas",
      direction: "right",
      initialWidth: 288,
    },
  },
  {
    id: "extension-graph-compiler-results",
    component: "extension-graph-compiler-results",
    title: "Compiler Results",
    defaultPosition: {
      referencePanelId: "extension-graph-canvas",
      direction: "below",
      initialHeight: 160,
    },
  },
];

const SAVE_GAME_WINDOWS: DockWindowDefinition[] = [
  { id: "save-game-fields", component: "save-game-fields", title: "Fields" },
  { id: "save-game-definition", component: "save-game-definition", title: "Inspector", defaultPosition: { referencePanelId: "save-game-fields", direction: "right", initialWidth: 300 } },
];

const INPUT_WINDOWS: DockWindowDefinition[] = [
  { id: "input-bindings", component: "input-bindings", title: "Bindings" },
  { id: "input-details", component: "input-details", title: "Inspector", defaultPosition: { referencePanelId: "input-bindings", direction: "right", initialWidth: 300 } },
];

export function listDockWindows(
  kind: DockviewDocumentKind,
  options?: DockWindowOptions,
): DockWindowDefinition[] {
  if (kind === "scene" || kind === "scene-layer") {
    if (options?.sceneMode === "script") return SCENE_SCRIPT_WINDOWS;
    if (options?.sceneMode === "timeline") return SCENE_TIMELINE_WINDOWS;
    if (kind === "scene" && options?.sceneMode === "landscape") return LANDSCAPE_WINDOWS;
    if (kind === "scene" && options?.sceneMode === "foliage") return FOLIAGE_WINDOWS;
    return SCENE_WINDOWS;
  }
  if (kind === "source-control") return options?.sourceControlIntegrated ? INTEGRATED_SOURCE_CONTROL_WINDOWS : SOURCE_CONTROL_WINDOWS;
  if (kind === "prefab") return PREFAB_WINDOWS;
  if (kind === "save-game") return SAVE_GAME_WINDOWS;
  if (kind === "input-action" || kind === "input-axis") return INPUT_WINDOWS;
  if (kind === "enum") return ENUM_WINDOWS;
  if (kind === "data-definition") return [
    { id: "data-definition-fields", component: "data-definition-fields", title: "Fields" },
    { id: "data-definition-details", component: "data-definition-details", title: "Inspector", defaultPosition: { referencePanelId: "data-definition-fields", direction: "right", initialWidth: 320 } },
  ];
  if (kind === "timeline-clip-2d" || kind === "timeline-clip-3d") return [
    { id: "timeline-clip-viewport", component: "timeline-clip-viewport", title: "Viewport" },
    // Proxies sit above the Inspector, as a short list rarely needs a column of its own.
    { id: "timeline-clip-inspector", component: "timeline-clip-inspector", title: "Inspector", defaultPosition: { referencePanelId: "timeline-clip-viewport", direction: "right", initialWidth: 320 } },
    { id: "timeline-clip-proxies", component: "timeline-clip-proxies", title: "Proxies", defaultPosition: { referencePanelId: "timeline-clip-inspector", direction: "above", initialHeight: 220 } },
    { id: "timeline-clip-timeline", component: "timeline-clip-timeline", title: "Timeline", defaultPosition: { referencePanelId: "timeline-clip-viewport", direction: "below", initialHeight: 320 } },
    // The clip asset's own checks (Timeline Asset, proxy names, Classes and placement).
    { id: "compiler-results", component: "compiler-results", title: "Compiler Results", openByDefault: false, defaultPosition: { referencePanelId: "timeline-clip-timeline", direction: "within" } },
  ];
  if (kind === "timeline") return [
    { id: "timeline-asset-clips", component: "timeline-asset-clips", title: "Timeline Clips" },
    { id: "timeline-asset-events", component: "timeline-asset-events", title: "Events", defaultPosition: { referencePanelId: "timeline-asset-clips", direction: "right", initialWidth: 300 } },
  ];
  if (kind === "global-parameter-collection") return [
    { id: "global-parameter-collection", component: "global-parameter-collection", title: "Parameters" },
  ];
  if (kind === "float-curve" || kind === "vector-curve" || kind === "color-curve") return [
    { id: "curve-asset-editor", component: "curve-asset-editor", title: "Curve Editor" },
    { id: "curve-asset-details", component: "curve-asset-details", title: "Inspector", defaultPosition: { referencePanelId: "curve-asset-editor", direction: "right", initialWidth: 300 } },
  ];
  if (kind === "data-tree") return [
    { id: "data-tree-entries", component: "data-tree-entries", title: "Entries" },
    { id: "data-tree-hierarchy", component: "data-tree-hierarchy", title: "Tree", defaultPosition: { referencePanelId: "data-tree-entries", direction: "left", initialWidth: 260 } },
    { id: "data-tree-values", component: "data-tree-values", title: "Values", defaultPosition: { referencePanelId: "data-tree-entries", direction: "right", initialWidth: 320 } },
    { id: "data-tree-validation", component: "data-tree-validation", title: "Validation", defaultPosition: { referencePanelId: "data-tree-entries", direction: "below", initialHeight: 150 } },
  ];
  if (kind === "structure") {
    return STRUCTURE_WINDOWS;
  }
  if (kind === "script-interface") {
    return SCRIPT_INTERFACE_WINDOWS;
  }
  if (kind === "global-event") return GLOBAL_EVENT_WINDOWS;
  if (kind === "sprite") return SPRITE_WINDOWS;
  if (kind === "model") return MODEL_WINDOWS;
  if (kind === "skeleton") {
    return SKELETON_WINDOWS;
  }
  if (kind === "animation") {
    return ANIMATION_WINDOWS;
  }
  // A Sprite Blend Space opens in the same windows, which read its kind.
  if (kind === "blend-space" || kind === "sprite-blend-space") {
    return BLEND_SPACE_WINDOWS;
  }
  if (kind === "audio") return AUDIO_WINDOWS;
  if (kind === "particle-emitter") {
    return PARTICLE_EMITTER_WINDOWS;
  }
  if (kind === "particle-graph") {
    return PARTICLE_GRAPH_WINDOWS;
  }
  if (kind === "water") return WATER_WINDOWS;
  if (kind === "render-target") return RENDER_TARGET_WINDOWS;
  if (kind === "render-target-texture") return RENDER_TARGET_TEXTURE_WINDOWS;
  if (kind === "extension-asset") return [{ id: "extension-asset-details", component: "extension-asset-details", title: "Inspector" }];
  if (kind === "extension-graph") return EXTENSION_GRAPH_WINDOWS;
  if (kind === "particle-system") {
    return PARTICLE_SYSTEM_WINDOWS;
  }
  if (kind === "skybox-creator") {
    return SKYBOX_CREATOR_WINDOWS;
  }
  if (kind === "trace") return TRACE_WINDOWS;
  if (kind === "texture") return TEXTURE_WINDOWS;
  if (kind === "font") return FONT_WINDOWS;
  if (kind === "blackboard") return BLACKBOARD_WINDOWS;
  if (kind === "sprite-animation") {
    return SPRITE_ANIMATION_WINDOWS;
  }
  if (kind === "tileset") {
    return TILESET_WINDOWS;
  }
  if (kind === "tilemap") {
    return TILEMAP_WINDOWS;
  }
  if (kind === "material") {
    return MATERIAL_WINDOWS;
  }
  if (kind === "material-function") {
    return MATERIAL_FUNCTION_WINDOWS;
  }
  if (kind === "material-instance") {
    return MATERIAL_INSTANCE_WINDOWS;
  }
  if (kind === "plugin-settings") {
    return PLUGIN_SETTINGS_WINDOWS;
  }
  if (kind === "audio-mixer") {
    return AUDIO_MIXER_WINDOWS;
  }
  if (kind === "audio-channel") {
    return AUDIO_CHANNEL_WINDOWS;
  }
  if (kind === "sound-attenuation") {
    return SOUND_ATTENUATION_WINDOWS;
  }
  if (kind === "camera-shake") {
    return CAMERA_SHAKE_WINDOWS;
  }
  if (isAnimGraphDocumentKind(kind)) {
    return ANIM_GRAPH_WINDOWS;
  }
  if (kind === "behaviour-tree") {
    return BEHAVIOUR_TREE_WINDOWS;
  }
  if (options?.actorPrefab === false) {
    return OBJECT_GRAPH_WINDOWS;
  }
  return GRAPH_WINDOWS;
}
