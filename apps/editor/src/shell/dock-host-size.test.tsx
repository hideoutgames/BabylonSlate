import { afterEach, describe, expect, it } from "vitest";
import { dockHostLaidOut, dockLayoutFitsGrid } from "./dock-host-size";

const leaf = (id: string, size: number) => ({ type: "leaf", data: { views: [id], activeView: id, id }, size });

/** A Scene dock: Outliner over Assets, the Viewport over the Output Log, and the Inspector. */
function sceneLayout(
  width: number,
  height: number,
  [left, middle, right]: [number, number, number],
  [outliner, assets]: [number, number],
  [viewport, log]: [number, number],
) {
  return {
    grid: {
      root: {
        type: "branch",
        size: height,
        data: [
          { type: "branch", size: left, data: [leaf("scene-outliner", outliner), leaf("scene-assets", assets)] },
          { type: "branch", size: middle, data: [leaf("viewport", viewport), leaf("output-log", log)] },
          leaf("scene-details", right),
        ],
      },
      width,
      height,
      orientation: "HORIZONTAL",
    },
    panels: {},
  };
}

describe("dockLayoutFitsGrid", () => {
  it("keeps a layout whose windows share out its grid, with or without gaps between them", () => {
    expect(dockLayoutFitsGrid(sceneLayout(1600, 900, [260, 1040, 300], [580, 320], [740, 160]))).toBe(true);
    expect(dockLayoutFitsGrid(sceneLayout(1600, 900, [255.33, 822.33, 514.33], [578, 318], [738, 158]))).toBe(true);
  });

  it("rejects a layout captured from a dock laid out at 0 × 0, whose windows sit at their minimums", () => {
    // Dockview reports a 100 × 100 grid holding three 100 px columns of two 100 px rows.
    expect(dockLayoutFitsGrid(sceneLayout(100, 100, [100, 100, 100], [100, 100], [100, 100]))).toBe(false);
  });

  it("rejects a layout whose columns fit but whose rows overflow the grid's height", () => {
    expect(dockLayoutFitsGrid(sceneLayout(1600, 900, [260, 1040, 300], [580, 320], [800, 200]))).toBe(false);
  });

  it("leaves a hidden window out of the share", () => {
    const layout = sceneLayout(1600, 900, [260, 1040, 300], [580, 320], [740, 160]);
    (layout.grid.root.data[2] as Record<string, unknown>).visible = false;
    (layout.grid.root.data[1] as { size: number }).size = 1340;
    expect(dockLayoutFitsGrid(layout)).toBe(true);
  });

  it("rejects a layout without a sized grid", () => {
    expect(dockLayoutFitsGrid(null)).toBe(false);
    expect(dockLayoutFitsGrid({ panels: {} })).toBe(false);
    expect(dockLayoutFitsGrid(sceneLayout(0, 0, [0, 0, 0], [0, 0], [0, 0]))).toBe(false);
  });
});

describe("dockHostLaidOut", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("counts a host no display: none hides, and not one inside a hidden tab or out of the document", () => {
    const tab = document.createElement("div");
    const host = document.createElement("div");
    tab.append(host);
    expect(dockHostLaidOut(host)).toBe(false);
    document.body.append(tab);
    expect(dockHostLaidOut(host)).toBe(true);
    tab.style.display = "none";
    expect(dockHostLaidOut(host)).toBe(false);
  });
});
