import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { DocumentEditStack, SetAssetDocumentCommand } from "@haptic/edit";
import {
  GraphInteractionSettingsContext,
  displayPinTypesForGraph,
  pinWithDisplayType,
  pinsAreCompatible,
  type SerializedPin,
} from "@haptic/graph-ui";
import {
  PARTICLE_OUTPUT_NODE_TYPE,
  createDefaultParticleGraphDocument,
  hydrateParticleGraphForEditor,
  particleGraphToSerialized,
  particlePinsAreCompatible,
  validateParticleGraphDocument,
  newParticleNodeProperties,
  normalizeParticleGraphDocument,
  type ParticleGraphDocument,
} from "@haptic/particle-graph";
import docsIndex from "virtual:haptic-docs-index";
import { DocumentationContext } from "@haptic/editor-kit";
import { ValidationProvider, useValidation } from "../context/validation-context";
import { compileOpenGraphs } from "../testing/compile-open-graphs";
import { documentationHost } from "../lib/documentation-index";
import { ParticleGraphEditingProvider } from "../context/particle-graph-editing-context";
import {
  ParticleGraphCanvasPanel,
  ParticleGraphCompilerResultsPanel,
  ParticleGraphDetails,
  ParticleGraphDetailsPanel,
  ParticleGraphPreview,
} from "./particle-graph-panels";

if (typeof window !== "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  Object.defineProperty(window, "PointerEvent", {
    configurable: true,
    writable: true,
    value: PointerEventPolyfill,
  });
}

const DOC_ID = "particle-graph:assets/Embers.particlegraph.hasset";

const store = vi.hoisted(() => {
  let content: Record<string, unknown> = {};
  const listeners = new Set<() => void>();
  return {
    applyAssetDocumentChange: vi.fn(
      async (_id: string, next: Record<string, unknown>, _mergeKey?: string) => {
        void _mergeKey;
        content = next;
        listeners.forEach((listener) => listener());
        return true;
      },
    ),
    getSnapshot: () => content,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset: (next: Record<string, unknown>) => {
      content = next;
      listeners.forEach((listener) => listener());
    },
  };
});

vi.mock("../context/play-context", () => ({ useOptionalPlay: () => null }));
vi.mock("../context/document-context", async () => {
  const { useSyncExternalStore } = await import("react");
  const assets = [
    {
      header: { guid: "mat-surface", name: "Rock", type: "Material", payload: { domain: "surface" } },
      path: "assets/Rock.material.hasset",
    },
    {
      header: { guid: "mat-particle", name: "SparksMat", type: "Material", payload: { domain: "particle" } },
      path: "assets/SparksMat.material.hasset",
    },
    { header: { guid: "tex-clouds", name: "Clouds", type: "Texture", payload: {} }, path: "assets/Clouds.png" },
    { header: { guid: "model-statue", name: "Statue", type: "Model", payload: {} }, path: "assets/Statue.glb" },
    { header: { guid: "em-spark", name: "Spark", type: "ParticleEmitter", payload: {} }, path: "assets/Spark.emitter.hasset" },
    { header: { guid: "pg-smoke", name: "Smoke", type: "ParticleGraph", payload: {} }, path: "assets/Smoke.particlegraph.hasset" },
  ];
  const assetRegistry = {
    list: () => assets,
    getByGuid: (guid: string) => assets.find((asset) => asset.header.guid === guid),
  };
  return (await import("../testing/document-context-mock")).documentContextMock(() => {
    const content = useSyncExternalStore(store.subscribe, store.getSnapshot);
    return {
      activeDocumentId: DOC_ID,
      openDocuments: [
        {
          id: DOC_ID,
          ref: { kind: "particle-graph", path: "assets/Embers.particlegraph.hasset" },
          content,
        },
      ],
      assetRegistry,
      registryEpoch: 0,
      applyAssetDocumentChange: store.applyAssetDocumentChange,
    };
  });
});

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  store.applyAssetDocumentChange.mockClear();
});

const panelProps = {} as IDockviewPanelProps;

/** Details over a real undo stack; `endGesture` stands in for the editor's gesture boundaries. */
function renderDetails(initial: ParticleGraphDocument, selected: string | readonly string[] | null = null) {
  const selectedNodeIds = selected === null ? [] : typeof selected === "string" ? [selected] : selected;
  const stack = new DocumentEditStack<Record<string, unknown>>({
    maxEntries: 50,
    maxBytes: 1_000_000,
  });
  let current = initial;
  let changes = 0;
  function History() {
    const [doc, setDoc] = useState(current);
    current = doc;
    return (
      <ParticleGraphDetails
        document={normalizeParticleGraphDocument(doc)}
        selectedNodeIds={selectedNodeIds}
        onChange={(next, mergeKey) => {
          changes += 1;
          const before = doc as unknown as Record<string, unknown>;
          const after = next as unknown as Record<string, unknown>;
          current = stack.apply(before, new SetAssetDocumentCommand(before, after, mergeKey))
            .doc as unknown as ParticleGraphDocument;
          setDoc(current);
        }}
      />
    );
  }
  // Node and pin descriptions come from the node pages.
  render(
    <DocumentationContext.Provider value={documentationHost(docsIndex)}>
      <History />
    </DocumentationContext.Provider>,
  );
  return { stack, read: () => normalizeParticleGraphDocument(current), changes: () => changes };
}

// Out-of-range numbers commit their clamped value when the field loses focus.
function type(testId: string, value: string) {
  const field = screen.getByTestId(testId);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
}

async function pickOption(testId: string, label: string) {
  fireEvent.click(screen.getByTestId(testId));
  const option = await screen.findByRole("option", { name: label });
  fireEvent.pointerDown(option);
  fireEvent.click(option);
}

function nodeOf(doc: ParticleGraphDocument, id: string) {
  return doc.nodes.find((node) => node.id === id)!;
}

/** The default graph with Multiply → Update Color routed through a Reroute knot. */
function withKnot(): ParticleGraphDocument {
  const doc = createDefaultParticleGraphDocument("Embers");
  return {
    ...doc,
    nodes: [...doc.nodes, { id: "knot", type: "utility.reroute", position: { x: 1100, y: 400 }, properties: {} }],
    edges: [
      ...doc.edges.filter((edge) => edge.id !== "e-multiply-color"),
      { id: "e-multiply-knot", sourceNodeId: "multiply", sourcePinId: "out", targetNodeId: "knot", targetPinId: "in" },
      { id: "e-knot-color", sourceNodeId: "knot", sourcePinId: "out", targetNodeId: "updateColor", targetPinId: "color" },
    ],
  };
}

/** Create → Shape → Apply Velocity → Update Color → Update Position (unwired Position) → Emitter Output. */
function withUnwiredPosition(): ParticleGraphDocument {
  const doc = createDefaultParticleGraphDocument("Embers");
  return {
    ...doc,
    nodes: [
      ...doc.nodes,
      { id: "move", type: "update.position", position: { x: 1220, y: 0 }, properties: {} },
    ],
    edges: [
      ...doc.edges.filter((edge) => edge.targetNodeId !== "output"),
      { id: "e-color-move", sourceNodeId: "updateColor", sourcePinId: "out", targetNodeId: "move", targetPinId: "particle" },
      { id: "e-move-output", sourceNodeId: "move", sourcePinId: "out", targetNodeId: "output", targetPinId: "particle" },
    ],
  };
}

describe("ParticleGraphDetails", () => {
  it("shows the emitter settings and Emit Rate with nothing selected", () => {
    renderDetails(createDefaultParticleGraphDocument("Embers"));
    expect(screen.getByTestId("module-stage-emitter-output").textContent).toContain(
      "Emitter Output",
    );
    for (const id of [
      "material",
      "capacity",
      "loop",
      "duration",
      "prewarm",
      "blendMode",
      "billboard",
      "emitRate",
    ]) {
      expect(screen.getByTestId(`property-${id}`)).toBeTruthy();
    }
    // The unit comes verbatim from the catalog pin.
    expect(screen.getByRole("textbox", { name: "Emit Rate" })).toBeTruthy();
    // Parameters are edited on their Parameter nodes.
    expect(screen.queryByTestId("module-stage-parameters")).toBeNull();
  });

  it("stores Capacity up to 4096 with one undo entry per gesture", () => {
    const history = renderDetails(createDefaultParticleGraphDocument("Embers"));
    type("property-capacity", "1000");
    type("property-capacity", "5000");
    expect(history.read().settings.capacity).toBe(4096);
    expect(history.stack.undoDepth).toBe(1);
    history.stack.endGesture();
    type("property-capacity", "600");
    expect(history.stack.undoDepth).toBe(2);
  });

  it("disables Pre Warm on Once loops", () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    renderDetails({ ...doc, settings: { ...doc.settings, loop: "once" } });
    expect((screen.getByTestId("property-prewarm") as HTMLInputElement).disabled).toBe(true);
  });

  it("hides Emit Rate once a value feeds it", () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    renderDetails({
      ...doc,
      nodes: [...doc.nodes, { id: "rate", type: "const.float", position: { x: 0, y: 400 }, properties: { value: [12] } }],
      edges: [
        ...doc.edges,
        { id: "e-rate", sourceNodeId: "rate", sourcePinId: "out", targetNodeId: "output", targetPinId: "emitRate" },
      ],
    });
    expect(screen.getByTestId("property-capacity")).toBeTruthy();
    expect(screen.queryByTestId("property-emitRate")).toBeNull();
  });

  it("picks only particle Materials", async () => {
    const history = renderDetails(createDefaultParticleGraphDocument("Embers"));
    fireEvent.click(screen.getByTestId("property-material"));
    await waitFor(() => expect(screen.getByTestId("search-item-mat-particle")).toBeTruthy());
    expect(screen.queryByTestId("search-item-mat-surface")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-mat-particle"));
    expect(history.read().materialGuid).toBe("mat-particle");
  });

  it("explains the selected node in its heading's tooltip, not as text in the Inspector", () => {
    renderDetails(createDefaultParticleGraphDocument("Embers"), "create");
    const stage = screen.getByTestId("module-stage-node");
    expect(stage.textContent).not.toContain("Starts the Particle chain");
    const heading = within(stage).getByText("Create Particle");
    expect(heading.closest("[data-label-hint]")).toBeTruthy();
    fireEvent.pointerDown(heading, { pointerType: "touch" });
    fireEvent.click(heading);
    expect(document.querySelector('[data-slot="tooltip-content"][data-open]')?.textContent).toContain("Starts the Particle chain");
  });

  it("edits a node's unconnected inputs within the pin range, one undo entry per gesture", () => {
    const history = renderDetails(createDefaultParticleGraphDocument("Embers"), "create");
    expect(screen.getByTestId("module-stage-node").textContent).toContain("Create Particle");
    expect(screen.getByRole("textbox", { name: "Lifetime" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Angle" })).toBeTruthy();
    type("property-lifetime", "2");
    type("property-lifetime", "0");
    expect(nodeOf(history.read(), "create").properties["default:lifetime"]).toEqual([0.01]);
    expect(history.stack.undoDepth).toBe(1);
    history.stack.endGesture();
    type("property-size", "0.5");
    expect(nodeOf(history.read(), "create").properties["default:size"]).toEqual([0.5]);
    expect(history.stack.undoDepth).toBe(2);
  });

  it("leaves wired inputs to the graph", () => {
    renderDetails(createDefaultParticleGraphDocument("Embers"), "updateColor");
    expect(screen.getByTestId("module-stage-node").textContent).toContain("Update Color");
    expect(screen.queryByTestId("property-color")).toBeNull();
  });

  it("picks a Noise Texture and clears it back to the built-in noise", async () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes.push({ id: "noise", type: "update.noise", position: { x: 0, y: 0 }, properties: { textureGuid: null } });
    const history = renderDetails(doc, "noise");
    expect(screen.getByTestId("property-textureGuid").textContent).toContain("Built-In Noise");
    fireEvent.click(screen.getByTestId("property-textureGuid"));
    await waitFor(() => expect(screen.getByTestId("search-item-tex-clouds")).toBeTruthy());
    expect(screen.queryByTestId("search-item-mat-particle")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-tex-clouds"));
    expect(nodeOf(history.read(), "noise").properties.textureGuid).toBe("tex-clouds");
    expect(screen.getByTestId("property-textureGuid").textContent).toContain("Clouds");
  });

  it("shows a Mesh Shape's Model row under Source only for the Model source and picks only Models", async () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes = doc.nodes.map((entry) => entry.id === "shape"
      ? { ...entry, type: "shape.mesh", properties: { source: "ownerMesh", modelGuid: null, useMeshNormals: true, useMeshColor: false } }
      : entry);
    const history = renderDetails(doc, "shape");
    expect(screen.getByTestId("module-stage-node").textContent).toContain("Mesh Shape");
    expect(screen.queryByTestId("property-modelGuid")).toBeNull();
    expect(screen.getByTestId("property-useMeshNormals")).toBeTruthy();
    await pickOption("property-source", "Model");
    expect(nodeOf(history.read(), "shape").properties.source).toBe("model");
    const rows = ["property-source", "property-modelGuid", "property-useMeshNormals", "property-useMeshColor"];
    const order = [...screen.getByTestId("module-stage-node").querySelectorAll("[data-testid^='property-']")]
      .map((element) => element.getAttribute("data-testid")).filter((id) => rows.includes(id!));
    expect(order).toEqual(rows);
    expect(screen.getByTestId("property-modelGuid").textContent).toContain("No Model");
    fireEvent.click(screen.getByTestId("property-modelGuid"));
    await waitFor(() => expect(screen.getByTestId("search-item-model-statue")).toBeTruthy());
    expect(screen.queryByTestId("search-item-tex-clouds")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-model-statue"));
    expect(nodeOf(history.read(), "shape").properties.modelGuid).toBe("model-statue");
    expect(screen.getByTestId("property-modelGuid").textContent).toContain("Statue");
  });

  it("edits a Sprite Sheet's grid and keeps its cells within it", () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes.push({ id: "sheet", type: "sprite.setup", position: { x: 0, y: 0 }, properties: newParticleNodeProperties("sprite.setup") });
    const history = renderDetails(doc, "sheet");
    expect(screen.getByTestId("module-stage-node").textContent).toContain("Sprite Sheet");
    expect(screen.getByText("Cells are numbered from 0 at the top left, left to right, then row by row downwards.")).toBeTruthy();
    type("property-columns", "2");
    expect(nodeOf(history.read(), "sheet").properties).toMatchObject({ columns: 2, rows: 4, startCell: 0, endCell: 7 });
    type("property-startCell", "12");
    expect(nodeOf(history.read(), "sheet").properties).toMatchObject({ startCell: 7, endCell: 7 });
    type("property-framesPerSecond", "12");
    expect(nodeOf(history.read(), "sheet").properties.framesPerSecond).toBe(12);
  });

  it("picks a Spawn Emitter's emitter, edits its settings and wires a Condition preset", async () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes.push({ id: "spawn", type: "trigger.spawn", position: { x: 0, y: 0 }, properties: newParticleNodeProperties("trigger.spawn") });
    const history = renderDetails(doc, "spawn");
    expect(screen.getByTestId("module-stage-node").textContent).toContain("Spawn Emitter");
    expect(screen.getByTestId("property-emitterGuid").textContent).toContain("No Emitter");
    fireEvent.click(screen.getByTestId("property-emitterGuid"));
    await waitFor(() => expect(screen.getByTestId("search-item-pg-smoke")).toBeTruthy());
    expect(screen.getByTestId("search-item-em-spark")).toBeTruthy();
    expect(screen.queryByTestId("search-item-tex-clouds")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-em-spark"));
    expect(nodeOf(history.read(), "spawn").properties.emitterGuid).toBe("em-spark");
    type("property-limit", "3");
    expect(nodeOf(history.read(), "spawn").properties.limit).toBe(3);
    fireEvent.click(screen.getByTestId("particle-spawn-preset-death"));
    const wired = history.read();
    const into = wired.edges.find((edge) => edge.targetNodeId === "spawn" && edge.targetPinId === "condition")!;
    expect(nodeOf(wired, into.sourceNodeId).type).toBe("logic.condition");
  });

  it("sets a Local Variable's Scope and explains it", async () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes.push({ id: "keep", type: "utility.localVariable", position: { x: 0, y: 0 }, properties: { scope: "particle" } });
    const history = renderDetails(doc, "keep");
    expect(screen.getByText("One value per particle, read the first time and kept for its whole life.")).toBeTruthy();
    await pickOption("property-scope", "Loop");
    expect(nodeOf(history.read(), "keep").properties.scope).toBe("loop");
  });

  it("switches Create Particle's Angle to degrees, converting the authored value", async () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes = doc.nodes.map((entry) => entry.id === "create"
      ? { ...entry, properties: { ...entry.properties, angleUnit: "radians", "default:angle": [Math.PI / 2] } } : entry);
    const history = renderDetails(doc, "create");
    await pickOption("property-angleUnit", "Degrees");
    const create = nodeOf(history.read(), "create");
    expect(create.properties.angleUnit).toBe("degrees");
    expect(create.properties["default:angle"]).toEqual([90]);
    // The field keeps its label and edits degrees.
    expect(screen.getByRole("textbox", { name: "Angle" })).toBeTruthy();
    type("property-angle", "45");
    expect(nodeOf(history.read(), "create").properties["default:angle"]).toEqual([45]);
  });

  it("edits a Parameter node's own parameter, keeping its name unique", async () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.parameters = [
      { id: "heat", name: "Heat", type: "float", defaultValue: [1] },
      { id: "tint", name: "Tint", type: "color", defaultValue: [1, 0, 0, 1] },
    ];
    doc.nodes.push(
      { id: "a", type: "input.parameter", position: { x: 0, y: 0 }, properties: { parameterId: "heat", valueType: "float" } },
      { id: "b", type: "input.parameter", position: { x: 0, y: 100 }, properties: { parameterId: "tint", valueType: "color" } },
    );
    const history = renderDetails(doc, "a");
    // One node per parameter: no picker for another one.
    expect(screen.queryByTestId("property-parameterId")).toBeNull();
    // A taken name gets the first free suffix; a fresh one is trimmed and kept.
    type("property-parameterName", "Tint");
    expect(history.read().parameters[0]!.name).toBe("Tint_1");
    type("property-parameterName", "  Glow ");
    expect(history.read().parameters[0]!.name).toBe("Glow");
    type("property-parameterDefault", "3");
    expect(history.read().parameters[0]!.defaultValue).toEqual([3]);
    await pickOption("property-parameterType", "Vector2");
    expect(history.read().parameters[0]).toMatchObject({ type: "vec2", defaultValue: [3, 3] });
    expect(nodeOf(history.read(), "a").properties.valueType).toBe("vec2");
  });

  it("explains a Parameter node whose parameter is missing", () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes.push({ id: "lost", type: "input.parameter", position: { x: 0, y: 0 }, properties: { parameterId: "gone", valueType: "float" } });
    renderDetails(doc, "lost");
    expect(screen.getByTestId("particle-parameter-missing").textContent).toBe(
      "Its parameter is missing. Convert the node to a Constant or delete it.",
    );
    expect(screen.queryByTestId("property-parameterName")).toBeNull();
  });

  it("edits Gradient stops for its value type", async () => {
    const history = renderDetails(createDefaultParticleGraphDocument("Embers"), "gradient");
    expect(screen.getByRole("button", { name: "Add Stop" })).toBeTruthy();

    await pickOption("property-valueType", "Float");
    const float = nodeOf(history.read(), "gradient");
    expect(float.properties.valueType).toBe("float");
    expect((float.properties.stops as Array<{ value: number[] }>).every((stop) => stop.value.length === 1)).toBe(true);
    expect(screen.getByRole("button", { name: "Add Key" })).toBeTruthy();

    // Float stops splat into the new width; editing one axis keeps the others.
    await pickOption("property-valueType", "Vector3");
    type("property-stop-0-value-y", "2");
    const stops = nodeOf(history.read(), "gradient").properties.stops as Array<{
      position: number;
      value: number[];
    }>;
    expect(stops[0]).toEqual({ position: 0, value: [1, 2, 1] });
  });

  it("moves a vector Gradient stop once, where its typed Position ends, past the stops on the way", () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    const stops = [{ position: 0, value: [1, 0, 0] }, { position: 0.5, value: [2, 0, 0] }, { position: 1, value: [3, 0, 0] }];
    nodeOf(doc, "gradient").properties = { ...nodeOf(doc, "gradient").properties, valueType: "vec3", stops };
    const history = renderDetails(doc, "gradient");
    const field = screen.getByTestId("property-stop-2-position");
    for (const value of ["0", "0.", "0.7", "0.75"]) fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
    expect(nodeOf(history.read(), "gradient").properties.stops).toEqual([stops[0], stops[1], { position: 0.75, value: [3, 0, 0] }]);
    expect(history.changes()).toBe(1);
  });
});

describe("ParticleGraphDetails with several nodes selected", () => {
  /** A Condition and a Multiply: both have A and B; B defaults to 0 on the Condition and 1 on the Multiply. */
  function conditionAndMultiply(): ParticleGraphDocument {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes.push(
      { id: "condition", type: "logic.condition", position: { x: 0, y: 0 }, properties: {} },
      { id: "times", type: "math.multiply", position: { x: 0, y: 200 }, properties: {} },
    );
    return doc;
  }

  it("shows the inputs a Condition and a Multiply share, Mixed Values where they differ, and nothing only one has", () => {
    renderDetails(conditionAndMultiply(), ["condition", "times"]);
    expect(screen.getByTestId("module-stage-node").textContent).toContain("2 Nodes");
    expect(screen.getByTestId<HTMLInputElement>("property-a").value).toBe("0");
    expect(screen.getByTestId<HTMLInputElement>("property-b").value).toBe("Mixed Values");
    for (const conditionOnly of ["property-test", "property-epsilon", "property-whenTrue"]) {
      expect(screen.queryByTestId(conditionOnly)).toBeNull();
    }
  });

  it("adds typed math to each node's own value as one change and one undo entry", () => {
    const history = renderDetails(conditionAndMultiply(), ["condition", "times"]);
    const b = screen.getByTestId("property-b");
    fireEvent.focus(b);
    fireEvent.change(b, { target: { value: "Mixed Values+4" } });
    expect(history.changes()).toBe(1);
    expect(nodeOf(history.read(), "condition").properties["default:b"]).toEqual([4]);
    expect(nodeOf(history.read(), "times").properties["default:b"]).toEqual([5]);
    fireEvent.blur(b);
    expect(history.stack.undoDepth).toBe(1);
  });

  it("hides Min and Max when one Random Range is a Float and the other a Vector3", () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes.push(
      { id: "float", type: "random.range", position: { x: 0, y: 0 }, properties: newParticleNodeProperties("random.range") },
      { id: "vector", type: "random.range", position: { x: 0, y: 200 }, properties: { ...newParticleNodeProperties("random.range"), valueType: "vec3" } },
    );
    renderDetails(doc, ["float", "vector"]);
    expect(screen.getByTestId("property-valueType").textContent).toContain("Mixed Values");
    expect(screen.getByTestId("property-lock")).toBeTruthy();
    expect(screen.queryByTestId("property-min")).toBeNull();
    expect(screen.queryByTestId("property-max")).toBeNull();
  });

  it("picks one Noise Texture for every selected Noise node", async () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes.push(
      { id: "noise", type: "update.noise", position: { x: 0, y: 0 }, properties: { textureGuid: null } },
      { id: "noise2", type: "update.noise", position: { x: 0, y: 200 }, properties: { textureGuid: null } },
    );
    const history = renderDetails(doc, ["noise", "noise2"]);
    fireEvent.click(screen.getByTestId("property-textureGuid"));
    fireEvent.click(await screen.findByTestId("search-item-tex-clouds"));
    expect(history.changes()).toBe(1);
    expect(nodeOf(history.read(), "noise").properties.textureGuid).toBe("tex-clouds");
    expect(nodeOf(history.read(), "noise2").properties.textureGuid).toBe("tex-clouds");
  });
});

describe("Particle Graph Reroute knots on the canvas", () => {
  /** Vector3 → a → b → Update Direction, a knot only wired into Update Size, and a loose knot. */
  function canvas() {
    const doc = createDefaultParticleGraphDocument("Embers");
    const at = { x: 0, y: 0 };
    doc.nodes.push(
      { id: "up", type: "const.vec3", position: at, properties: { value: [0, 1, 0] } },
      { id: "a", type: "utility.reroute", position: at, properties: {} },
      { id: "b", type: "utility.reroute", position: at, properties: {} },
      { id: "dir", type: "update.direction", position: at, properties: {} },
      { id: "s", type: "utility.reroute", position: at, properties: {} },
      { id: "size", type: "update.size", position: at, properties: {} },
      { id: "loose", type: "utility.reroute", position: at, properties: {} },
      { id: "tint", type: "const.color", position: at, properties: { value: [1, 1, 1, 1] } },
      { id: "one", type: "const.float", position: at, properties: { value: [1] } },
    );
    doc.edges.push(
      { id: "w1", sourceNodeId: "up", sourcePinId: "out", targetNodeId: "a", targetPinId: "in" },
      { id: "w2", sourceNodeId: "a", sourcePinId: "out", targetNodeId: "b", targetPinId: "in" },
      { id: "w3", sourceNodeId: "b", sourcePinId: "out", targetNodeId: "dir", targetPinId: "direction" },
      { id: "w4", sourceNodeId: "s", sourcePinId: "out", targetNodeId: "size", targetPinId: "size" },
    );
    const graph = hydrateParticleGraphForEditor(particleGraphToSerialized(doc));
    const display = displayPinTypesForGraph(graph.nodes, graph.edges);
    /** A pin as the canvas connects it: its declared pin with the type its wires give it. */
    const pinOf = (nodeId: string, pinId: string) => {
      const pins = graph.nodes.find((node) => node.id === nodeId)!.data.__pins as SerializedPin[];
      return pinWithDisplayType(pins.find((pin) => pin.id === pinId)!, display.get(`${nodeId}\0${pinId}`));
    };
    const connects = (source: SerializedPin, target: SerializedPin) =>
      pinsAreCompatible(source, target, particlePinsAreCompatible);
    return { pinOf, connects };
  }

  it("take the type wired into them on both pins, through a chain, or the type of the input they feed", () => {
    const { pinOf } = canvas();
    for (const [nodeId, pinId] of [["a", "in"], ["a", "out"], ["b", "in"], ["b", "out"]] as const) {
      expect(pinOf(nodeId, pinId).type, `${nodeId}.${pinId}`).toEqual({ kind: "vec3" });
    }
    expect(pinOf("s", "in").type).toEqual({ kind: "float" });
    expect(pinOf("loose", "out").type).toEqual({ kind: "resolvingWildcard" });
  });

  it("take a Float wired into a knot that feeds a Vector3 input, and still build", () => {
    // Float constant → k1 → k2 → Update Direction's Direction (Vector3), wired target side first; Float → k3 → Add's A.
    const doc = createDefaultParticleGraphDocument("Embers");
    const at = { x: 0, y: 0 };
    doc.nodes.push(
      { id: "one", type: "const.float", position: at, properties: { value: [1] } },
      { id: "k1", type: "utility.reroute", position: at, properties: {} },
      { id: "k2", type: "utility.reroute", position: at, properties: {} },
      { id: "dir", type: "update.direction", position: at, properties: {} },
      { id: "k3", type: "utility.reroute", position: at, properties: {} },
      { id: "add", type: "math.add", position: at, properties: {} },
    );
    // Update Direction joins the spine between Apply Velocity and Update Color.
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-velocity-color");
    doc.edges.push(
      { id: "s1", sourceNodeId: "velocity", sourcePinId: "out", targetNodeId: "dir", targetPinId: "particle" },
      { id: "s2", sourceNodeId: "dir", sourcePinId: "out", targetNodeId: "updateColor", targetPinId: "particle" },
      { id: "w1", sourceNodeId: "k1", sourcePinId: "out", targetNodeId: "k2", targetPinId: "in" },
      { id: "w2", sourceNodeId: "k2", sourcePinId: "out", targetNodeId: "dir", targetPinId: "direction" },
      { id: "w3", sourceNodeId: "one", sourcePinId: "out", targetNodeId: "k1", targetPinId: "in" },
      { id: "w4", sourceNodeId: "one", sourcePinId: "out", targetNodeId: "k3", targetPinId: "in" },
      { id: "w5", sourceNodeId: "k3", sourcePinId: "out", targetNodeId: "add", targetPinId: "a" },
    );
    const graph = hydrateParticleGraphForEditor(particleGraphToSerialized(doc));
    const display = displayPinTypesForGraph(graph.nodes, graph.edges);
    for (const key of ["k1\0in", "k1\0out", "k2\0in", "k2\0out", "k3\0in", "k3\0out"]) {
      expect(display.get(key), key).toEqual({ kind: "float" });
    }
    expect(validateParticleGraphDocument(doc).filter((entry) => entry.severity === "error")).toEqual([]);
  });

  it("carry one type at a time: a loose knot takes any pin, a typed one only what that type connects to", () => {
    const { pinOf, connects } = canvas();
    expect(connects(pinOf("tint", "out"), pinOf("loose", "in"))).toBe(true);
    expect(connects(pinOf("create", "out"), pinOf("loose", "in"))).toBe(true);
    expect(connects(pinOf("loose", "out"), pinOf("updateColor", "color"))).toBe(true);
    // b carries a Vector3.
    expect(connects(pinOf("b", "out"), pinOf("updateColor", "color"))).toBe(false);
    expect(connects(pinOf("b", "out"), pinOf("size", "particle"))).toBe(false);
    expect(connects(pinOf("tint", "out"), pinOf("a", "in"))).toBe(false);
    // A Float splats into the Vector3, as it does on a direct wire.
    expect(connects(pinOf("one", "out"), pinOf("a", "in"))).toBe(true);
  });

  it("show no Inspector rows for a selected knot", () => {
    renderDetails(withKnot(), "knot");
    expect(screen.getByTestId("module-stage-node").textContent).toContain("Reroute");
    expect(screen.queryAllByTestId(/^property-/)).toEqual([]);
  });
});

describe("ParticleGraphPreview", () => {
  it("explains an empty Preview while the graph has never validated", () => {
    render(
      <ParticleGraphPreview
        document={createDefaultParticleGraphDocument("Embers")}
        previewDocument={null}
        errorCount={2}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("particle-preview-graph-errors").textContent).toContain(
      "Graph Has Errors",
    );
    expect(screen.queryByTestId("particle-graph-preview-canvas")).toBeNull();
  });

  it("keeps the last build with a notice and picks a Material from No Material", async () => {
    const onChange = vi.fn();
    const doc = createDefaultParticleGraphDocument("Embers");
    render(
      <ParticleGraphPreview
        document={doc}
        previewDocument={doc}
        errorCount={2}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId("particle-graph-preview-stale").textContent).toBe(
      "Graph has 2 errors. Preview shows the last valid build.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Pick Material" }));
    await waitFor(() => expect(screen.getByTestId("search-item-mat-particle")).toBeTruthy());
    expect(screen.queryByTestId("search-item-mat-surface")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-mat-particle"));
    expect(onChange.mock.calls.at(-1)![0].materialGuid).toBe("mat-particle");
  });
});

describe("Particle Graph document panels", () => {
  function renderPanels(doc: ParticleGraphDocument, panels: "canvas" | "details") {
    store.reset(doc as unknown as Record<string, unknown>);
    // Tap-to-connect is an opt-in Accessibility setting; the canvas tests tap pins.
    return render(
      <GraphInteractionSettingsContext.Provider
        value={{ assistantEnabled: true, assistantDistance: 48, shakeEnabled: true, tapToConnectEnabled: true }}
      >
      <ValidationProvider scopeKey={DOC_ID}>
      <ValidationProbe />
      <ParticleGraphEditingProvider documentId={DOC_ID}>
        {panels === "canvas" ? (
          <ParticleGraphCanvasPanel {...panelProps} />
        ) : (
          <>
            <ParticleGraphDetailsPanel {...panelProps} />
            <ParticleGraphCompilerResultsPanel {...panelProps} />
          </>
        )}
      </ParticleGraphEditingProvider>
      </ValidationProvider>
      </GraphInteractionSettingsContext.Provider>,
    );
  }

  let validation!: ReturnType<typeof useValidation>;
  function ValidationProbe() {
    validation = useValidation();
    return null;
  }
  /** Compiles the open graph as the toolbar does. */
  const compile = () => compileOpenGraphs(validation, [
    { id: DOC_ID, ref: { kind: "particle-graph", path: "assets/Embers.particlegraph.hasset" }, content: store.getSnapshot() },
  ]);

  /** A canvas pin handle: inputs sit on the left, outputs on the right. */
  function pinHandle(container: HTMLElement, nodeId: string, pinId: string, side: "left" | "right") {
    return container.querySelector(`[data-id="${nodeId}"] [data-handleid="${pinId}"][data-handlepos="${side}"]`);
  }

  function links(graph: ParticleGraphDocument) {
    return graph.edges
      .map((edge) => `${edge.sourceNodeId}.${edge.sourcePinId} > ${edge.targetNodeId}.${edge.targetPinId}`)
      .sort();
  }

  it("rings the pin a diagnostic names on the canvas", async () => {
    const { container } = renderPanels(withUnwiredPosition(), "canvas");
    const error = () => container.querySelector('[data-id="move"] [data-handleid="position"]')?.getAttribute("data-error");
    await waitFor(() => expect(pinHandle(container, "move", "position", "left")).not.toBeNull());
    expect(error()).toBeNull();
    await compile();
    await waitFor(() => expect(error()).toBe("true"));
    expect(
      container
        .querySelector('[data-id="move"] [data-handleid="particle"]')
        ?.getAttribute("data-error"),
    ).toBeNull();
  });

  it("rewires a linked Particle output with one tap-to-connect that one Undo reverts", async () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes.push({ id: "fade", type: "update.basicColor", position: { x: 1280, y: 300 }, properties: {} });
    const { container } = renderPanels(doc, "canvas");
    await waitFor(() => expect(pinHandle(container, "fade", "particle", "left")).not.toBeNull());

    fireEvent.click(pinHandle(container, "velocity", "out", "right")!);
    fireEvent.click(pinHandle(container, "fade", "particle", "left")!);

    // Replay each commit on a real undo stack, as the document context does.
    const stack = new DocumentEditStack<Record<string, unknown>>({ maxEntries: 50, maxBytes: 1_000_000 });
    let current = doc as unknown as Record<string, unknown>;
    for (const [, next, mergeKey] of store.applyAssetDocumentChange.mock.calls) {
      current = stack.apply(current, new SetAssetDocumentCommand(current, next, mergeKey)).doc;
    }
    expect(links(normalizeParticleGraphDocument(current))).toEqual([
      "create.out > shape.particle",
      "gradient.out > multiply.b",
      "initialColor.out > multiply.a",
      "multiply.out > updateColor.color",
      "normalizedAge.out > gradient.ratio",
      "shape.out > velocity.particle",
      "updateColor.out > output.particle",
      "velocity.out > fade.particle",
    ]);
    const undone = stack.undo(current)!.doc;
    expect(links(normalizeParticleGraphDocument(undone))).toEqual(links(doc));
  });

  it("keeps a linked value output's wire when a tap-to-connect adds another", async () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes.push({ id: "grow", type: "update.size", position: { x: 1280, y: 300 }, properties: {} });
    const { container } = renderPanels(doc, "canvas");
    await waitFor(() => expect(pinHandle(container, "grow", "size", "left")).not.toBeNull());

    fireEvent.click(pinHandle(container, "normalizedAge", "out", "right")!);
    fireEvent.click(pinHandle(container, "grow", "size", "left")!);

    expect(links(normalizeParticleGraphDocument(store.getSnapshot()))).toEqual([
      "create.out > shape.particle",
      "gradient.out > multiply.b",
      "initialColor.out > multiply.a",
      "multiply.out > updateColor.color",
      "normalizedAge.out > gradient.ratio",
      "normalizedAge.out > grow.size",
      "shape.out > velocity.particle",
      "updateColor.out > output.particle",
      "velocity.out > updateColor.particle",
    ]);
  });

  it("converts a Constant to a Parameter and back from the node menu, keeping its wire", async () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.nodes.push({ id: "life", type: "const.float", position: { x: 0, y: 400 }, properties: { value: [2.5] } });
    doc.edges.push({ id: "life-create", sourceNodeId: "life", sourcePinId: "out", targetNodeId: "create", targetPinId: "lifetime" });
    const { container } = renderPanels(doc, "canvas");
    const header = async () => {
      await waitFor(() => expect(container.querySelector('[data-id="life"]')).not.toBeNull());
      return container.querySelector('[data-id="life"]')!.firstElementChild!;
    };
    fireEvent.contextMenu(await header());
    fireEvent.click(await screen.findByTestId("particle-graph-convert-to-parameter"));
    const converted = normalizeParticleGraphDocument(store.applyAssetDocumentChange.mock.calls.at(-1)![1]);
    expect(converted.parameters).toEqual([
      { id: expect.any(String), name: "Parameter", type: "float", defaultValue: [2.5] },
    ]);
    expect(nodeOf(converted, "life")).toMatchObject({
      type: "input.parameter",
      properties: { parameterId: converted.parameters[0]!.id },
    });
    expect(links(converted)).toEqual(links(doc));

    await waitFor(() => expect(container.querySelector('[data-id="life"]')?.textContent).toContain("Parameter"));
    fireEvent.contextMenu(await header());
    fireEvent.click(await screen.findByTestId("particle-graph-convert-to-constant"));
    const back = normalizeParticleGraphDocument(store.applyAssetDocumentChange.mock.calls.at(-1)![1]);
    expect(back.parameters).toEqual([]);
    expect(nodeOf(back, "life")).toMatchObject({ type: "const.float", properties: { value: [2.5] } });
    expect(links(back)).toEqual(links(doc));
  });

  it("gives a duplicated Parameter node its own parameter", async () => {
    const doc = createDefaultParticleGraphDocument("Embers");
    doc.parameters = [{ id: "heat", name: "Heat", type: "float", defaultValue: [2] }];
    doc.nodes.push({ id: "heat-node", type: "input.parameter", position: { x: 0, y: 400 }, properties: { parameterId: "heat", valueType: "float" } });
    const { container } = renderPanels(doc, "canvas");
    await waitFor(() => expect(container.querySelector('[data-id="heat-node"]')).not.toBeNull());
    fireEvent.contextMenu(container.querySelector('[data-id="heat-node"]')!.firstElementChild!);
    fireEvent.click(await screen.findByRole("menuitem", { name: /Duplicate/ }));
    const duplicated = normalizeParticleGraphDocument(store.applyAssetDocumentChange.mock.calls.at(-1)![1]);
    expect(duplicated.parameters.map(({ name, type, defaultValue }) => ({ name, type, defaultValue }))).toEqual([
      { name: "Heat", type: "float", defaultValue: [2] },
      { name: "Heat_1", type: "float", defaultValue: [2] },
    ]);
    const readers = duplicated.nodes.filter((node) => node.type === "input.parameter");
    expect(readers.map((node) => node.properties.parameterId)).toEqual(duplicated.parameters.map((parameter) => parameter.id));
  });

  describe("renaming a Parameter node on its header", () => {
    /** Heat and Glow, each read by its own Parameter node, and a Float constant. */
    function withParameters(): ParticleGraphDocument {
      const doc = createDefaultParticleGraphDocument("Embers");
      doc.parameters = [
        { id: "heat", name: "Heat", type: "float", defaultValue: [2] },
        { id: "glow", name: "Glow", type: "float", defaultValue: [1] },
      ];
      doc.nodes.push(
        { id: "heat-node", type: "input.parameter", position: { x: 0, y: 400 }, properties: { parameterId: "heat", valueType: "float" } },
        { id: "glow-node", type: "input.parameter", position: { x: 0, y: 600 }, properties: { parameterId: "glow", valueType: "float" } },
        { id: "life", type: "const.float", position: { x: 0, y: 800 }, properties: { value: [1] } },
      );
      return doc;
    }

    async function titleOf(container: HTMLElement, nodeId: string) {
      await waitFor(() => expect(container.querySelector(`[data-id="${nodeId}"] [data-node-title]`)).not.toBeNull());
      return container.querySelector(`[data-id="${nodeId}"] [data-node-title]`)!;
    }

    function parameterNames() {
      return normalizeParticleGraphDocument(store.getSnapshot()).parameters.map((entry) => entry.name);
    }

    it("renames the parameter from a title double-click as one change", async () => {
      const { container } = renderPanels(withParameters(), "canvas");
      fireEvent.doubleClick(await titleOf(container, "heat-node"));
      const field = await screen.findByTestId("graph-node-rename");
      expect((field as HTMLInputElement).value).toBe("Heat");
      fireEvent.change(field, { target: { value: "Ember Heat" } });
      fireEvent.keyDown(field, { key: "Enter" });
      expect(store.applyAssetDocumentChange).toHaveBeenCalledTimes(1);
      expect(parameterNames()).toEqual(["Ember Heat", "Glow"]);
      await waitFor(() => expect(screen.queryByTestId("graph-node-rename")).toBeNull());
      expect((await titleOf(container, "heat-node")).textContent).toContain("Ember Heat");
    });

    it("keeps names unique, and Escape keeps the name", async () => {
      const { container } = renderPanels(withParameters(), "canvas");
      fireEvent.doubleClick(await titleOf(container, "glow-node"));
      const field = await screen.findByTestId("graph-node-rename");
      fireEvent.change(field, { target: { value: "Heat" } });
      fireEvent.keyDown(field, { key: "Enter" });
      expect(parameterNames()).toEqual(["Heat", "Heat_1"]);

      fireEvent.doubleClick(await titleOf(container, "heat-node"));
      const again = await screen.findByTestId("graph-node-rename");
      fireEvent.change(again, { target: { value: "Cold" } });
      fireEvent.keyDown(again, { key: "Escape" });
      await waitFor(() => expect(screen.queryByTestId("graph-node-rename")).toBeNull());
      expect(store.applyAssetDocumentChange).toHaveBeenCalledTimes(1);
      expect(parameterNames()).toEqual(["Heat", "Heat_1"]);
    });

    it("starts from the node menu's Rename, and only on Parameter nodes", async () => {
      const { container } = renderPanels(withParameters(), "canvas");
      fireEvent.doubleClick(await titleOf(container, "life"));
      fireEvent.contextMenu((await titleOf(container, "life")).parentElement!);
      await screen.findByTestId("particle-graph-convert-to-parameter");
      expect(screen.queryByTestId("particle-graph-rename")).toBeNull();
      expect(screen.queryByTestId("graph-node-rename")).toBeNull();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

      fireEvent.contextMenu((await titleOf(container, "glow-node")).parentElement!);
      fireEvent.click(await screen.findByTestId("particle-graph-rename"));
      const field = await screen.findByTestId("graph-node-rename");
      fireEvent.change(field, { target: { value: "Shine" } });
      fireEvent.keyDown(field, { key: "Enter" });
      expect(parameterNames()).toEqual(["Heat", "Shine"]);
    });
  });

  it("declares a new parameter for an Add Node Parameter entry", async () => {
    renderPanels(createDefaultParticleGraphDocument("Embers"), "canvas");
    fireEvent.click(await screen.findByTestId("graph-add-node"));
    fireEvent.change(screen.getByTestId("node-palette-search"), { target: { value: "Color Parameter" } });
    fireEvent.click(screen.getByTestId("node-palette-item-input.parameter:new:color"));
    const added = normalizeParticleGraphDocument(store.applyAssetDocumentChange.mock.calls.at(-1)![1]);
    expect(added.parameters).toEqual([
      { id: expect.any(String), name: "Parameter", type: "color", defaultValue: [1, 1, 1, 1] },
    ]);
    const node = added.nodes.find((entry) => entry.type === "input.parameter")!;
    expect(node.properties).toEqual({ parameterId: added.parameters[0]!.id, valueType: "color" });
  });

  it("adds a Reroute from Add Node and builds a wire through one as the direct wire", async () => {
    const { container } = renderPanels(withKnot(), "canvas");
    await waitFor(() => expect(container.querySelector('[data-id="knot"] [data-node-kind="reroute"]')).not.toBeNull());
    fireEvent.click(await screen.findByTestId("graph-add-node"));
    fireEvent.change(screen.getByTestId("node-palette-search"), { target: { value: "knot" } });
    fireEvent.click(screen.getByTestId("node-palette-item-utility.reroute"));
    const added = normalizeParticleGraphDocument(store.applyAssetDocumentChange.mock.calls.at(-1)![1]);
    const knots = added.nodes.filter((node) => node.type === "utility.reroute");
    expect(knots.map((node) => node.properties)).toEqual([{}, {}]);
    expect(links(added)).toEqual(links(withKnot()));
    cleanup();

    renderPanels(withKnot(), "details");
    await compile();
    expect(screen.queryAllByTestId(/^particle-graph-diagnostic-/).map((row) => row.getAttribute("data-testid")))
      .toEqual(["particle-graph-diagnostic-particle.missingMaterial"]);
  });

  it("lists a problem after a compile, clears it once fixed, and holds it back when it comes back", async () => {
    const rows = () => screen.queryAllByTestId("particle-graph-diagnostic-particle.missingInput").length;
    renderPanels(withUnwiredPosition(), "details");
    expect(rows()).toBe(0);
    await compile();
    expect(rows()).toBe(1);
    act(() => store.reset(createDefaultParticleGraphDocument("Embers") as unknown as Record<string, unknown>));
    expect(rows()).toBe(0);
    act(() => store.reset(withUnwiredPosition() as unknown as Record<string, unknown>));
    expect(rows()).toBe(0);
  });

  it("shows a diagnostic's node in Details when its row is tapped", async () => {
    renderPanels(withUnwiredPosition(), "details");
    await compile();
    expect(screen.getByTestId("module-stage-emitter-output")).toBeTruthy();
    const row = screen.getByTestId("particle-graph-diagnostic-particle.missingInput");
    // The location names the graph, the node's title and the pin, never their ids.
    expect(row.textContent).toMatch(/particle\.missingInput \S.* › Update Position › \S.*$/);
    fireEvent.click(row);
    expect(screen.getByTestId("module-stage-node").textContent).toContain("Update Position");
  });

  it("commits Details edits to the open document", () => {
    renderPanels(createDefaultParticleGraphDocument("Embers"), "details");
    type("property-emitRate", "45");
    const committed = normalizeParticleGraphDocument(
      store.applyAssetDocumentChange.mock.calls.at(-1)![1],
    );
    const output = committed.nodes.find((node) => node.type === PARTICLE_OUTPUT_NODE_TYPE)!;
    expect(output.properties["default:emitRate"]).toEqual([45]);
    expect(store.applyAssetDocumentChange.mock.calls.at(-1)![2]).toBe(
      `particle-graph-field:${output.id}:emitRate`,
    );
  });
});
