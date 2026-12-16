// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachPlayCursor } from "./play-cursor";

describe("attachPlayCursor", () => {
  it("hides the CSS cursor by default and restores it for mouse when shown", () => {
    const canvas = {
      style: { cursor: "" },
      parentElement: null,
    } as HTMLCanvasElement;
    const cursor = attachPlayCursor(canvas);
    expect(canvas.style.cursor).toBe("none");
    cursor.setVisible(true);
    cursor.notePointer("mouse", 4, 8);
    expect(canvas.style.cursor).toBe("default");
    cursor.notePointer("touch", 10, 12);
    expect(canvas.style.cursor).toBe("none");
    cursor.setVisible(false);
    expect(canvas.style.cursor).toBe("none");
    cursor.dispose();
    expect(canvas.style.cursor).toBe("");
  });

  it("does not require canvas.style (NullEngine FakeCanvas)", () => {
    const canvas = { parentElement: null } as HTMLCanvasElement;
    const cursor = attachPlayCursor(canvas);
    cursor.setVisible(true);
    cursor.notePointer("mouse", 0, 0);
    cursor.dispose();
  });
});

type Box = { left: number; top: number; width: number; height: number };

function stubRect(element: Element, box: Box) {
  element.getBoundingClientRect = () =>
    ({ ...box, x: box.left, y: box.top, right: box.left + box.width, bottom: box.top + box.height, toJSON: () => box }) as DOMRect;
}

/** jsdom has no layout: offsetParent is what a browser reports for the ring. */
function stubOffsetParent(resolve: (element: HTMLElement) => Element | null) {
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function (this: HTMLElement) {
    return this.style.display === "none" ? null : resolve(this);
  });
}

function scrollPage(x: number, y: number) {
  Object.defineProperty(window, "scrollX", { value: x, configurable: true });
  Object.defineProperty(window, "scrollY", { value: y, configurable: true });
}

function ringOf(parent: HTMLElement) {
  return parent.querySelector<HTMLElement>('[data-play-cursor="touch"]');
}

describe("attachPlayCursor touch ring", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    scrollPage(0, 0);
    document.body.replaceChildren();
  });

  /** A 320x180 game letterboxed in a 1024x768 Play overlay: bars of 352 and 294 px. */
  function letterboxed(position: "relative" | "static", origin = { left: 0, top: 0 }) {
    const parent = document.createElement("div");
    parent.style.position = position;
    const canvas = document.createElement("canvas");
    parent.appendChild(canvas);
    document.body.appendChild(parent);
    stubRect(parent, { left: origin.left, top: origin.top, width: 1024, height: 768 });
    stubRect(canvas, { left: origin.left + 352, top: origin.top + 294, width: 320, height: 180 });
    return { parent, canvas };
  }

  it("stays hidden until Show Cursor and a touch, then follows the last touch point", () => {
    const { parent, canvas } = letterboxed("relative");
    stubOffsetParent(() => parent);
    const cursor = attachPlayCursor(canvas);
    const ring = ringOf(parent)!;
    expect(ring.style.display).toBe("none");
    expect(ring.style.pointerEvents).toBe("none");
    cursor.notePointer("touch", 10, 12);
    expect(ring.style.display).toBe("none");
    cursor.setVisible(true);
    expect(ring.style.display).toBe("block");
    expect(canvas.style.cursor).toBe("none");
  });

  it("centres the ring on the touch point for a canvas inset in a positioned parent", () => {
    // The overlay itself sits below a 40 px toolbar.
    const { parent, canvas } = letterboxed("relative", { left: 0, top: 40 });
    stubOffsetParent(() => parent);
    const cursor = attachPlayCursor(canvas);
    cursor.setVisible(true);
    cursor.notePointer("touch", 10, 12);
    const ring = ringOf(parent)!;
    // translate(-50%, -50%) puts the ring's centre on left/top.
    expect(ring.style.transform).toBe("translate(-50%, -50%)");
    expect([ring.style.left, ring.style.top]).toEqual(["362px", "306px"]);
    // The canvas re-centres (window resize) between touches.
    stubRect(canvas, { left: 100, top: 80, width: 320, height: 180 });
    cursor.notePointer("touch", 10, 12);
    expect([ring.style.left, ring.style.top]).toEqual(["110px", "52px"]);
  });

  it("centres the ring on the touch point for an unpositioned parent on a scrolled page", () => {
    const { parent, canvas } = letterboxed("static");
    // A browser reports the unpositioned body; the containing block is the initial one.
    stubOffsetParent(() => document.body);
    scrollPage(5, 7);
    const cursor = attachPlayCursor(canvas);
    cursor.setVisible(true);
    cursor.notePointer("touch", 10, 12);
    const ring = ringOf(parent)!;
    expect([ring.style.left, ring.style.top]).toEqual(["367px", "313px"]);
  });

  it("hides the ring and restores the OS cursor for a mouse, and removes the ring on dispose", () => {
    const { parent, canvas } = letterboxed("relative");
    stubOffsetParent(() => parent);
    const cursor = attachPlayCursor(canvas);
    cursor.setVisible(true);
    cursor.notePointer("touch", 10, 12);
    cursor.notePointer("mouse", 20, 30);
    expect(ringOf(parent)!.style.display).toBe("none");
    expect(canvas.style.cursor).toBe("default");
    cursor.dispose();
    expect(ringOf(parent)).toBeNull();
    expect(canvas.style.cursor).toBe("");
  });
});
