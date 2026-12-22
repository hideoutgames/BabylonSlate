import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  RenderTargetDetailsPanel,
  RenderTargetPreviewPanel,
  RenderTargetTextureDetailsPanel,
  RenderTargetTexturePreviewPanel,
} from "./render-target-panels";

const harness = vi.hoisted(() => ({
  content: {} as Record<string, unknown>,
  /** The Depth Capture target's own tab, while it is open. */
  target: null as Record<string, unknown> | null,
  commit: vi.fn(),
}));
vi.mock("../context/document-workspace-context", () => ({ useDocumentWorkspace: () => ({ documentId: "target" }) }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    { id: "target", ref: { kind: "render-target-texture", path: "assets/open.hasset" }, content: harness.content },
    ...(harness.target ? [{ id: "depth", ref: { kind: "render-target", path: "assets/depth.rendertarget.hasset" }, content: harness.target }] : []),
  ],
  applyAssetDocumentChange: harness.commit,
  assetRegistry: { list: () => [
    { header: { guid: "depth", name: "Depth Capture", type: "RenderTarget", payload: { mode: "DepthPass", width: 512, height: 256 } }, path: "assets/depth.rendertarget.hasset" },
    { header: { guid: "image", name: "Image", type: "Texture" }, path: "assets/image.texture.hasset" },
  ] },
})));
afterEach(() => { cleanup(); harness.commit.mockReset(); harness.content = {}; harness.target = null; });

it("saves the selected engine render mode while retaining the resolution", async () => {
  harness.content = { mode: "SceneColor", width: 640, height: 320 };
  render(<RenderTargetDetailsPanel {...({} as IDockviewPanelProps)} />);
  fireEvent.click(screen.getByTestId("property-render-target-mode"));
  const option = await screen.findByRole("option", { name: "Depth Pass" });
  fireEvent.pointerDown(option, { pointerType: "mouse" });
  fireEvent.click(option);
  await waitFor(() => expect(harness.commit).toHaveBeenLastCalledWith("target", { mode: "DepthPass", width: 640, height: 320 }));
});

it("links a Render Target Texture to a target and excludes image assets", async () => {
  render(<RenderTargetTextureDetailsPanel {...({} as IDockviewPanelProps)} />);
  fireEvent.click(screen.getByTestId("property-render-target-texture-target"));
  expect(await screen.findByRole("option", { name: /Depth Capture/ })).toBeTruthy();
  expect(screen.queryByRole("option", { name: /Image/ })).toBeNull();
  fireEvent.click(screen.getByRole("option", { name: /Depth Capture/ }));
  expect(harness.commit).toHaveBeenLastCalledWith("target", { renderTargetGuid: "depth" });
});

it("previews a target as its frame, with its size and pass", () => {
  harness.content = { mode: "SceneColor", width: 640, height: 320 };
  render(<RenderTargetPreviewPanel {...({} as IDockviewPanelProps)} />);
  expect(screen.getByTestId("render-target-frame").getAttribute("viewBox")).toBe("0 0 640 320");
  expect(screen.getByTestId("render-target-preview-panel").textContent).toContain("640 × 320 px");
  expect(screen.getByTestId("render-target-preview-panel").textContent).toContain("Scene Color");
});

it("previews the target a Render Target Texture shows, as its open tab has it, and says when it has none", () => {
  const view = render(<RenderTargetTexturePreviewPanel {...({} as IDockviewPanelProps)} />);
  expect(screen.getByTestId("render-target-texture-preview-panel").textContent).toContain("No Render Target");

  harness.content = { renderTargetGuid: "depth" };
  view.rerender(<RenderTargetTexturePreviewPanel {...({} as IDockviewPanelProps)} />);
  expect(screen.getByTestId("render-target-texture-preview-panel").textContent).toContain("512 × 256 px");

  harness.target = { mode: "DepthPass", width: 1024, height: 1024 };
  view.rerender(<RenderTargetTexturePreviewPanel {...({} as IDockviewPanelProps)} />);
  expect(screen.getByTestId("render-target-texture-preview-panel").textContent).toContain("1024 × 1024 px");
});
