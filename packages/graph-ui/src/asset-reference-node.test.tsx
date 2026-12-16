import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GraphEditor } from "./graph-editor";
import { assetReferenceNodeTypes } from "./asset-reference-node";

afterEach(cleanup);

it("names a multi-word asset type in words, on the node and in its tooltip", () => {
  const { getByTestId } = render(
    <GraphEditor
      readOnly
      nodeTypes={assetReferenceNodeTypes}
      onChange={vi.fn()}
      initialGraph={{
        nodes: [
          { id: "clip", type: "asset-reference", position: { x: 0, y: 0 }, data: { title: "Door", assetType: "TimelineClip2D", path: "assets/Door.clip2d.hasset" } },
          { id: "graph", type: "asset-reference", position: { x: 280, y: 0 }, data: { title: "Hero", assetType: "AnimationGraph3D", path: "assets/Hero.anim3d.hasset" } },
        ],
        edges: [],
      }}
    />,
  );
  expect(getByTestId("asset-reference-node-clip").textContent).toContain("2D Timeline Clip");
  expect(getByTestId("asset-reference-node-clip").title).toBe("Door\n2D Timeline Clip\nassets/Door.clip2d.hasset");
  expect(getByTestId("asset-reference-node-graph").textContent).toContain("3D Animation Graph");
});

it("renders asset identities and missing references in a selectable, immutable graph", async () => {
  const onChange = vi.fn();
  const { getByTestId, queryByTestId, getByText } = render(
    <GraphEditor
      readOnly
      focusedNodeId="texture"
      nodeTypes={assetReferenceNodeTypes}
      onChange={onChange}
      initialGraph={{
        nodes: [
          {
            id: "texture",
            type: "asset-reference",
            position: { x: 0, y: 0 },
            data: {
              title: "Stone",
              assetType: "Texture",
              path: "assets/Stone.hasset",
            },
          },
          {
            id: "missing",
            type: "asset-reference",
            position: { x: 280, y: 0 },
            data: { title: "missing", missing: true },
          },
        ],
        edges: [
          {
            id: "uses",
            source: "texture",
            target: "missing",
            sourceHandle: "uses",
            targetHandle: "used-by",
          },
        ],
      }}
    />,
  );
  const texture = getByTestId("asset-reference-node-texture");
  await waitFor(() =>
    expect(texture.getAttribute("data-selected")).toBe("true"),
  );
  expect(texture.textContent).toContain("Stone");
  expect(texture.textContent).toContain("Texture");
  expect(texture.title).toContain("assets/Stone.hasset");
  expect(getByText("Missing Asset")).toBeTruthy();
  expect(queryByTestId("graph-add-node")).toBeNull();
  const missing = getByTestId("asset-reference-node-missing");
  fireEvent.click(missing);
  await waitFor(() =>
    expect(missing.getAttribute("data-selected")).toBe("true"),
  );
  fireEvent.keyDown(missing, { key: "Delete" });
  expect(getByTestId("asset-reference-node-missing")).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
});
