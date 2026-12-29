import type { ReactNode } from "react";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IDockviewPanelProps } from "dockview-react";
import { ANIM_POSE_LAYERED_BLEND_TYPE, createDefaultAnimGraph, createDefaultTransitionRuleGraph } from "@haptic/anim-graph";
import { createDefaultBehaviourTree } from "@haptic/behaviour-tree";
import { documentId, type DocumentRef } from "@haptic/core";
import { createDefaultParticleGraphDocument } from "@haptic/particle-graph";
import { OWNED_ACTOR_GET_NODE_ID, TIMELINE_CREATE_CLIP_NODE_ID } from "@haptic/scripting-nodes";
import type { Diagnostic } from "@haptic/scripting";
import { createDefaultMaterialDocument, createDefaultMaterialFunctionDocument } from "@haptic/shader-graph";
import { AnimGraphDocumentProvider } from "../context/anim-graph-document-context";
import { BehaviourTreeDocumentProvider } from "../context/behaviour-tree-document-context";
import { BehaviourTreeEditingProvider } from "../context/behaviour-tree-editing-context";
import { DocumentProvider, useDocumentActions, type DocumentActions } from "../context/document-context";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { GraphEditingProvider } from "../context/graph-editing-context";
import { KeybindProvider } from "../context/keybind-context";
import { MaterialEditingProvider } from "../context/material-editing-context";
import { MaterialRenderControlProvider } from "../context/material-render-control-context";
import { ParticleGraphEditingProvider } from "../context/particle-graph-editing-context";
import { ValidationProvider, useValidation } from "../context/validation-context";
import { createProjectAsset } from "../lib/create-project-asset";
import { GraphPanel } from "../panels/graph-panel";
import { useDocumentStateProbe, type DocumentStateProbe } from "../testing/document-state-probe";
import { installMemoryOpfs, unmountDocumentProvider } from "../testing/real-document-provider";
import "./open-graph-diagnostics";

/*
 * A compile and an editor's live check find the same rows, under the same identity, for the same content: a row the
 * live check does not know would clear by itself, and one only it knows would keep Compile enabled for ever.
 * An extension graph's are compared in `extension-graph-panels.test.tsx`, whose harness has an extension.
 */

vi.setConfig({ testTimeout: 20_000 });
const provider = vi.hoisted(() => () => import("../testing/real-document-provider"));
vi.mock("../lib/engine-plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-plugins")>()),
  ensureEnginePluginStorage: (await provider()).emptyEngineStorage,
}));
vi.mock("../lib/engine-plugin-library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-plugin-library")>()),
  ensureEnginePluginLibrary: (await provider()).emptyEngineLibrary,
}));
vi.mock("../lib/engine-extensions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-extensions")>()),
  ensureEngineExtensionStorage: (await provider()).emptyEngineStorage,
}));
vi.mock("../lib/engine-extension-library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-extension-library")>()),
  ensureEngineExtensionLibrary: (await provider()).emptyEngineLibrary,
}));
vi.mock("@haptic/render/scene-load-readiness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/render/scene-load-readiness")>()),
  waitForSceneLoadingPaint: async () => {},
}));
vi.mock("../context/play-context", () => ({
  usePlay: () => ({ focusedNodeId: null, clearFocusedNode: () => {}, ensureSharedEngine: () => null }),
  usePlayFocusedNodeId: () => null,
  usePlaySimulationDocumentId: () => null,
}));

const seen: { actions: DocumentActions | null; documents: DocumentStateProbe | null; validation: ReturnType<typeof useValidation> | null } =
  { actions: null, documents: null, validation: null };

function DocumentProbe() {
  seen.actions = useDocumentActions();
  seen.documents = useDocumentStateProbe();
  return null;
}
function ValidationProbe() {
  seen.validation = useValidation();
  return null;
}

/** A Branch whose Condition takes a number, a Create Scene Layer without its Asset, and a node of no known type. */
const SCRIPT = {
  nodes: [
    { id: "tick", type: "flow.event.tick", position: { x: 0, y: 0 }, data: {} },
    { id: "branch", type: "flow.branch", position: { x: 300, y: 0 }, data: {} },
    { id: "create", type: "scene-layer.create", position: { x: 600, y: 0 }, data: {} },
    { id: "lost", type: "no.such.node", position: { x: 0, y: 300 }, data: {} },
  ],
  edges: [
    { id: "e1", source: "tick", target: "branch", sourceHandle: "execOut", targetHandle: "execIn" },
    { id: "e2", source: "tick", target: "branch", sourceHandle: "deltaSeconds", targetHandle: "condition" },
    { id: "e3", source: "branch", target: "create", sourceHandle: "true", targetHandle: "execIn" },
  ],
};

/** `SCRIPT` with a Get of an actor and a Create of a Timeline Clip that are gone. */
const OWNER_SCRIPT = {
  ...SCRIPT,
  nodes: [
    ...SCRIPT.nodes,
    { id: "gone-actor", type: OWNED_ACTOR_GET_NODE_ID, position: { x: 0, y: 600 }, data: { actorId: "gone", actorName: "Door" } },
    { id: "gone-clip", type: TIMELINE_CREATE_CLIP_NODE_ID, position: { x: 0, y: 900 }, data: { clipName: "Intro" } },
  ],
};
const OWNER_FINDS = ["type.mismatch", "scene.owned_actor_missing", "timeline.clip_not_in_asset"];

/** A variable of one Enum compared with a variable of another. */
const enumWire = (enumGuid: string) => {
  const get = (id: string, typeClassId: string) => ({ id: `get-${id}`, type: "variables.get", position: { x: 0, y: 0 },
    data: { variableId: id, variableName: id, implicitSelf: true, typeId: "enum", typeClassId } });
  return {
    members: [
      { id: "stance", kind: "variable", name: "Stance", typeId: "enum", typeClassId: enumGuid, defaultValue: "m-gone" },
      { id: "touch", kind: "variable", name: "Touch", typeId: "enum", typeClassId: "engine:TouchPhase", defaultValue: "" },
    ],
    nodes: [SCRIPT.nodes[0], { ...SCRIPT.nodes[1]! }, get("stance", enumGuid), get("touch", "engine:TouchPhase"),
      { id: "equal", type: "enum.equals", position: { x: 0, y: 0 }, data: { enumGuid } }],
    edges: [SCRIPT.edges[0], ...[["get-stance", "value", "equal", "a"], ["get-touch", "value", "equal", "b"], ["equal", "out", "branch", "condition"]]
      .map(([source, sourceHandle, target, targetHandle]) => ({ id: `${source}-${targetHandle}`, source, sourceHandle, target, targetHandle }))],
  };
};

function animGraph(dimension: "3d" | "2d") {
  const doc = createDefaultAnimGraph("Loco", { dimension });
  const first = doc.stateMachine.states[0]!;
  const lost = { id: "lost", type: "no.such.node", position: { x: 0, y: 0 }, data: {} };
  const twin = { ...structuredClone(first), id: "twin" };
  twin.stateGraph.nodes.push(lost);
  doc.stateMachine.states = [first, twin];
  doc.stateMachine.transitions = [{ id: "go", fromStateId: first.id, toStateId: "twin", blendSeconds: 0, priority: 0, ruleGraph: { nodes: [lost], edges: [] } } as never];
  return { ...doc, animationObject: { ...doc.animationObject, nodes: [...doc.animationObject.nodes, lost] } };
}

/**
 * Enum variables a rule and a state graph compare wrongly: two different Enums, one without an Enum, and one whose
 * default is no member of `enumGuid`'s.
 */
function enumAnimGraph(dimension: "3d" | "2d", enumGuid: string) {
  const doc = createDefaultAnimGraph("Loco", { dimension });
  const first = doc.stateMachine.states[0]!, next = { ...structuredClone(first), id: "next", name: "Next" };
  const position = { x: 0, y: 0 };
  doc.variables = [
    { id: "stance", name: "Stance", typeId: "enum", typeClassId: enumGuid, defaultValue: "m-gone" },
    { id: "touch", name: "Touch", typeId: "enum", typeClassId: "engine:TouchPhase", defaultValue: "" },
    { id: "loose", name: "Loose", typeId: "enum", defaultValue: "" },
  ];
  const get = (id: string, variableName: string, typeClassId?: string) =>
    ({ id: `get-${id}`, type: "variables.get", position, data: { variableId: id, variableName, implicitSelf: true, typeId: "enum", ...(typeClassId ? { typeClassId } : {}) } });
  const equal = (id: string) => ({ id, type: "enum.equals", position, data: { enumGuid } });
  const rule = createDefaultTransitionRuleGraph();
  const enter = rule.nodes.find((node) => node.type === "anim.rule.enterState")!.id;
  rule.nodes.push(get("stance", "Stance", enumGuid), get("touch", "Touch", "engine:TouchPhase"), get("loose", "Loose"), equal("equal"), equal("bare"),
    { id: "and", type: "boolean.and", position, data: {} });
  const wire = (source: string, target: string, targetHandle: string, sourceHandle = "value") => ({ id: `${source}-${target}-${targetHandle}`, source, sourceHandle, target, targetHandle });
  rule.edges.push(wire("get-stance", "equal", "a"), wire("get-touch", "equal", "b"), wire("get-stance", "bare", "a"), wire("get-loose", "bare", "b"),
    wire("equal", "and", "a", "out"), wire("bare", "and", "b", "out"), wire("and", enter, "value", "out"));
  doc.stateMachine.states = [first, next];
  doc.stateMachine.transitions = [{ id: "go", fromStateId: first.id, toStateId: "next", blendSeconds: 0, priority: 0, ruleGraph: rule } as never];
  return doc;
}

/** A Layered Blend per Bone whose wired Blend Pose has no branch. */
function layeredAnimGraph() {
  const doc = createDefaultAnimGraph("Loco");
  const { stateGraph } = doc.stateMachine.states[0]!;
  stateGraph.nodes.push({ id: "blend", type: ANIM_POSE_LAYERED_BLEND_TYPE, position: { x: 0, y: 0 }, data: { count: 1, layers: [] } },
    { ...structuredClone(stateGraph.nodes.find((node) => node.type.startsWith("anim.pose.") && node.data.assetGuid !== undefined)!), id: "wave" });
  stateGraph.edges.push({ id: "wave-blend", source: "wave", sourceHandle: "pose", target: "blend", targetHandle: "blendPose0" });
  return doc;
}

function behaviourTree() {
  const tree = createDefaultBehaviourTree();
  tree.nodes.find((node) => node.id === "sequence")!.children = ["gone"];
  return tree;
}

const functionCall = { id: "call", type: "function.call", position: { x: 0, y: 0 }, properties: { functionGuid: "missing" } };
const dangling = { id: "loose", source: "nowhere", sourceHandle: "out", target: "call", targetHandle: "in" };

function material() {
  const doc = createDefaultMaterialDocument("Rock");
  return { ...doc, nodes: [...doc.nodes, functionCall], edges: [...doc.edges, dangling] };
}
function materialFunction() {
  const doc = createDefaultMaterialFunctionDocument("Wave");
  return { ...doc, nodes: [...doc.nodes, functionCall], edges: [...doc.edges, dangling] };
}

const graphPanel = (id: string) => (
  <KeybindProvider><GraphEditingProvider><DocumentWorkspaceProvider documentId={id}>
    <GraphPanel {...({} as IDockviewPanelProps)} />
  </DocumentWorkspaceProvider></GraphEditingProvider></KeybindProvider>
);
const animEditor = (id: string) => (
  <>
    <DocumentWorkspaceProvider documentId={id}><AnimGraphDocumentProvider>{null}</AnimGraphDocumentProvider></DocumentWorkspaceProvider>
    {graphPanel(id)}
  </>
);

const materialEditor = (id: string) => (
  <MaterialRenderControlProvider><MaterialEditingProvider documentId={id}>{null}</MaterialEditingProvider></MaterialRenderControlProvider>
);

type AssetType = Parameters<typeof createProjectAsset>[0]["type"];
const KINDS: { type: AssetType; kind: DocumentRef["kind"]; broken: (content: Record<string, unknown>, uses: string) => unknown; editor: (id: string) => ReactNode;
  /** Another asset the content names by its GUID, and the rows that must then be found. */ uses?: AssetType; finds?: string[] }[] = [
  { type: "Class", kind: "graph", broken: (content) => ({ ...content, ...SCRIPT }), editor: graphPanel },
  {
    type: "Class", kind: "graph", uses: "AnimationGraph2D", finds: ["anim.spriteMissing"], editor: graphPanel,
    broken: (content, graphGuid) => ({ ...content, components: [
      { id: "sprite", classId: "SpriteComponent", properties: { assetGuid: null } },
      { id: "anim", classId: "AnimationGraphComponent", properties: { graphGuid } },
    ] }),
  },
  {
    // Attach to Bone without a Bone Name.
    type: "Class", kind: "graph", finds: ["actor.bone_name"], editor: graphPanel,
    broken: (content) => ({ ...content, nodes: [SCRIPT.nodes[0], { id: "attach", type: "actor.attachToBone", position: { x: 300, y: 0 }, data: {} }],
      edges: [{ id: "e1", source: "tick", target: "attach", sourceHandle: "execOut", targetHandle: "execIn" }] }),
  },
  {
    // Class Defaults of a variable that is gone, a wire between two Enums, and one Enum's deleted member.
    type: "Class", kind: "graph", uses: "Enum", finds: ["member.missing_variable", "type.mismatch", "enum.missing_member"], editor: graphPanel,
    broken: (content, enumGuid) => ({ ...content, ...enumWire(enumGuid), classDefaults: { gone: 1 } }),
  },
  { type: "Scene", kind: "scene", finds: OWNER_FINDS, broken: (content) => ({ ...content, script: OWNER_SCRIPT }), editor: graphPanel },
  { type: "SceneLayer", kind: "scene-layer", finds: OWNER_FINDS, broken: (content) => ({ ...content, script: OWNER_SCRIPT }), editor: graphPanel },
  { type: "AnimationGraph3D", kind: "anim-graph-3d", broken: () => animGraph("3d"), editor: animEditor },
  { type: "AnimationGraph2D", kind: "anim-graph-2d", broken: () => animGraph("2d"), editor: animEditor },
  { type: "AnimationGraph3D", kind: "anim-graph-3d", broken: layeredAnimGraph, finds: ["anim.missingBranch"], editor: animEditor },
  ...(["3d", "2d"] as const).map((dimension) => ({
    type: dimension === "3d" ? "AnimationGraph3D" as const : "AnimationGraph2D" as const, kind: `anim-graph-${dimension}` as const,
    uses: "Enum" as const, broken: (_content: Record<string, unknown>, enumGuid: string) => enumAnimGraph(dimension, enumGuid), editor: animEditor,
    finds: ["enum.missing_member", "type.mismatch", "type.unbound_enum"],
  })),
  {
    type: "BehaviourTree", kind: "behaviour-tree", broken: behaviourTree,
    editor: (id) => (
      <DocumentWorkspaceProvider documentId={id}><BehaviourTreeEditingProvider>
        <BehaviourTreeDocumentProvider>{null}</BehaviourTreeDocumentProvider>
      </BehaviourTreeEditingProvider></DocumentWorkspaceProvider>
    ),
  },
  { type: "Material", kind: "material", broken: material, editor: materialEditor },
  { type: "MaterialFunction", kind: "material-function", broken: materialFunction, editor: materialEditor },
  {
    // A new emitter: nothing chose its Material yet.
    type: "ParticleGraph", kind: "particle-graph", finds: ["particle.missingMaterial"],
    broken: () => createDefaultParticleGraphDocument("Embers"),
    editor: (id) => <ParticleGraphEditingProvider documentId={id}>{null}</ParticleGraphEditingProvider>,
  },
  {
    type: "ParticleGraph", kind: "particle-graph",
    broken: () => ({ ...createDefaultParticleGraphDocument("Embers"), materialGuid: "missing" }),
    editor: (id) => <ParticleGraphEditingProvider documentId={id}>{null}</ParticleGraphEditingProvider>,
  },
];

const keyOf = (row: Diagnostic) => [row.code, row.assetGuid, row.graphId, row.nodeId, row.pinId, row.message];

beforeEach(installMemoryOpfs);
afterEach(async () => {
  await unmountDocumentProvider(seen.documents, seen.actions);
  seen.actions = seen.documents = seen.validation = null;
});

it.each(KINDS)("a $type's compile and its editor's live check find the same rows", async ({ type, kind, broken, editor, uses, finds }) => {
  const tree = (id: string | null) => (
    <DocumentProvider><DocumentProbe />
      <ValidationProvider scopeKey={id ?? undefined}><ValidationProbe />{id ? editor(id) : null}</ValidationProvider>
    </DocumentProvider>
  );
  const view = render(tree(null));
  await waitFor(() => expect(seen.documents?.homepageReady).toBe(true));
  const actions = seen.actions!;
  await act(() => actions.createEmptyProject("Parity", { kind: "2d" }));
  const used = uses ? await act(() => createProjectAsset({
    registry: seen.documents!.assetRegistry!, rootId: "project", folderRelative: "", type: uses, name: "Used",
  })) : undefined;
  const asset = await act(() => createProjectAsset({
    registry: seen.documents!.assetRegistry!, rootId: "project", folderRelative: "", type, name: "Broken", ...(type === "Class" ? { parentClass: "Actor" } : {}),
  }));
  act(() => actions.noteAssetsCreated());
  const ref = { kind, path: asset.path, label: "Broken" } as DocumentRef, id = documentId(ref);
  await act(() => actions.openDocument(ref));
  const open = actions.getOpenDocuments().find((doc) => doc.id === id)!;
  const content = broken(open.content as Record<string, unknown>, used?.header.guid ?? "");
  await act(() => kind === "graph" ? actions.applyGraphChange(id, content as never)
    : kind === "scene" || kind === "scene-layer" ? actions.applySceneChange(id, content as never)
      : actions.applyAssetDocumentChange(id, content as never));

  // A Scene's and Scene Layer's script is edited, and so checked live, in Script mode.
  if (kind === "scene" || kind === "scene-layer") await act(async () => { await actions.setSceneMode(id, "script"); });

  const [check] = await act(() => actions.checkOpenGraphs([id]));
  expect(check!.rows.length).toBeGreaterThan(0);
  // An Animation Graph's variable takes its Enum in Variables, wherever a node reads it.
  expect(check!.rows.filter((row) => /has no Enum chosen.*Inspector/.test(row.message))).toEqual([]);
  if (kind.startsWith("anim-graph") || kind === "graph" || kind === "scene" || kind === "scene-layer") {
    // Play checks the graphs its game uses by the same function, so its dialog and lists hold the same rows, but for the
    // warnings about components that need each other, which only the editor lists.
    const { diagnostics } = await act(() => actions.collectPlayPreviewScripts(new Set([asset.header.guid]), undefined, undefined, { checkAnimGraphs: true }));
    const listed = check!.rows.filter((row) => !row.componentId).map(keyOf);
    if (kind.startsWith("anim-graph")) expect(diagnostics.map(keyOf)).toEqual(listed);
    // Play lists a Scene's Timeline rows before those of its Actors.
    else expect(diagnostics.map(keyOf).sort()).toEqual(listed.sort());
  }
  if (finds) expect(check!.rows.map((row) => row.code)).toEqual(expect.arrayContaining(finds));
  // A row of this graph no check finds: the live check has run once it is gone.
  const canary: Diagnostic = { severity: "error", code: "test.canary", message: "Canary", assetGuid: asset.path, graphId: id };
  const animCanary: Diagnostic = { ...canary, graphId: `${id}:anim` };
  const canaries = kind.startsWith("anim-graph") ? [canary, animCanary] : [canary];
  act(() => seen.validation!.revealDiagnostics([{ ...check!, rows: [...check!.rows, ...canaries] }]));
  view.rerender(tree(id));
  await waitFor(() => expect(seen.validation!.diagnosticsOf(id).filter((row) => row.code === "test.canary")).toEqual([]), { timeout: 5_000 });

  expect(seen.validation!.diagnosticsOf(id).map(keyOf)).toEqual(check!.rows.map(keyOf));
  expect(seen.validation!.compileCheckOf(id)).toEqual({ content: check!.content, unseen: false });
});
