import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DockviewApi, IDockviewPanelProps } from "dockview-react";
import { DockviewShell } from "./dockview-shell";

vi.mock("./use-platform-layout", () => ({
  usePlatformLayoutOptions: () => ({ singleWindow: false, disableFloatingGroups: false, dndStrategy: "pointer" }),
}));

// Keep real Dockview, replacing scene/engine contents outside this shell's contract.
vi.mock("./panel-registry", () => {
  const panel = ({ api }: IDockviewPanelProps) => <div>{api.title} Content</div>;
  return {
    panelComponents: Object.fromEntries(
      ["viewport", "scene-outliner", "scene-assets", "scene-details", "output-log", "compiler-results"].map((id) => [id, panel]),
    ),
  };
});

const WIDTH = 1600;
const HEIGHT = 900;

/** jsdom has no layout: every displayed element measures WIDTH × HEIGHT, as a browser's document area would, and one display: none hides measures 0 × 0. */
function displayed(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (getComputedStyle(node).display === "none") return false;
  }
  return element.isConnected;
}

beforeEach(() => {
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (this: Element) {
    return displayed(this) ? WIDTH : 0;
  });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
    return displayed(this) ? HEIGHT : 0;
  });
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    return (displayed(this) ? [new DOMRect(0, 0, WIDTH, HEIGHT)] : []) as unknown as DOMRectList;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A Scene Layer tab's dock inside its document tab, hidden while another tab is in front. */
function LayerTab({ hidden, initialLayout, onReady }: {
  hidden: boolean;
  initialLayout?: Record<string, unknown>;
  onReady: (api: DockviewApi) => void;
}) {
  return (
    <div style={{ display: hidden ? "none" : "flex" }}>
      <DockviewShell documentKind="scene-layer" sceneMode="design" initialLayout={initialLayout ?? null} onReady={onReady} />
    </div>
  );
}

const width = (dock: DockviewApi, id: string) => dock.getPanel(id)!.api.width;

describe("DockviewShell sizing", () => {
  it("builds a tab opened behind another one only once it is shown, with the default Viewport width", () => {
    const onReady = vi.fn<(api: DockviewApi) => void>();
    const view = render(<LayerTab hidden onReady={onReady} />);
    const readyWhileHidden = onReady.mock.calls.length;

    view.rerender(<LayerTab hidden={false} onReady={onReady} />);
    const dock = onReady.mock.calls[0]![0];
    // What Dockview's own resize observer does once the host is shown.
    act(() => dock.layout(WIDTH, HEIGHT));
    // The Outliner and Inspector keep their 260 and 300 px; the Viewport has the rest, less the gaps.
    expect(width(dock, "viewport")).toBeCloseTo(WIDTH - 260 - 300, -1);
    expect(width(dock, "scene-details")).toBeCloseTo(300, -1);
    expect(readyWhileHidden).toBe(0);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it("builds the default layout instead of restoring one captured while the tab was hidden", () => {
    let hiddenCapture: Record<string, unknown> | undefined;
    // A dock laid out at 0 × 0 holds every window at its minimum size.
    const hidden = render(<DockviewShell documentKind="scene-layer" sceneMode="design" onReady={(api) => {
      api.layout(0, 0);
      hiddenCapture = api.toJSON() as unknown as Record<string, unknown>;
    }} />);
    hidden.unmount();

    let dock: DockviewApi | undefined;
    render(<LayerTab hidden={false} initialLayout={hiddenCapture} onReady={(api) => { dock = api; }} />);
    expect(width(dock!, "viewport")).toBeCloseTo(WIDTH - 260 - 300, -1);
  });

  it("restores a saved layout at the shown tab's size, in proportion", () => {
    let saved: Record<string, unknown> | undefined;
    const first = render(<LayerTab hidden={false} onReady={(api) => {
      api.getPanel("scene-details")!.group.api.setSize({ width: 500 });
      saved = api.toJSON() as unknown as Record<string, unknown>;
    }} />);
    first.unmount();

    const onReady = vi.fn<(api: DockviewApi) => void>();
    const view = render(<LayerTab hidden initialLayout={saved} onReady={onReady} />);
    view.rerender(<LayerTab hidden={false} initialLayout={saved} onReady={onReady} />);
    const dock = onReady.mock.calls[0]![0];
    act(() => dock.layout(WIDTH, HEIGHT));
    expect(width(dock, "scene-details")).toBeCloseTo(500, -1);
  });
});
