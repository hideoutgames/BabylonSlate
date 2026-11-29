import { describe, expect, it } from "vitest";
import type { IndexedAsset } from "@haptic/assets";
import {
  createActor,
  createDefaultScene,
  createRichText2DComponent,
  createText3DComponent,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedScene,
} from "@haptic/core";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import type { OpenDocument } from "./document-service";
import {
  readTextBinding,
  textBindingContext,
  textFieldKey,
  writeTextBinding,
  type TextBinding,
  type TextBindingDocument,
  type TextBindingEnvironment,
} from "./text-editor-bindings";
import type { LogicGraphCommit } from "../lib/logic-graph-document";

const node = (id: string, type: string, data: Record<string, unknown>) => ({ id, type, position: { x: 0, y: 0 }, data });
const jsNode = (body: string) => node("js", "debug.executeJavaScript", { body, inputs: [{ name: "speed" }], outputs: [{ name: "result" }] });
const mathNode = (formula: string) => node("mx", "math.expression", { formula });
const text3d = (id: string, text: string): SerializedComponent => {
  const component = createText3DComponent(id);
  return { ...component, properties: { ...component.properties, text } };
};
const richText = (id: string, text: string): SerializedComponent => {
  const component = createRichText2DComponent(id);
  return { ...component, properties: { ...component.properties, text } };
};

const NO_ENVIRONMENT: TextBindingEnvironment = { assets: [], openDocuments: [] };
// A Parent Class whose open tab declares the 3D Text component its Child Class inherits.
const PARENT_PATH = "assets/Parent.class.hasset";
const CHILD_PATH = "assets/Child.class.hasset";
const INHERITED: TextBindingEnvironment = {
  assets: [
    { path: PARENT_PATH, header: { type: "Class", name: "Parent", guid: "parent", parentClass: "Actor", payload: {} } },
    { path: CHILD_PATH, header: { type: "Class", name: "Child", guid: "child", parentClass: "Parent", payload: {} } },
  ] as unknown as IndexedAsset[],
  openDocuments: [{
    id: `graph:${PARENT_PATH}`,
    ref: { kind: "graph", path: PARENT_PATH, label: "Parent Class" },
    content: { nodes: [], edges: [], components: [text3d("label", "Inherited")] },
    layout: null,
    dirty: false,
  } satisfies OpenDocument],
};

const scene = (actors: SerializedScene["actors"], script?: SerializedGraph): SerializedScene =>
  ({ ...createDefaultScene(), actors, ...(script ? { script } : {}) });
const animGraph = (stateNodes: SerializedGraph["nodes"]) => {
  const doc = createDefaultAnimGraph();
  const [idle] = doc.stateMachine.states;
  return { ...doc, stateMachine: { ...doc.stateMachine, states: [{ ...idle!, stateGraph: { ...idle!.stateGraph, nodes: [...idle!.stateGraph.nodes, ...stateNodes] } }] } };
};

/** What a write stored at the field, read back from the change it returns. */
function written(change: LogicGraphCommit, kind: string, binding: TextBinding, environment: TextBindingEnvironment): string | undefined {
  const content = change.kind === "graph" ? change.graph : change.kind === "scene" ? change.scene : change.payload;
  return readTextBinding(binding, { ref: { kind: binding.source.kind, label: "Doc" }, content }, environment) ?? `(${kind} lost the field)`;
}

type Row = {
  name: string;
  binding: TextBinding;
  content: unknown;
  /** The same document without the field. */
  without: unknown;
  environment?: TextBindingEnvironment;
  read: string;
  change: LogicGraphCommit["kind"];
};

const ROWS: Row[] = [
  {
    name: "an Execute JavaScript body in a Class",
    binding: { source: { kind: "graph", path: CHILD_PATH }, field: { kind: "graph-node", property: "body", location: { graph: "logic" }, functionId: null, nodeId: "js" } },
    content: { nodes: [jsNode("return speed;")], edges: [] },
    without: { nodes: [], edges: [] },
    read: "return speed;",
    change: "graph",
  },
  {
    name: "an Execute JavaScript body in a Class function",
    binding: { source: { kind: "graph", path: CHILD_PATH }, field: { kind: "graph-node", property: "body", location: { graph: "logic" }, functionId: "fn", nodeId: "js" } },
    content: { nodes: [], edges: [], functionGraphs: { fn: { nodes: [jsNode("return 1;")], edges: [] } } },
    without: { nodes: [jsNode("return 1;")], edges: [], functionGraphs: { fn: { nodes: [], edges: [] } } },
    read: "return 1;",
    change: "graph",
  },
  {
    name: "a Math Expression formula in a Scene script",
    binding: { source: { kind: "scene", path: "scenes/Main.scene.hasset" }, field: { kind: "graph-node", property: "formula", location: { graph: "logic" }, functionId: null, nodeId: "mx" } },
    content: scene([], { nodes: [mathNode("y = a * 2")], edges: [] }),
    without: scene([], { nodes: [], edges: [] }),
    read: "y = a * 2",
    change: "scene",
  },
  {
    name: "a Math Expression formula in an Animation Graph state",
    binding: { source: { kind: "anim-graph-3d", path: "assets/Hero.animgraph.hasset" }, field: { kind: "graph-node", property: "formula", location: { graph: "anim-state", stateId: "idle" }, functionId: null, nodeId: "mx" } },
    content: animGraph([mathNode("y = a + 1")]),
    without: animGraph([]),
    read: "y = a + 1",
    change: "asset-payload",
  },
  {
    name: "a Scene actor's 3D Text",
    binding: { source: { kind: "scene", path: "scenes/Main.scene.hasset" }, field: { kind: "scene-component", actorId: "sign", componentId: "label" } },
    content: scene([createActor("sign", "Sign", { components: [text3d("label", "Welcome")] })]),
    without: scene([createActor("sign", "Sign", { components: [] })]),
    read: "Welcome",
    change: "scene",
  },
  {
    name: "a Prefab's 2D Rich Text",
    binding: { source: { kind: "prefab", path: "assets/Hud.prefab.hasset" }, field: { kind: "prefab-component", componentId: "rich" } },
    content: { name: "Hud", components: [richText("rich", "<b>Hi</b>")] },
    without: { name: "Hud", components: [] },
    read: "<b>Hi</b>",
    change: "asset-payload",
  },
  {
    name: "a Class's 3D Text inherited from its parent",
    binding: { source: { kind: "graph", path: CHILD_PATH }, field: { kind: "prefab-component", componentId: "label" } },
    content: { nodes: [], edges: [] },
    without: { nodes: [], edges: [] },
    environment: INHERITED,
    read: "Inherited",
    change: "graph",
  },
  {
    name: "a Material Custom GLSL body",
    binding: { source: { kind: "material", path: "assets/Glow.material.hasset" }, field: { kind: "material-node", nodeId: "glsl" } },
    content: { nodes: [{ id: "glsl", type: "custom.glsl", position: { x: 0, y: 0 }, properties: { body: "return a;" } }], edges: [] },
    without: { nodes: [], edges: [] },
    read: "return a;",
    change: "asset-payload",
  },
  {
    name: "a plugin's Description",
    binding: { source: { kind: "plugin-settings", path: "plugins/Tools/plugin.hasset" }, field: { kind: "plugin-setting", setting: "description", pluginGuid: "tools" } },
    content: { pluginGuid: "tools", displayName: "Tools", description: "Old words" },
    without: null,
    read: "Old words",
    change: "asset-payload",
  },
];

describe("Text Editor bindings", () => {
  it.each(ROWS)("reads and writes $name through the document content", ({ binding, content, environment = NO_ENVIRONMENT, read, change }) => {
    const document: TextBindingDocument = { ref: { kind: binding.source.kind, label: "Doc" }, content };
    expect(readTextBinding(binding, document, environment)).toBe(read);
    const edit = writeTextBinding(binding, document, "edited", environment);
    expect(edit?.kind).toBe(change);
    expect(written(edit!, binding.source.kind, binding, environment)).toBe("edited");
  });

  it.each(ROWS.filter((row) => row.without !== null))("finds no field and writes nothing once $name is gone", ({ binding, without, environment = NO_ENVIRONMENT }) => {
    const document: TextBindingDocument = { ref: { kind: binding.source.kind, label: "Doc" }, content: without };
    const bare = { ...environment, openDocuments: [] };
    expect(readTextBinding(binding, document, bare)).toBeUndefined();
    expect(writeTextBinding(binding, document, "edited", bare)).toBeNull();
  });

  it("stores an inherited component as the Class's own override, keeping the parent's untouched", () => {
    const binding = ROWS.find((row) => row.name.includes("inherited"))!.binding;
    const edit = writeTextBinding(binding, { ref: { kind: "graph", label: "Child Class" }, content: { nodes: [], edges: [] } }, "Mine", INHERITED);
    const components = edit?.kind === "graph" ? edit.graph.components ?? [] : [];
    expect(components.map((component) => [component.id, component.properties.text])).toEqual([["label", "Mine"]]);
    expect((INHERITED.openDocuments[0]!.content as SerializedGraph).components![0]!.properties.text).toBe("Inherited");
  });

  it("renames the wire of a renamed Math Expression input in the same write", () => {
    const binding: TextBinding = { source: { kind: "graph", path: CHILD_PATH }, field: { kind: "graph-node", property: "formula", location: { graph: "logic" }, functionId: null, nodeId: "mx" } };
    const content: SerializedGraph = {
      nodes: [node("src", "variables.get", {}), mathNode("y = a + 1")],
      edges: [{ id: "ea", source: "src", target: "mx", sourceHandle: "value", targetHandle: "in_a" }],
    };
    const edit = writeTextBinding(binding, { ref: { kind: "graph", label: "Child Class" }, content }, "y = speed + 1", NO_ENVIRONMENT);
    expect(edit?.kind === "graph" ? edit.graph.edges.map((edge) => edge.targetHandle) : null).toEqual(["in_speed"]);
  });

  it("derives completion names and the live error from the node", () => {
    const js: TextBinding = ROWS[0]!.binding;
    expect(textBindingContext(js, { ref: { kind: "graph", label: "Doc" }, content: ROWS[0]!.content })).toEqual({ names: ["speed", "result"], error: null });
    const math: TextBinding = ROWS[2]!.binding;
    const broken = scene([], { nodes: [mathNode("y = (a")], edges: [] });
    expect(textBindingContext(math, { ref: { kind: "scene", label: "Doc" }, content: broken })?.error)
      .toBe("Line 1, column 7: Expected ')' but found the end of the formula");
  });

  it("keys sessions as the fields did", () => {
    expect(ROWS.map((row) => textFieldKey(row.binding.field))).toEqual([
      "node:js:body",
      "node:js:body",
      "node:mx:formula",
      "node:mx:formula",
      "component:sign:label:text",
      "component:rich:text",
      "component:label:text",
      "node:glsl:body",
      "plugin:description",
    ]);
  });
});
