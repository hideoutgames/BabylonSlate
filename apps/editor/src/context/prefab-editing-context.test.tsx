import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  createMeshComponent,
  type SerializedGraph,
  type SerializedTransform,
} from "@haptic/core";
import {
  PrefabEditingProvider,
  usePrefabEditing,
} from "./prefab-editing-context";
import { PREFAB_ROOT_ID, type PrefabComponentView } from "../lib/prefab-preview";

const applyGraphChange = vi.hoisted(() => vi.fn<(id: string, graph: SerializedGraph) => Promise<boolean>>(async () => true));
const documentOverrides = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));
const workspace = vi.hoisted(() => ({
  documentId: "graph:assets/Hero.class.hasset",
}));

vi.mock("./document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: workspace.documentId }),
}));

vi.mock("./document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    {
      id: "graph:assets/Hero.class.hasset",
      ref: {
        kind: "graph",
        path: "assets/Hero.class.hasset",
        label: "Hero Class",
      },
      content: {
        nodes: [],
        edges: [],
        members: [],
        components: [createMeshComponent("prefab-mesh", "box")],
      },
      layout: null,
      dirty: false,
    },
  ],
  applyGraphChange,
  ...documentOverrides.value,
})));

function SelectionProbe() {
  const {
    selectedId,
    selectedIds,
    setSelectedId,
    setSelectedIds,
    addComponent,
    removeComponents,
    components,
  } = usePrefabEditing();
  return (
    <>
      <span data-testid="prefab-primary-id">{selectedId ?? ""}</span>
      <span data-testid="prefab-selected-ids">{selectedIds.join(",")}</span>
      <button
        type="button"
        data-testid="select-mesh-exclusive"
        onClick={() => setSelectedId("prefab-mesh")}
      >
        Exclusive
      </button>
      <button
        type="button"
        data-testid="select-two-components"
        onClick={() => {
          const extra = components.find(
            (component) => component.id !== "prefab-mesh",
          );
          setSelectedIds(["prefab-mesh", extra?.id ?? "prefab-mesh"]);
        }}
      >
        Multi
      </button>
      <button
        type="button"
        data-testid="add-second-mesh"
        onClick={() => addComponent({ classId: "MeshComponent" })}
      >
        Add
      </button>
      <button
        type="button"
        data-testid="add-model-mesh"
        onClick={() =>
          addComponent({
            classId: "MeshComponent",
            properties: { assetGuid: "hero" },
          })
        }
      >
        Add model
      </button>
      <button
        type="button"
        data-testid="remove-selected"
        onClick={() => removeComponents(selectedIds)}
      >
        Remove
      </button>
      <button
        type="button"
        data-testid="remove-others"
        onClick={() => removeComponents(components.map((component) => component.id).filter((id) => !selectedIds.includes(id)))}
      >
        Remove Others
      </button>
    </>
  );
}

function UpdateProbe() {
  const { updateComponent, updateComponentTransform, commitComponentGizmo } =
    usePrefabEditing();
  return (
    <>
      <button
        type="button"
        data-testid="update-mesh-kind"
        onClick={() => updateComponent("prefab-mesh", "meshKind", "sphere")}
      >
        Patch
      </button>
      <button
        type="button"
        data-testid="update-mesh-transform"
        onClick={() =>
          updateComponentTransform("prefab-mesh", {
            position: [1, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          })
        }
      >
        Move
      </button>
      <button
        type="button"
        data-testid="commit-text-gizmo"
        onClick={() =>
          commitComponentGizmo(
            "prefab-mesh",
            {
              position: [2, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
            { wrapWidth: 400, wrapHeight: 80 },
          )
        }
      >
        Wrap
      </button>
    </>
  );
}

afterEach(() => {
  cleanup();
  applyGraphChange.mockClear();
  documentOverrides.value = {};
  workspace.documentId = "graph:assets/Hero.class.hasset";
});

function ComponentsProbe({ seen }: { seen: PrefabComponentView[][] }) {
  const { components } = usePrefabEditing();
  seen.push(components);
  return (
    <span data-testid="prefab-component-ids">
      {components.map((component) => component.id).join(",")}
    </span>
  );
}

function ValueProbe({ seen }: { seen: ReturnType<typeof usePrefabEditing>[] }) {
  seen.push(usePrefabEditing());
  return null;
}

describe("PrefabEditingContext inherited components", () => {
  const baseGraph = {
    id: "graph:assets/Base.class.hasset",
    ref: { kind: "graph", path: "assets/Base.class.hasset" },
    content: {
      nodes: [],
      edges: [],
      members: [],
      components: [createMeshComponent("inherited-mesh", "sphere")],
    },
  };

  it("shows no components for a world or SceneLayerActor Class that never authored any, as Play spawns none", () => {
    const graphFor = (path: string) => ({
      id: `graph:${path}`,
      ref: { kind: "graph", path },
      content: { nodes: [], edges: [], members: [] },
    });
    for (const [parentClass, expected] of [["SceneLayerActor", ""], ["Actor", ""]] as const) {
      documentOverrides.value = {
        openDocuments: [graphFor("assets/Hero.class.hasset")],
        assetRegistry: { list: () => [{ path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero", parentClass } }] },
      };
      render(
        <PrefabEditingProvider>
          <ComponentsProbe seen={[]} />
        </PrefabEditingProvider>,
      );
      expect(screen.getByTestId("prefab-component-ids").textContent).toBe(expected);
      cleanup();
    }
  });

  it("follows a Class reparented in place in the registry", () => {
    const heroGraph = {
      id: "graph:assets/Hero.class.hasset",
      ref: { kind: "graph", path: "assets/Hero.class.hasset" },
      content: {
        nodes: [],
        edges: [],
        members: [],
        components: [createMeshComponent("prefab-mesh", "box")],
      },
    };
    const hero = {
      path: "assets/Hero.class.hasset",
      header: { type: "Class", name: "Hero", parentClass: "Actor" },
    };
    const registry = {
      list: () => [
        hero,
        {
          path: "assets/Base.class.hasset",
          header: { type: "Class", name: "Base", parentClass: "Actor" },
        },
      ],
    };
    documentOverrides.value = {
      openDocuments: [heroGraph, baseGraph],
      assetRegistry: registry,
    };
    const view = render(
      <PrefabEditingProvider>
        <ComponentsProbe seen={[]} />
      </PrefabEditingProvider>,
    );
    expect(screen.getByTestId("prefab-component-ids").textContent).toBe(
      "prefab-mesh",
    );

    hero.header.parentClass = "Base";
    view.rerender(
      <PrefabEditingProvider>
        <ComponentsProbe seen={[]} />
      </PrefabEditingProvider>,
    );
    expect(screen.getByTestId("prefab-component-ids").textContent).toBe(
      "inherited-mesh,prefab-mesh",
    );
  });

  it("follows an open ancestor Class edited in place", () => {
    const heroGraph = {
      id: "graph:assets/Hero.class.hasset",
      ref: { kind: "graph", path: "assets/Hero.class.hasset" },
      content: {
        nodes: [],
        edges: [],
        members: [],
        components: [createMeshComponent("prefab-mesh", "box")],
      },
    };
    const base = { ...baseGraph };
    documentOverrides.value = {
      openDocuments: [heroGraph, base],
      assetRegistry: {
        list: () => [
          {
            path: "assets/Hero.class.hasset",
            header: { type: "Class", name: "Hero", parentClass: "Base" },
          },
          {
            path: "assets/Base.class.hasset",
            header: { type: "Class", name: "Base", parentClass: "Actor" },
          },
        ],
      },
    };
    const view = render(
      <PrefabEditingProvider>
        <ComponentsProbe seen={[]} />
      </PrefabEditingProvider>,
    );
    expect(screen.getByTestId("prefab-component-ids").textContent).toBe(
      "inherited-mesh,prefab-mesh",
    );

    // DocumentService stores an edit on the same open-document entry.
    base.content = {
      ...base.content,
      components: [
        ...base.content.components,
        createMeshComponent("base-added", "sphere"),
      ],
    };
    documentOverrides.value = {
      ...documentOverrides.value,
      openDocuments: [heroGraph, base],
    };
    view.rerender(
      <PrefabEditingProvider>
        <ComponentsProbe seen={[]} />
      </PrefabEditingProvider>,
    );
    expect(screen.getByTestId("prefab-component-ids").textContent).toBe(
      "inherited-mesh,base-added,prefab-mesh",
    );
  });

  it("stores an edit of the Class's own component without copying the rows it inherits", () => {
    documentOverrides.value = {
      openDocuments: [
        {
          id: "graph:assets/Hero.class.hasset",
          ref: { kind: "graph", path: "assets/Hero.class.hasset" },
          content: { nodes: [], edges: [], members: [], components: [createMeshComponent("prefab-mesh", "box")] },
        },
        baseGraph,
      ],
      assetRegistry: {
        list: () => [
          { path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero", parentClass: "Base" } },
          { path: "assets/Base.class.hasset", header: { type: "Class", name: "Base", parentClass: "Actor" } },
        ],
      },
    };
    render(
      <PrefabEditingProvider>
        <UpdateProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("update-mesh-kind"));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    // The inherited mesh is not stored, so Base's later edits keep reaching Hero.
    expect(applyGraphChange.mock.calls[0]![1].components?.map((row) => [row.id, row.properties.meshKind])).toEqual([["prefab-mesh", "sphere"]]);
  });

  it("keeps the published components when an unrelated edit re-renders the editor", () => {
    const heroGraph = {
      id: "graph:assets/Hero.class.hasset",
      ref: { kind: "graph", path: "assets/Hero.class.hasset" },
      content: {
        nodes: [],
        edges: [],
        members: [],
        components: [createMeshComponent("prefab-mesh", "box")],
      },
    };
    const assets = [
      {
        path: "assets/Hero.class.hasset",
        header: { type: "Class", name: "Hero", parentClass: "Base" },
      },
      {
        path: "assets/Base.class.hasset",
        header: {
          type: "Class",
          name: "Base",
          parentClass: "Actor",
          payload: { components: [createMeshComponent("inherited-mesh", "sphere")] },
        },
      },
    ];
    const seen: PrefabComponentView[][] = [];
    documentOverrides.value = {
      openDocuments: [heroGraph],
      assetRegistry: { list: () => assets.map((asset) => ({ ...asset })) },
    };
    const view = render(
      <PrefabEditingProvider>
        <ComponentsProbe seen={seen} />
      </PrefabEditingProvider>,
    );
    documentOverrides.value = {
      ...documentOverrides.value,
      openDocuments: [heroGraph, { ...baseGraph, id: "sprite:assets/Other.sprite.hasset", ref: { kind: "sprite", path: "assets/Other.sprite.hasset" } }],
    };
    view.rerender(
      <PrefabEditingProvider>
        <ComponentsProbe seen={seen} />
      </PrefabEditingProvider>,
    );
    expect(seen.at(-1)!.map((component) => component.id)).toEqual([
      "inherited-mesh",
      "prefab-mesh",
    ]);
    expect(seen.at(-1)).toBe(seen[0]);
  });

  it("keeps the published value for a Scene workspace while scene and Class documents change", () => {
    workspace.documentId = "scene:assets/Main.scene.hasset";
    const scene = {
      id: "scene:assets/Main.scene.hasset",
      ref: { kind: "scene", path: "assets/Main.scene.hasset" },
      content: { name: "Main", actors: [], settings: {} },
    };
    const seen: ReturnType<typeof usePrefabEditing>[] = [];
    documentOverrides.value = {
      openDocuments: [scene, baseGraph],
      assetRegistry: {
        list: () => [
          {
            path: "assets/Base.class.hasset",
            header: { type: "Class", name: "Base", parentClass: "Actor" },
          },
        ],
      },
    };
    const view = render(
      <PrefabEditingProvider>
        <ValueProbe seen={seen} />
      </PrefabEditingProvider>,
    );
    documentOverrides.value = {
      ...documentOverrides.value,
      openDocuments: [
        { ...scene, content: { ...scene.content, name: "Main Edited" } },
        {
          ...baseGraph,
          content: {
            ...baseGraph.content,
            components: [createMeshComponent("inherited-mesh", "cylinder")],
          },
        },
      ],
    };
    view.rerender(
      <PrefabEditingProvider>
        <ValueProbe seen={seen} />
      </PrefabEditingProvider>,
    );
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.at(-1)).toBe(seen[0]);
  });
});

function BatchTransformProbe({
  changes,
}: {
  changes: Array<{ componentId: string; transform: SerializedTransform }>;
}) {
  const { commitComponentTransforms } = usePrefabEditing();
  return (
    <button type="button" onClick={() => commitComponentTransforms?.(changes)}>
      Commit Transforms
    </button>
  );
}

function ShapeEditProbe() {
  const { commitComponentProperties } = usePrefabEditing();
  return <button type="button" onClick={() => commitComponentProperties("path", {
    points: [[1, 2, 3], [4, 5, 6], [7, 8, 9]], closed: true,
  })}>Commit Shape</button>;
}

it("persists a spline gesture in one graph edit while retaining its transform and other properties", () => {
  const transform: SerializedTransform = { position: [4, 3, 2], rotation: [0, 0, 0, 1], scale: [2, 3, 4] };
  const path = { id: "path", classId: "SplineComponent", parentId: "prefab-mesh", transform,
    properties: { points: [[0, 0, 0], [0, 0, 5]], curvature: 0.5, closed: false } };
  const mesh = createMeshComponent("prefab-mesh", "box");
  documentOverrides.value = { openDocuments: [{
    id: "graph:assets/Hero.class.hasset",
    ref: { kind: "graph", path: "assets/Hero.class.hasset" },
    content: { nodes: [], edges: [], members: [], components: [mesh, path] },
  }] };
  render(<PrefabEditingProvider><ShapeEditProbe /></PrefabEditingProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Commit Shape" }));
  expect(applyGraphChange).toHaveBeenCalledOnce();
  const next = applyGraphChange.mock.calls[0]![1];
  expect(next.components?.[1]).toEqual({ ...path, properties: {
    points: [[1, 2, 3], [4, 5, 6], [7, 8, 9]], closed: true, curvature: 0.5,
  } });
  expect(next.components?.[0]).toMatchObject(mesh);
  expect(path.properties.points).toEqual([[0, 0, 0], [0, 0, 5]]);
});

describe("PrefabEditingContext batch transforms", () => {
  it("persists inherited and local drops together without changing other components", () => {
    const inherited = createMeshComponent("inherited-mesh", "sphere");
    const local = {
      ...createMeshComponent("local-mesh", "box"),
      parentId: "inherited-mesh",
    };
    const untouched = createMeshComponent("untouched-mesh", "cylinder");
    documentOverrides.value = {
      openDocuments: [
        {
          id: "graph:assets/Hero.class.hasset",
          ref: { kind: "graph", path: "assets/Hero.class.hasset" },
          content: {
            nodes: [],
            edges: [],
            members: [],
            components: [local, untouched],
          },
        },
        {
          id: "graph:assets/Base.class.hasset",
          ref: { kind: "graph", path: "assets/Base.class.hasset" },
          content: {
            nodes: [],
            edges: [],
            members: [],
            components: [inherited],
          },
        },
      ],
      assetRegistry: {
        list: () => [
          {
            path: "assets/Hero.class.hasset",
            header: { type: "Class", name: "Hero", parentClass: "Base" },
          },
          {
            path: "assets/Base.class.hasset",
            header: { type: "Class", name: "Base", parentClass: "Actor" },
          },
        ],
      },
    };
    render(
      <PrefabEditingProvider>
        <BatchTransformProbe
          changes={[
            {
              componentId: "inherited-mesh",
              transform: {
                position: [0, -2, 0],
                rotation: [0, 0, 0, 1],
                scale: [1, 1, 1],
              },
            },
            {
              componentId: "local-mesh",
              transform: {
                position: [3, -7, 4],
                rotation: [0, 1, 0, 0],
                scale: [2, 3, 4],
              },
            },
          ]}
        />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Commit Transforms" }));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    expect(applyGraphChange).toHaveBeenCalledWith(
      "graph:assets/Hero.class.hasset",
      expect.objectContaining({
        components: [
          // The inherited row stores only that its transform is this Class's own.
          {
            ...inherited,
            parentId: null,
            transform: {
              position: [0, -2, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
            overrideKeys: ["transform"],
          },
          {
            ...local,
            transform: {
              position: [3, -7, 4],
              rotation: [0, 1, 0, 0],
              scale: [2, 3, 4],
            },
          },
          {
            ...untouched,
            parentId: null,
            transform: {
              position: [0, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
          },
        ],
      }),
    );
  });

  it("stores a dropped child of a Spring Arm without the arm's offset, which the preview shows it at", () => {
    const arm = { id: "arm", classId: "SpringArmComponent", parentId: null, properties: { armLength: 4 },
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } };
    documentOverrides.value = { openDocuments: [{
      id: "graph:assets/Hero.class.hasset",
      ref: { kind: "graph", path: "assets/Hero.class.hasset" },
      content: { nodes: [], edges: [], members: [], components: [arm, { ...createMeshComponent("box", "box"), parentId: "arm" }] },
    }] };
    // The preview places the box at the arm's end, 4 behind it; the drop lowered it by 2 from there.
    render(<PrefabEditingProvider><BatchTransformProbe changes={[
      { componentId: "box", transform: { position: [1, -2, -4], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } },
    ]} /></PrefabEditingProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Commit Transforms" }));
    const stored = applyGraphChange.mock.lastCall![1].components!.find((component) => component.id === "box")!;
    expect(stored.transform!.position).toEqual([1, -2, 0]);
  });

  it("leaves the document clean when no component can move", () => {
    render(
      <PrefabEditingProvider>
        <BatchTransformProbe changes={[]} />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Commit Transforms" }));
    expect(applyGraphChange).not.toHaveBeenCalled();
  });
});

describe("PrefabEditingContext updateComponent", () => {
  it("applyGraphChange with the patched component properties", () => {
    render(
      <PrefabEditingProvider>
        <UpdateProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("update-mesh-kind"));
    expect(applyGraphChange).toHaveBeenCalledWith(
      "graph:assets/Hero.class.hasset",
      expect.objectContaining({
        components: [
          expect.objectContaining({
            id: "prefab-mesh",
            properties: expect.objectContaining({ meshKind: "sphere" }),
          }),
        ],
      }),
    );
  });

  it("applyGraphChange with a component local transform", () => {
    render(
      <PrefabEditingProvider>
        <UpdateProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("update-mesh-transform"));
    expect(applyGraphChange).toHaveBeenCalledWith(
      "graph:assets/Hero.class.hasset",
      expect.objectContaining({
        components: [
          expect.objectContaining({
            id: "prefab-mesh",
            transform: {
              position: [1, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
          }),
        ],
      }),
    );
  });

  it("applyGraphChange with wrap properties and transform in one write", () => {
    render(
      <PrefabEditingProvider>
        <UpdateProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("commit-text-gizmo"));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    expect(applyGraphChange).toHaveBeenCalledWith(
      "graph:assets/Hero.class.hasset",
      expect.objectContaining({
        components: [
          expect.objectContaining({
            id: "prefab-mesh",
            properties: expect.objectContaining({
              wrapWidth: 400,
              wrapHeight: 80,
            }),
            transform: {
              position: [2, 0, 0],
              rotation: [0, 0, 0, 1],
              scale: [1, 1, 1],
            },
          }),
        ],
      }),
    );
  });
});

describe("PrefabEditingContext selection", () => {
  it("setSelectedId replaces the set and keeps that id primary", () => {
    render(
      <PrefabEditingProvider>
        <SelectionProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("select-mesh-exclusive"));
    expect(screen.getByTestId("prefab-selected-ids").textContent).toBe(
      "prefab-mesh",
    );
    expect(screen.getByTestId("prefab-primary-id").textContent).toBe(
      "prefab-mesh",
    );
  });

  it("selectedId is the last id in selectedIds", () => {
    render(
      <PrefabEditingProvider>
        <SelectionProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("add-second-mesh"));
    fireEvent.click(screen.getByTestId("select-two-components"));
    const ids = screen.getByTestId("prefab-selected-ids").textContent ?? "";
    const primary = screen.getByTestId("prefab-primary-id").textContent ?? "";
    expect(ids.split(",").length).toBe(2);
    expect(ids.endsWith(primary)).toBe(true);
  });

  it("removeComponents deletes every selected local component", () => {
    render(
      <PrefabEditingProvider>
        <SelectionProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("add-second-mesh"));
    fireEvent.click(screen.getByTestId("select-two-components"));
    applyGraphChange.mockClear();
    fireEvent.click(screen.getByTestId("remove-selected"));
    expect(applyGraphChange).toHaveBeenCalledWith(
      "graph:assets/Hero.class.hasset",
      expect.objectContaining({
        components: [],
      }),
    );
    expect(screen.getByTestId("prefab-primary-id").textContent).toBe(
      PREFAB_ROOT_ID,
    );
  });

  it("removeComponents keeps a selection it does not delete", () => {
    documentOverrides.value = {
      openDocuments: [{
        id: "graph:assets/Hero.class.hasset",
        ref: { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero Class" },
        content: {
          nodes: [], edges: [], members: [],
          components: [
            { id: "prefab-mesh", classId: "MeshComponent", properties: {}, parentId: null },
            { id: "light", classId: "PointLightComponent", properties: {}, parentId: null },
          ],
        },
        layout: null,
        dirty: false,
      }],
    };
    render(
      <PrefabEditingProvider>
        <SelectionProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("select-mesh-exclusive"));
    applyGraphChange.mockClear();
    fireEvent.click(screen.getByTestId("remove-others"));
    expect(applyGraphChange).toHaveBeenCalledExactlyOnceWith(
      "graph:assets/Hero.class.hasset",
      expect.objectContaining({ components: [expect.objectContaining({ id: "prefab-mesh" })] }),
    );
    expect(screen.getByTestId("prefab-selected-ids").textContent).toBe("prefab-mesh");
  });

  it("merges assetGuid onto MeshComponent defaults and parents under the selected row", () => {
    render(
      <PrefabEditingProvider>
        <SelectionProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("select-mesh-exclusive"));
    applyGraphChange.mockClear();
    fireEvent.click(screen.getByTestId("add-model-mesh"));
    expect(applyGraphChange).toHaveBeenCalledWith(
      "graph:assets/Hero.class.hasset",
      expect.objectContaining({
        components: expect.arrayContaining([
          expect.objectContaining({
            classId: "MeshComponent",
            parentId: "prefab-mesh",
            properties: expect.objectContaining({
              meshKind: "box",
              assetGuid: "hero",
            }),
          }),
        ]),
      }),
    );
  });

  it("gives a component added under a selected Uniform Grid the grid's next free cell", () => {
    documentOverrides.value = {
      openDocuments: [{
        id: "graph:assets/Hero.class.hasset",
        ref: { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero Class" },
        content: {
          nodes: [], edges: [], members: [],
          components: [
            { id: "grid", classId: "2DUniformGridComponent", properties: {}, parentId: null },
            { id: "first", classId: "2DTextComponent", properties: {}, parentId: "grid" },
          ],
        },
        layout: null,
        dirty: false,
      }],
    };
    function GridProbe() {
      const { setSelectedId, addComponent } = usePrefabEditing();
      return (
        <>
          <button type="button" data-testid="select-grid" onClick={() => setSelectedId("grid")}>Grid</button>
          <button type="button" data-testid="add-text" onClick={() => addComponent({ classId: "2DTextComponent" })}>Add</button>
        </>
      );
    }
    render(
      <PrefabEditingProvider>
        <GridProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("select-grid"));
    fireEvent.click(screen.getByTestId("add-text"));
    const added = applyGraphChange.mock.calls.at(-1)![1].components!.at(-1)!;
    expect(added.parentId).toBe("grid");
    expect(added.properties.layoutSlot).toEqual({ column: 1 });
  });

  it("adds a Collider where the Class's Mesh is", () => {
    const transform = { position: [0, 75, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
    documentOverrides.value = {
      openDocuments: [{
        id: "graph:assets/Hero.class.hasset",
        ref: { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero Class" },
        content: {
          nodes: [], edges: [], members: [],
          components: [{ id: "body", classId: "MeshComponent", properties: { meshKind: "box" }, parentId: null, transform }],
        },
        layout: null,
        dirty: false,
      }],
    };
    function ColliderProbe() {
      const { addComponent } = usePrefabEditing();
      return <button type="button" data-testid="add-collider" onClick={() => addComponent({ classId: "ColliderComponent" })}>Add</button>;
    }
    render(
      <PrefabEditingProvider>
        <ColliderProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("add-collider"));
    expect(applyGraphChange.mock.calls.at(-1)![1].components!.at(-1)).toMatchObject({ classId: "ColliderComponent", parentId: null, transform });
  });

  it("gives a 2D Horizontal Box added under a selected horizontal Scroll Box Content width", () => {
    documentOverrides.value = {
      openDocuments: [{
        id: "graph:assets/Hero.class.hasset",
        ref: { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero Class" },
        content: {
          nodes: [], edges: [], members: [],
          components: [{ id: "scroll", classId: "2DScrollBoxComponent", properties: { scrollAxis: "horizontal" }, parentId: null }],
        },
        layout: null,
        dirty: false,
      }],
    };
    function ScrollProbe() {
      const { setSelectedId, addComponent } = usePrefabEditing();
      return (
        <>
          <button type="button" data-testid="select-scroll" onClick={() => setSelectedId("scroll")}>Scroll</button>
          <button type="button" data-testid="add-row" onClick={() => addComponent({ classId: "2DHorizontalBoxComponent" })}>Add</button>
        </>
      );
    }
    render(
      <PrefabEditingProvider>
        <ScrollProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("select-scroll"));
    fireEvent.click(screen.getByTestId("add-row"));
    const added = applyGraphChange.mock.calls.at(-1)![1].components!.at(-1)!;
    expect(added.parentId).toBe("scroll");
    expect(added.properties).toMatchObject({ widthMode: "content", heightMode: "fixed" });
  });

  it("duplicates a component with its children after them in one write, with free names and links inside the copy", () => {
    documentOverrides.value = {
      openDocuments: [{
        id: "graph:assets/Hero.class.hasset",
        ref: { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero Class" },
        content: {
          nodes: [], edges: [],
          // A Class variable already takes Mesh_1.
          members: [{ id: "var", kind: "variable", name: "Mesh_1", typeId: "float" }],
          components: [
            { ...createMeshComponent("body", "box"), parentId: null },
            { ...createMeshComponent("arm", "sphere"), name: "Arm", parentId: "body", properties: { meshKind: "sphere", targetComponentId: "body" } },
            { ...createMeshComponent("other", "box"), parentId: null },
          ],
        },
        layout: null,
        dirty: false,
      }],
    };
    function DuplicateProbe() {
      const { duplicateComponents, selectedIds } = usePrefabEditing();
      return (
        <>
          <span data-testid="selected">{selectedIds.join(",")}</span>
          <button type="button" data-testid="duplicate" onClick={() => duplicateComponents(["body", PREFAB_ROOT_ID])}>Duplicate</button>
        </>
      );
    }
    render(
      <PrefabEditingProvider>
        <DuplicateProbe />
      </PrefabEditingProvider>,
    );
    applyGraphChange.mockClear();
    fireEvent.click(screen.getByTestId("duplicate"));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const components = applyGraphChange.mock.calls[0]![1].components!;
    const [copyId, armCopyId] = [components[2]!.id, components[3]!.id];
    expect(components.map((component) => [component.id, component.name ?? null, component.parentId ?? null])).toEqual([
      ["body", null, null],
      ["arm", "Arm", "body"],
      [copyId, "Mesh_2", null],
      [armCopyId, "Arm_1", copyId],
      ["other", null, null],
    ]);
    expect(components[3]!.properties).toEqual({ meshKind: "sphere", targetComponentId: copyId });
    expect(components[2]!.properties).toEqual(components[0]!.properties);
    expect(components[2]!.properties).not.toBe(components[0]!.properties);
    expect(screen.getByTestId("selected").textContent).toBe(copyId);
  });

  it("selects the component that was just added", () => {
    render(
      <PrefabEditingProvider>
        <SelectionProbe />
      </PrefabEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("add-model-mesh"));
    const primary = screen.getByTestId("prefab-primary-id").textContent ?? "";
    expect(applyGraphChange.mock.lastCall![1].components!.at(-1)!.id).toBe(primary);
    expect(screen.getByTestId("prefab-selected-ids").textContent).toBe(primary);
    // The Class holds the components it had before, as after a delete: a component added now gets an id of its own.
    fireEvent.click(screen.getByTestId("add-model-mesh"));
    expect(applyGraphChange.mock.lastCall![1].components!.at(-1)!.id).not.toBe(primary);
  });
});

describe("PrefabEditingContext Root Scale", () => {
  const hero = (content: Partial<SerializedGraph>) => ({
    id: "graph:assets/Hero.class.hasset",
    ref: { kind: "graph", path: "assets/Hero.class.hasset" },
    content: { nodes: [], edges: [], members: [], ...content },
  });
  const base = {
    id: "graph:assets/Base.class.hasset",
    ref: { kind: "graph", path: "assets/Base.class.hasset" },
    content: { nodes: [], edges: [], members: [], components: [createMeshComponent("base-mesh", "sphere")], actorDefaults: { rootScale: [2, 2, 2] } },
  };
  const registry = (heroParent: string) => ({
    list: () => [
      { path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero", parentClass: heroParent } },
      { path: "assets/Base.class.hasset", header: { type: "Class", name: "Base", parentClass: "Actor" } },
    ],
  });
  const mount = () => {
    const seen: ReturnType<typeof usePrefabEditing>[] = [];
    render(<PrefabEditingProvider><ValueProbe seen={seen} /></PrefabEditingProvider>);
    return () => seen[seen.length - 1]!;
  };

  it("inherits the parent Class's Root Scale, stores only a different one, and ignores a zero axis", () => {
    documentOverrides.value = { openDocuments: [hero({}), base], assetRegistry: registry("Base") };
    const value = mount();
    expect(value().inheritedRootScale).toEqual([2, 2, 2]);
    expect(value().ownRootScale).toBeUndefined();
    expect(value().previewRootScale).toEqual([2, 2, 2]);

    act(() => value().setRootScale([3, 1, 1]));
    expect(applyGraphChange.mock.calls[0]![1].actorDefaults).toEqual({ rootScale: [3, 1, 1] });
    act(() => value().setRootScale([0, 1, 1]));
    expect(applyGraphChange).toHaveBeenCalledOnce();
  });

  it("removes the stored value when it is set back to the inherited one, keeping the other Actor Defaults", () => {
    documentOverrides.value = {
      openDocuments: [hero({ components: [], actorDefaults: { rootScale: [3, 3, 3], tickOnPause: true } }), base],
      assetRegistry: registry("Base"),
    };
    const value = mount();
    expect(value().previewRootScale).toEqual([3, 3, 3]);
    act(() => value().setRootScale([2, 2, 2]));
    expect(applyGraphChange.mock.calls[0]![1].actorDefaults).toEqual({ tickOnPause: true });
  });

  it("sets a Root Scale on a Class whose lineage authored no components without inventing any", () => {
    documentOverrides.value = { openDocuments: [hero({})], assetRegistry: registry("Actor") };
    const value = mount();
    act(() => value().setRootScale([2, 2, 2]));
    const next = applyGraphChange.mock.calls[0]![1];
    expect(next.actorDefaults).toEqual({ rootScale: [2, 2, 2] });
    expect(next.components).toBeUndefined();
  });

  it("multiplies the Root Scale by a Root gizmo scale, leaving the components as authored", () => {
    const mesh = createMeshComponent("prefab-mesh", "box");
    documentOverrides.value = { openDocuments: [hero({ components: [mesh], actorDefaults: { rootScale: [1.5, 1.5, 1.5] } })], assetRegistry: registry("Actor") };
    const value = mount();
    act(() => value().applyPivotTransform({ position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 1, 1] }));
    expect(applyGraphChange).toHaveBeenCalledOnce();
    const next = applyGraphChange.mock.calls[0]![1];
    expect(next.actorDefaults).toEqual({ rootScale: [3, 1.5, 1.5] });
    expect(next.components).toEqual([mesh]);
  });

  it("stores a component gizmo drop under a Root Scale as the authored, unscaled transform", () => {
    documentOverrides.value = { openDocuments: [hero({ components: [createMeshComponent("prefab-mesh", "box")], actorDefaults: { rootScale: [2, 2, 2] } })], assetRegistry: registry("Actor") };
    const value = mount();
    act(() => value().commitComponentGizmo("prefab-mesh", { position: [4, 0, 2], rotation: [0, 0, 0, 1], scale: [2, 2, 2] }));
    expect(applyGraphChange.mock.calls[0]![1].components?.[0]?.transform).toEqual({ position: [2, 0, 1], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
  });

  it("makes a Class's colliders for the Startup Scene's Physics World while no Scene is open, and a SceneLayerActor's in 2D", async () => {
    const scene = { path: "assets/start.scene.hasset", header: { type: "Scene", name: "Start", guid: "start" } };
    const inProject = (parentClass: string, physicsWorld: string) => {
      documentOverrides.value = {
        openDocuments: [hero({ components: [] })],
        projectDocument: { settings: { startupSceneGuid: "start" } },
        assetRegistry: { ...registry(parentClass), getByGuid: () => scene, getByPath: () => undefined,
          readAssetDocument: async () => ({ payload: { viewportMode: physicsWorld, settings: { physicsWorld } } }) },
      };
      return mount();
    };
    const actor = inProject("Actor", "2d");
    await act(async () => {});
    expect(actor().physicsWorld).toBe("2d");
    act(() => actor().addComponent({ classId: "ColliderComponent" }));
    expect(applyGraphChange.mock.calls[0]![1].components?.[0]?.properties.shape).toMatchObject({ kind: "box2d" });
    cleanup();
    expect(inProject("SceneLayerActor", "3d")().physicsWorld).toBe("2d");
  });

  it("gives a Scene Layer Actor Class's Prefab Root no Scale", () => {
    documentOverrides.value = { openDocuments: [hero({ components: [], actorDefaults: { rootScale: [2, 2, 2] } })], assetRegistry: registry("SceneLayerActor") };
    const value = mount();
    expect(value().rootScaleEditable).toBe(false);
    expect(value().previewRootScale).toEqual([1, 1, 1]);
    act(() => value().setRootScale([3, 3, 3]));
    expect(applyGraphChange).not.toHaveBeenCalled();
  });

  it("stores a Prefab asset's Root Scale on the Prefab, and none for 1, 1, 1", () => {
    const applyAssetDocumentChange = vi.fn<(id: string, next: Record<string, unknown>) => Promise<boolean>>(async () => true);
    workspace.documentId = "prefab:assets/Rock.prefab.hasset";
    documentOverrides.value = {
      openDocuments: [{ id: "prefab:assets/Rock.prefab.hasset", ref: { kind: "prefab", path: "assets/Rock.prefab.hasset" }, content: { components: [], rootScale: [2, 2, 2] } }],
      applyAssetDocumentChange,
    };
    const value = mount();
    expect(value().rootScaleEditable).toBe(true);
    expect(value().inheritedRootScale).toEqual([1, 1, 1]);
    act(() => value().setRootScale([1, 3, 1]));
    expect(applyAssetDocumentChange).toHaveBeenLastCalledWith("prefab:assets/Rock.prefab.hasset", { components: [], rootScale: [1, 3, 1] });
    act(() => value().setRootScale([1, 1, 1]));
    expect(applyAssetDocumentChange).toHaveBeenLastCalledWith("prefab:assets/Rock.prefab.hasset", { components: [] });
  });
});
