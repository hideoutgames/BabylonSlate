import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepFieldAboveKeyboard, KEYBOARD_SETTLE_MS } from "./keep-field-above-keyboard";

class FakeVisualViewport extends EventTarget {
  height = 800;
  width = 1000;
  offsetTop = 0;
  offsetLeft = 0;
  scale = 1;
}

let viewport: FakeVisualViewport;
let stop: () => void;
let root: HTMLElement;
/** Layout: each element's place in its scroll container's content, which moves with scrolling and the shifts. */
const places = new Map<Element, { top: number; height: number }>();

const moved = (element: HTMLElement) => -(parseFloat(element.style.top || "0") + parseFloat(/translateY\((-?\d+)px\)/.exec(element.style.transform)?.[1] ?? "0"));
function place<T extends HTMLElement>(element: T, top: number, height: number): T {
  places.set(element, { top, height });
  element.getBoundingClientRect = () => {
    let y = places.get(element)!.top;
    for (let at: HTMLElement | null = element; at; at = at.parentElement) y -= moved(at) + (at === element ? 0 : at.scrollTop);
    return new DOMRect(0, y, 100, height);
  };
  return element;
}
function scroller(top: number, height: number, content: number, parent: HTMLElement = root): HTMLElement {
  const element = place(document.createElement("div"), top, height);
  element.style.overflowY = "auto";
  let scrolled = 0;
  Object.defineProperties(element, {
    clientHeight: { value: height },
    scrollHeight: { value: content },
    scrollTop: { get: () => scrolled, set: (next: number) => { scrolled = Math.max(0, Math.min(content - height, next)); } },
  });
  parent.append(element);
  return element;
}
function field(top: number, parent: HTMLElement = root): HTMLInputElement {
  const input = place(document.createElement("input"), top, 30);
  parent.append(input);
  return input;
}
const settle = () => vi.advanceTimersByTime(KEYBOARD_SETTLE_MS);
function keyboard(height: number, offsetTop = 0): void {
  Object.assign(viewport, { height: 800 - height, offsetTop });
  viewport.dispatchEvent(new Event("resize"));
}
const bottom = (element: HTMLElement) => element.getBoundingClientRect().bottom;

beforeEach(() => {
  vi.useFakeTimers();
  viewport = new FakeVisualViewport();
  vi.stubGlobal("visualViewport", viewport);
  vi.stubGlobal("innerHeight", 800);
  root = place(document.createElement("div"), 0, 800);
  root.id = "root";
  document.body.append(root);
  stop = keepFieldAboveKeyboard();
});
afterEach(() => {
  stop();
  document.body.replaceChildren();
  places.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("keepFieldAboveKeyboard", () => {
  it("moves the page up for a field nothing can scroll, and back when the keyboard closes", () => {
    const input = field(700);
    input.focus();
    settle();
    expect(bottom(input)).toBe(730);
    keyboard(300);
    settle();
    expect(bottom(input)).toBe(488);
    keyboard(0);
    expect(bottom(input)).toBe(730);
    expect(root.getAttribute("style")).toBe("");
  });

  it("scrolls the field's own list first and moves the page only by the rest", () => {
    const list = scroller(100, 700, 1200);
    const inList = field(700, list);
    inList.focus();
    keyboard(300);
    settle();
    expect(list.scrollTop).toBe(242);
    expect(root.style.top).toBe("");
    const last = field(1230, list);
    last.focus();
    settle();
    expect(list.scrollTop).toBe(500);
    expect(bottom(last)).toBe(488);
  });

  it("moves the page for a list that lies under the keyboard itself", () => {
    const list = scroller(600, 200, 400);
    const input = field(620, list);
    input.focus();
    keyboard(300);
    settle();
    expect(list.scrollTop).toBe(0);
    expect(bottom(input)).toBe(488);
  });

  it("leaves a visible field alone, also one iOS panned to while the check waited", () => {
    const high = field(200);
    high.focus();
    keyboard(300);
    settle();
    expect(root.style.top).toBe("");
    field(700).focus();
    vi.advanceTimersByTime(KEYBOARD_SETTLE_MS - 10);
    viewport.offsetTop = 250;
    viewport.dispatchEvent(new Event("scroll"));
    settle();
    expect(root.style.top).toBe("");
  });

  it("checks again when focus moves to another field and when the keyboard grows", () => {
    const low = field(700);
    keyboard(300);
    low.focus();
    settle();
    expect(bottom(low)).toBe(488);
    const high = field(100);
    high.focus();
    settle();
    // The page had moved it off the top.
    expect(high.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    low.focus();
    keyboard(400);
    settle();
    expect(bottom(low)).toBe(388);
  });

  it("does not follow a pan the user makes", () => {
    field(100).focus();
    keyboard(300);
    settle();
    viewport.offsetTop = 300;
    viewport.dispatchEvent(new Event("scroll"));
    settle();
    viewport.offsetTop = 0;
    viewport.dispatchEvent(new Event("scroll"));
    settle();
    expect(root.style.top).toBe("");
  });

  it("moves a dialog instead of the page behind it", () => {
    const portal = place(document.createElement("div"), 0, 0);
    const dialog = place(document.createElement("div"), 300, 450);
    dialog.style.position = "fixed";
    document.body.append(portal);
    portal.append(dialog);
    const input = field(700, dialog);
    input.focus();
    keyboard(300);
    settle();
    expect(bottom(input)).toBe(488);
    expect(root.style.top).toBe("");
    keyboard(0);
    expect(dialog.style.transform).toBe("");
  });

  it("does nothing for a hardware keyboard's bar, a pinch zoom, a control without typing or a read-only field", () => {
    const input = field(700);
    input.focus();
    keyboard(55);
    settle();
    viewport.scale = 2;
    keyboard(400);
    settle();
    viewport.scale = 1;
    for (const set of [() => { input.type = "checkbox"; }, () => { input.type = "text"; input.readOnly = true; }]) {
      set();
      keyboard(300);
      settle();
      keyboard(0);
    }
    expect(bottom(input)).toBe(730);
  });
});
