import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dockFocusPlace, returnDockFocus } from "./dock-focus-place";

type Api = Parameters<typeof returnDockFocus>[0];

let frames: FrameRequestCallback[] = [];
const frame = () => frames.splice(0).forEach((run) => run(0));

/** Dock windows by id, each with its content's markup. */
function dock(windows: Record<string, string>, active: string): Api & { close: (id: string) => void; open: (id: string, html: string) => void } {
  const panels = new Map<string, { id: string; view: { content: { element: HTMLElement } } }>();
  const open = (id: string, html: string) => {
    const element = document.createElement("div");
    element.innerHTML = html;
    document.body.append(element);
    panels.set(id, { id, view: { content: { element } } });
  };
  for (const [id, html] of Object.entries(windows)) open(id, html);
  return {
    get panels() { return [...panels.values()]; },
    get activePanel() { return panels.get(active); },
    getPanel: (id: string) => panels.get(id),
    open,
    close: (id: string) => { panels.get(id)?.view.content.element.remove(); panels.delete(id); },
  } as unknown as ReturnType<typeof dock>;
}

const CANVAS = '<button>Tool</button><canvas tabindex="-1"></canvas>';
const TREE = '<input /><div role="tree" tabindex="0"></div>';

beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => frames.push(run));
  Element.prototype.checkVisibility ??= () => true;
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("focuses the same element again when its window stayed", () => {
  const api = dock({ viewport: CANVAS }, "viewport");
  const canvas = document.querySelector("canvas")!;
  canvas.focus();
  const place = dockFocusPlace(api)!;
  expect(place.panelId).toBe("viewport");
  canvas.blur();
  returnDockFocus(api, place);
  frame();
  expect(document.activeElement).toBe(canvas);
});

it("hands the focus to the window in front while its own is closed, and back once that has mounted again", () => {
  const api = dock({ viewport: CANVAS, outliner: TREE }, "viewport");
  document.querySelector<HTMLElement>('[role="tree"]')!.focus();
  const place = dockFocusPlace(api)!;
  api.close("outliner");
  const took = vi.fn();
  returnDockFocus(api, place, took);
  frame();
  expect(took).toHaveBeenCalledWith(document.querySelector("canvas"));

  document.querySelector("canvas")!.blur();
  api.open("outliner", "");
  returnDockFocus(api, place);
  frame();
  expect(document.activeElement).toBe(document.body);
  api.getPanel("outliner")!.view.content.element.innerHTML = TREE;
  frame();
  expect(document.activeElement?.getAttribute("role")).toBe("tree");
});

it("leaves a focus that moved elsewhere meanwhile", () => {
  const api = dock({ viewport: CANVAS }, "viewport");
  document.querySelector("canvas")!.focus();
  const place = dockFocusPlace(api)!;
  document.querySelector("button")!.focus();
  returnDockFocus(api, place);
  frame();
  expect(document.activeElement?.textContent).toBe("Tool");
});
