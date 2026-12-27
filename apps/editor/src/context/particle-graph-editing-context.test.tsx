import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { particleLibraryEmitterKey } from "@haptic/assets";
import {
  createDefaultParticleGraphDocument,
  reconcileParticleParameters,
  withParticleParameter,
  type ParticleGraphDocument,
} from "@haptic/particle-graph";
import { compileOpenGraphs } from "../testing/compile-open-graphs";
import { ValidationProvider, useValidation } from "./validation-context";
import {
  ParticleGraphEditingProvider,
  useParticleGraphEditing,
  type ParticleGraphEditingValue,
} from "./particle-graph-editing-context";

const DOC_ID = "particle-graph:assets/Embers.particlegraph.hasset";

const harness = vi.hoisted(() => ({ content: null as unknown }));

vi.mock("./document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  activeDocumentId: DOC_ID,
  openDocuments: [
    {
      id: DOC_ID,
      ref: { kind: "particle-graph", path: "assets/Embers.particlegraph.hasset" },
      content: harness.content,
    },
  ],
  assetRegistry: {
    list: () => [
      {
        path: "assets/Sparks.material.hasset",
        header: {
          guid: "mat-sparks",
          name: "Sparks",
          type: "Material",
          payload: { domain: "particle" },
        },
      },
      {
        path: "assets/Rock.material.hasset",
        header: {
          guid: "mat-rock",
          name: "Rock",
          type: "Material",
          payload: { domain: "surface" },
        },
      },
    ],
  },
  registryEpoch: 0,
  applyAssetDocumentChange: vi.fn(),
})));

afterEach(() => {
  cleanup();
});

let editing: ParticleGraphEditingValue;

function Probe() {
  editing = useParticleGraphEditing();
  return null;
}

let validation: ReturnType<typeof useValidation>;
function ValidationProbe() {
  validation = useValidation();
  return null;
}

const tree = () => (
  <ValidationProvider scopeKey={DOC_ID}>
    <ValidationProbe />
    <ParticleGraphEditingProvider documentId={DOC_ID}>
      <Probe />
    </ParticleGraphEditingProvider>
  </ValidationProvider>
);

/** What a compile that finds nothing in the graph itself shows: the problems the Preview's build found. */
const compile = () => act(() => validation.revealDiagnostics([{ documentId: DOC_ID, path: "assets/Embers.particlegraph.hasset", content: {}, rows: [] }]));
const shown = () => editing.diagnostics.map(({ code, message, severity, nodeId, pinId }) => ({ code, message, severity, nodeId, pinId }));

function mount(doc: ParticleGraphDocument) {
  harness.content = doc;
  const view = render(tree());
  return {
    update(next: ParticleGraphDocument) {
      harness.content = next;
      view.rerender(tree());
    },
  };
}

/** The key the Preview panel tags its build report with: that of the document it built. */
function previewBuildKey(): string {
  return particleLibraryEmitterKey({ kind: "graph", document: editing.previewDocument! });
}

function embers(): ParticleGraphDocument {
  return { ...createDefaultParticleGraphDocument("Embers"), materialGuid: "mat-sparks" };
}

function withLifetime(doc: ParticleGraphDocument, seconds: number): ParticleGraphDocument {
  return {
    ...doc,
    nodes: doc.nodes.map((node) =>
      node.id === "create"
        ? { ...node, properties: { ...node.properties, "default:lifetime": [seconds] } }
        : node,
    ),
  };
}

/** Emitter Output loses its Particle input, which is a validation error. */
function broken(doc: ParticleGraphDocument): ParticleGraphDocument {
  return { ...doc, edges: doc.edges.filter((edge) => edge.targetNodeId !== "output") };
}

describe("ParticleGraphEditingProvider", () => {
  it("keeps the Preview build while nodes are only moved", () => {
    const doc = embers();
    const view = mount(doc);
    const built = editing.previewDocument;
    expect(built).not.toBeNull();

    view.update({
      ...doc,
      nodes: doc.nodes.map((node) => ({
        ...node,
        position: { x: node.position.x + 40, y: node.position.y - 25 },
      })),
    });
    expect(editing.previewDocument).toBe(built);

    view.update(withLifetime(doc, 3));
    expect(editing.previewDocument).not.toBe(built);
    expect(
      editing.previewDocument?.nodes.find((node) => node.id === "create")?.properties[
        "default:lifetime"
      ],
    ).toEqual([3]);
  });

  it("gives the Preview a parameter's new Default", () => {
    const base = embers();
    const doc = reconcileParticleParameters(base, {
      ...base,
      nodes: [...base.nodes, { id: "param", type: "input.parameter", position: { x: 0, y: 0 }, properties: { parameterId: "", valueType: "float" } }],
      edges: [
        ...base.edges.filter((edge) => edge.targetNodeId !== "create" || edge.targetPinId !== "lifetime"),
        { id: "param-lifetime", sourceNodeId: "param", sourcePinId: "out", targetNodeId: "create", targetPinId: "lifetime" },
      ],
    }, { newId: () => "par-1" });
    const view = mount(doc);
    expect(editing.errorCount).toBe(0);

    view.update(withParticleParameter(doc, { ...doc.parameters![0]!, defaultValue: [9] }));
    expect(editing.errorCount).toBe(0);
    expect(editing.previewDocument?.parameters?.[0]?.defaultValue).toEqual([9]);
  });

  it("keeps the last valid build while the graph has errors and follows the Material", () => {
    const doc = embers();
    const view = mount(doc);
    const built = editing.previewDocument;

    view.update(broken(doc));
    expect(editing.errorCount).toBeGreaterThan(0);
    expect(editing.previewDocument).toBe(built);

    view.update({ ...broken(doc), materialGuid: "mat-embers" });
    expect(editing.previewDocument?.materialGuid).toBe("mat-embers");
    expect(editing.previewDocument?.edges).toEqual(doc.edges);
  });

  it("has no Preview build when the graph never validated", () => {
    mount(broken(embers()));
    expect(editing.errorCount).toBeGreaterThan(0);
    expect(editing.previewDocument).toBeNull();
  });

  it("drops build reports tagged with an older Preview key and clears them on a new build", () => {
    const doc = embers();
    const view = mount(doc);
    const staleKey = previewBuildKey();
    view.update(withLifetime(doc, 3));

    act(() =>
      editing.reportBuildDiagnostics(staleKey, [
        { code: "particle.compile.buildFailed", message: "Old build", nodeId: "create" },
      ]),
    );
    compile();
    expect(shown()).toEqual([]);

    act(() =>
      editing.reportBuildDiagnostics(previewBuildKey(), [
        {
          code: "particle.compile.buildFailed",
          message: "Create Particle failed",
          nodeId: "create",
          pinId: "lifetime",
        },
      ]),
    );
    expect(shown()).toEqual([]);
    compile();
    expect(shown()).toEqual([
      {
        code: "particle.compile.buildFailed",
        message: "Create Particle failed",
        severity: "error",
        nodeId: "create",
        pinId: "lifetime",
      },
    ]);

    // It stays while the next build runs, whose report replaces it.
    view.update(withLifetime(doc, 4));
    expect(shown()).toHaveLength(1);
    act(() => editing.reportBuildDiagnostics(previewBuildKey(), []));
    expect(shown()).toEqual([]);

    // A save after an edit the Preview has not built shows nothing of the build before it.
    const failed = [{ code: "particle.compile.buildFailed" as const, message: "Create Particle failed", nodeId: "create" }];
    act(() => editing.reportBuildDiagnostics(previewBuildKey(), failed));
    view.update(withLifetime(doc, 5));
    compile();
    expect(shown()).toEqual([]);
  });

  it("says that the build took too long when it outlasts Compile's wait, until it ends", async () => {
    const view = mount(embers());
    act(() => editing.reportBuildDiagnostics(previewBuildKey(), []));
    view.update(withLifetime(embers(), 4));
    let errors: number | null = null;
    void validation.buildPreview(DOC_ID).then((count) => { errors = count; });
    await waitFor(() => expect(errors).toBe(1), { timeout: 6_000 });
    act(() => validation.revealDiagnostics([{ documentId: DOC_ID, path: "assets/Embers.particlegraph.hasset", content: {}, rows: [] }]));
    expect(validation.diagnosticsOf(DOC_ID).map((row) => row.code)).toEqual(["material.compile.stalled"]);
    act(() => editing.reportBuildDiagnostics(previewBuildKey(), []));
    expect(validation.diagnosticsOf(DOC_ID)).toEqual([]);
  }, 12_000);

  it("validates the Material against the project's Materials", async () => {
    const codes = () => validation.diagnosticsOf(DOC_ID).map((row) => row.code);
    const assets = [["mat-sparks", "Sparks", "particle"], ["mat-rock", "Rock", "surface"]].map(([guid, name, domain]) =>
      ({ path: `assets/${name}.material.hasset`, header: { guid, name, type: "Material", payload: { domain } } }));
    const check = () => compileOpenGraphs(validation, [
      { id: DOC_ID, ref: { kind: "particle-graph", path: "assets/Embers.particlegraph.hasset" }, content: harness.content },
    ], { registry: { list: () => assets, getByPath: () => undefined } });
    const view = mount({ ...embers(), materialGuid: "mat-missing" });
    await check();
    expect(codes()).toContain("particle.missingMaterial");
    view.update({ ...embers(), materialGuid: "mat-rock" });
    expect(codes()).toEqual([]);
    await check();
    expect(codes()).toContain("particle.materialDomain");
    view.update(embers());
    expect(codes()).not.toContain("particle.missingMaterial");
    expect(codes()).not.toContain("particle.materialDomain");
  });
});
