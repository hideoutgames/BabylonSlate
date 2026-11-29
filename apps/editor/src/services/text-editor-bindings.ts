/**
 * What a Text Editor tab edits, as data: the owning document and the field in
 * it. Each field kind reads its text from the document's content and writes
 * it back as the same edit its Inspector field makes, so the inline field and
 * the tab share one write path and the tab keeps working after the field (or
 * the document's tab) is gone.
 */
import type { IndexedAsset } from "@haptic/assets";
import { normalizePluginSettings } from "@haptic/assets";
import {
  documentId,
  isAssetDocumentKind,
  parseText2DProperties,
  parseText3DProperties,
  patchComponentProperties,
  type AssetDocumentKind,
  type DocumentRef,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedPrefab,
  type SerializedScene,
} from "@haptic/core";
import { mathExpressionFormula, mathExpressionNodeState, MATH_EXPRESSION_NODE_ID } from "@haptic/scripting";
import { mathExpressionErrorText } from "@haptic/scripting-nodes";
import {
  customGlslInterface,
  customGlslInterfaceError,
  normalizeMaterialDocument,
  normalizeMaterialFunctionDocument,
} from "@haptic/shader-graph";
import { classParentLookup } from "../lib/class-asset-lookup";
import { patchInspectedGraphNode } from "../lib/data-graph";
import { commitGraphAtLocation, graphAtLocation, type GraphLocation } from "../lib/graph-location";
import { applyLogicGraphCommit, type LogicGraphCommit } from "../lib/logic-graph-document";
import { commitMathExpressionFormula } from "../lib/math-expression-edit";
import { patchMaterialNodeProperties, type MaterialGraphDocument } from "../lib/material-node-properties";
import { patchInspectorComponentProperty } from "../lib/mesh-material-properties";
import { mergePrefabComponents } from "../lib/prefab-preview";
import { authoredPrefabComponentsFromViews, NO_PREFAB_ANCESTORS, prefabAncestors } from "../lib/prefab-component-views";
import type { OpenDocument } from "./document-service";
import { classIdForGraphPath } from "./script-compiler";

/** The field a Text Editor tab edits within its document. */
export type TextField =
  /** An Execute Script node's Function Body. */
  | { kind: "graph-node"; property: "body"; location: GraphLocation; functionId: string | null; nodeId: string }
  /**
   * A Math Expression node's Formula. `wiredInputTypes` are the input types the canvas derived
   * from the wires when the field last showed (the saved node may not hold them yet).
   */
  | { kind: "graph-node"; property: "formula"; location: GraphLocation; functionId: string | null; nodeId: string; wiredInputTypes?: unknown }
  /** A Scene or Scene Layer actor's 3D Text, 2D Text or 2D Rich Text component's Text. */
  | { kind: "scene-component"; actorId: string; componentId: string }
  /** A Class's or Prefab's 3D Text, 2D Text or 2D Rich Text component's Text, inherited ones included. */
  | { kind: "prefab-component"; componentId: string }
  /** A Material or Material Function Custom GLSL node's Function Body. */
  | { kind: "material-node"; nodeId: string }
  /** A plugin's Description. `pluginGuid` fills a settings file that lacks one, as the panel does. */
  | { kind: "plugin-setting"; setting: "description"; pluginGuid: string };

export interface TextBinding {
  /** The owning document, as the document service identifies it. */
  source: { kind: AssetDocumentKind; path: string };
  field: TextField;
}

/** What reading a few kinds needs beyond the document: a Class's inherited components. */
export interface TextBindingEnvironment {
  assets: readonly IndexedAsset[];
  openDocuments: readonly OpenDocument[];
}

/** The owning document as read: its kind, label and content. */
export interface TextBindingDocument {
  ref: Pick<DocumentRef, "kind" | "label">;
  content: unknown;
}

/** The session id part that names the field within its document; holds no `#`. */
export function textFieldKey(field: TextField): string {
  switch (field.kind) {
    case "graph-node": return `node:${field.nodeId}:${field.property}`;
    case "scene-component": return `component:${field.actorId}:${field.componentId}:text`;
    case "prefab-component": return `component:${field.componentId}:text`;
    case "material-node": return `node:${field.nodeId}:body`;
    case "plugin-setting": return `plugin:${field.setting}`;
  }
}

export function textBindingDocumentId(binding: TextBinding): string {
  return documentId(binding.source);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function graphNode(field: Extract<TextField, { kind: "graph-node" }>, graph: SerializedGraph | null) {
  if (!graph) return undefined;
  const slice = field.functionId ? graph.functionGraphs?.[field.functionId] : undefined;
  return (slice?.nodes ?? graph.nodes).find((node) => node.id === field.nodeId);
}

function componentText(component: SerializedComponent): string | undefined {
  if (component.classId === "Text3DComponent") return parseText3DProperties(component.properties).text;
  if (component.classId === "2DTextComponent" || component.classId === "2DRichTextComponent") {
    return parseText2DProperties(component.properties, { rich: component.classId === "2DRichTextComponent" }).text;
  }
  return undefined;
}

function sceneActorComponent(content: unknown, field: Extract<TextField, { kind: "scene-component" }>) {
  if (!isRecord(content) || !Array.isArray(content.actors)) return undefined;
  const scene = content as unknown as SerializedScene;
  return scene.actors.find((actor) => actor.id === field.actorId)?.components
    .find((component) => component.id === field.componentId);
}

/** The ancestors whose components a Class inherits; none for a Prefab asset. */
function prefabViewAncestors(kind: string, path: string, environment: TextBindingEnvironment) {
  return kind === "graph"
    ? prefabAncestors(classIdForGraphPath(path), classParentLookup(environment.assets), environment.assets, environment.openDocuments)
    : NO_PREFAB_ANCESTORS;
}

/** A Class's or Prefab's components as its Inspector lists them: inherited ones under local overrides. */
function prefabComponentViews(kind: string, content: unknown, path: string, environment: TextBindingEnvironment) {
  if (!isRecord(content)) return null;
  if (kind === "prefab") {
    const prefab = content as unknown as SerializedPrefab;
    return Array.isArray(prefab.components) ? mergePrefabComponents(NO_PREFAB_ANCESTORS, prefab.components) : null;
  }
  if (kind !== "graph") return null;
  const graph = content as unknown as SerializedGraph;
  // A Class that never stored components shows its parents' (a text component is never a default one).
  return mergePrefabComponents(prefabViewAncestors(kind, path, environment), Array.isArray(graph.components) ? graph.components : []);
}

function materialDocument(kind: string, content: unknown): MaterialGraphDocument | null {
  if (!isRecord(content)) return null;
  if (kind === "material") return normalizeMaterialDocument(content);
  if (kind === "material-function") return normalizeMaterialFunctionDocument(content);
  return null;
}

/**
 * The field's text in the document's content, or undefined when the field no
 * longer exists there (its node, component, state or transition was removed).
 */
export function readTextBinding(
  binding: TextBinding,
  document: TextBindingDocument,
  environment: TextBindingEnvironment,
): string | undefined {
  const { field } = binding;
  const { kind } = document.ref;
  const content = document.content;
  switch (field.kind) {
    case "graph-node": {
      const node = graphNode(field, graphAtLocation(kind, content, field.location));
      if (!node) return undefined;
      if (field.property === "formula") return node.type === MATH_EXPRESSION_NODE_ID ? mathExpressionFormula(node.data) : undefined;
      return node.type === "debug.executeScript" ? String(node.data.body ?? "") : undefined;
    }
    case "scene-component": {
      const component = sceneActorComponent(content, field);
      return component ? componentText(component) : undefined;
    }
    case "prefab-component": {
      const component = prefabComponentViews(kind, content, binding.source.path, environment)
        ?.find((entry) => entry.id === field.componentId);
      return component ? componentText(component) : undefined;
    }
    case "material-node": {
      const node = materialDocument(kind, content)?.nodes.find((entry) => entry.id === field.nodeId);
      if (!node || node.type !== "custom.glsl") return undefined;
      return typeof node.properties.body === "string" ? node.properties.body : "";
    }
    case "plugin-setting":
      return kind === "plugin-settings" && isRecord(content)
        ? normalizePluginSettings(content, { pluginGuid: field.pluginGuid, displayName: document.ref.label }).description
        : undefined;
  }
}

/**
 * The completion names and live error the field shows, derived from the
 * document alone; undefined for a kind that has none or a field that is gone.
 */
export function textBindingContext(
  binding: TextBinding,
  document: TextBindingDocument,
): { names: readonly string[]; error: string | null } | undefined {
  const { field } = binding;
  if (field.kind === "graph-node") {
    const node = graphNode(field, graphAtLocation(document.ref.kind, document.content, field.location));
    if (!node) return undefined;
    if (field.property === "formula") {
      const data = field.wiredInputTypes === undefined ? node.data : { ...node.data, wiredInputTypes: field.wiredInputTypes };
      const state = mathExpressionNodeState(data);
      return { names: [], error: state.error ? mathExpressionErrorText(state.error) : null };
    }
    const pins = [node.data.inputs, node.data.outputs].flatMap((list) => Array.isArray(list) ? list as Array<{ name?: unknown }> : []);
    return { names: pins.flatMap((pin) => typeof pin.name === "string" ? [pin.name] : []), error: null };
  }
  if (field.kind === "material-node") {
    const node = materialDocument(document.ref.kind, document.content)?.nodes.find((entry) => entry.id === field.nodeId);
    if (!node) return undefined;
    const pins = customGlslInterface(node.properties);
    return {
      names: [...pins.inputs, ...pins.outputs.slice(1)].map((pin) => pin.name),
      error: customGlslInterfaceError(node.properties),
    };
  }
  return undefined;
}

/**
 * The document change that stores `value` in the field: the same change its
 * Inspector field makes. Null when the field no longer exists.
 */
export function writeTextBinding(
  binding: TextBinding,
  document: TextBindingDocument,
  value: string,
  environment: TextBindingEnvironment,
): LogicGraphCommit | null {
  const { field } = binding;
  const { kind } = document.ref;
  const content = document.content;
  if (readTextBinding(binding, document, environment) === undefined) return null;
  switch (field.kind) {
    case "graph-node": {
      const graph = graphAtLocation(kind, content, field.location)!;
      const next = field.property === "formula"
        ? commitMathExpressionFormula(graph, field.nodeId, value, field.functionId, field.wiredInputTypes)
        : patchInspectedGraphNode(graph, field.nodeId, { body: value }, field.functionId);
      return commitGraphAtLocation(kind, content, field.location, graph, next);
    }
    case "scene-component": {
      const scene = content as SerializedScene;
      return {
        kind: "scene",
        scene: {
          ...scene,
          actors: scene.actors.map((actor) => actor.id !== field.actorId ? actor : {
            ...actor,
            components: actor.components.map((component) => component.id === field.componentId
              ? { ...component, properties: patchComponentProperties(component.properties, "text", value) }
              : component),
          }),
        },
      };
    }
    case "prefab-component": {
      const views = prefabComponentViews(kind, content, binding.source.path, environment)!;
      const components = authoredPrefabComponentsFromViews(views.map((component) => component.id === field.componentId
        ? { ...component, properties: patchInspectorComponentProperty(component, "text", value) }
        : component), prefabViewAncestors(kind, binding.source.path, environment));
      return kind === "prefab"
        ? { kind: "asset-payload", payload: { ...(content as Record<string, unknown>), components } }
        : { kind: "graph", graph: { ...(content as SerializedGraph), components } };
    }
    case "material-node": {
      const patched = patchMaterialNodeProperties(materialDocument(kind, content)!, field.nodeId, { body: value });
      return patched
        ? { kind: "asset-payload", payload: patched.document as unknown as Record<string, unknown>, mergeKey: patched.mergeKey }
        : null;
    }
    case "plugin-setting":
      return {
        kind: "asset-payload",
        payload: { ...normalizePluginSettings(content, { pluginGuid: field.pluginGuid, displayName: document.ref.label }), description: value },
      };
  }
}

/** The document actions a commit uses (`DocumentActions`' own). */
export interface TextBindingActions {
  getOpenDocuments: () => OpenDocument[];
  openDocument: (ref: DocumentRef, options?: { activate?: boolean }) => Promise<void>;
  applyGraphChange: (id: string, graph: SerializedGraph) => Promise<boolean>;
  applySceneChange: (id: string, scene: SerializedScene) => Promise<boolean>;
  applyAssetDocumentChange: (id: string, payload: Record<string, unknown>, mergeKey?: string) => Promise<boolean>;
}

export type TextBindingCommitResult = "applied" | "unchanged" | "missing" | "unavailable";

/** Whether committing would have to open the owning document first. */
export function textBindingSourceOpen(binding: TextBinding, openDocuments: readonly OpenDocument[]): OpenDocument | undefined {
  const id = textBindingDocumentId(binding);
  return openDocuments.find((entry) => entry.id === id && entry.content !== null);
}

/**
 * A Scene is the one world document: opening a closed one would replace the
 * open Scene, so a commit never does it.
 */
export function textBindingNeedsOpenSource(binding: TextBinding): boolean {
  return binding.source.kind === "scene";
}

/**
 * Writes `value` into the field as one edit on the owning document. A closed
 * document (its tab was closed, or restored but never loaded) is opened in a
 * tab first without activating it, so the edit leaves it open and unsaved like
 * any other. `missing` when the field no longer exists; `unavailable` when the
 * document cannot be opened for it (a closed Scene).
 */
export async function commitTextBinding(
  binding: TextBinding,
  value: string,
  actions: TextBindingActions,
  assets: () => readonly IndexedAsset[],
): Promise<TextBindingCommitResult> {
  let doc = textBindingSourceOpen(binding, actions.getOpenDocuments());
  if (!doc) {
    if (textBindingNeedsOpenSource(binding) || !isAssetDocumentKind(binding.source.kind)) return "unavailable";
    await actions.openDocument({ kind: binding.source.kind, path: binding.source.path, label: "" }, { activate: false });
    doc = textBindingSourceOpen(binding, actions.getOpenDocuments());
    if (!doc) return "unavailable";
  }
  const environment = { assets: assets(), openDocuments: actions.getOpenDocuments() };
  const current = readTextBinding(binding, doc, environment);
  if (current === undefined) return "missing";
  if (current === value) return "unchanged";
  const edit = writeTextBinding(binding, doc, value, environment);
  if (!edit) return "missing";
  applyLogicGraphCommit(actions, doc.id, edit);
  return "applied";
}
