import { createElement, useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentEditStack, SetNodeDataCommand } from "@haptic/edit";
import type { SerializedGraph } from "@haptic/core";
import { CommitTextInput, NumberField, NumericDragField, PropertyGrid } from "@haptic/editor-kit";
import { dispatchPointerEvent, stubPointerCapture } from "@haptic/editor-kit/test-support/pointer-events";
import { attachEditGestureBoundaries } from "./edit-gesture-boundaries";

/** One node's data edited through a stack that the window's gesture boundaries end. */
function openNode<TData extends Record<string, unknown>>(data: TData) {
  const stack = new DocumentEditStack<SerializedGraph>({ maxEntries: 10, maxBytes: 10000 });
  const detach = attachEditGestureBoundaries(() => stack.endGesture(), () => stack.resumeGesture());
  let graph: SerializedGraph = {
    nodes: [{ id: "n", type: "literal.makeFloat", position: { x: 0, y: 0 }, data }],
    edges: [],
  };
  const current = () => graph.nodes[0]!.data as TData;
  return {
    stack,
    detach,
    write: (next: TData) => {
      graph = stack.apply(graph, new SetNodeDataCommand("n", current(), next)).doc;
    },
    /** The data now, then after each Undo until none is left. */
    undoAll: () => {
      const states = [current()];
      for (let step = stack.undo(graph); step; step = stack.undo(graph)) {
        graph = step.doc;
        states.push(current());
      }
      return states;
    },
  };
}

it("separates pointer gestures while retaining all updates in a multitouch gesture", () => {
  const stack = new DocumentEditStack<SerializedGraph>({
    maxEntries: 10,
    maxBytes: 10000,
  });
  const detach = attachEditGestureBoundaries(() => stack.endGesture());
  let graph: SerializedGraph = {
    nodes: [
      {
        id: "n",
        type: "literal.makeFloat",
        position: { x: 0, y: 0 },
        data: { value: 0 },
      },
    ],
    edges: [],
  };
  const edit = (value: number) => {
    graph = stack.apply(
      graph,
      new SetNodeDataCommand("n", graph.nodes[0]!.data, { value }),
    ).doc;
  };
  const pointer = (type: string, pointerId: number) =>
    window.dispatchEvent(Object.assign(new Event(type), { pointerId }));
  try {
    pointer("pointerdown", 1);
    edit(1);
    pointer("pointerdown", 2);
    edit(2);
    pointer("pointerup", 1);
    pointer("pointerup", 2);
    pointer("pointerdown", 3);
    edit(3);
    edit(4);
    pointer("pointerup", 3);
    graph = stack.undo(graph)!.doc;
    expect(graph.nodes[0]!.data.value).toBe(2);
    expect(stack.undo(graph)!.doc.nodes[0]!.data.value).toBe(0);
  } finally {
    detach();
  }
});

it("groups typing until an input commit or focus leaves the field", () => {
  const stack = new DocumentEditStack<SerializedGraph>({
    maxEntries: 10,
    maxBytes: 10000,
  });
  const detach = attachEditGestureBoundaries(() => stack.endGesture());
  const input = document.createElement("input");
  document.body.append(input);
  let graph: SerializedGraph = {
    nodes: [
      {
        id: "n",
        type: "literal.makeFloat",
        position: { x: 0, y: 0 },
        data: { value: 0 },
      },
    ],
    edges: [],
  };
  const edit = (value: number) => {
    graph = stack.apply(
      graph,
      new SetNodeDataCommand("n", graph.nodes[0]!.data, { value }),
    ).doc;
  };
  try {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "4", bubbles: true }),
    );
    edit(4);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "2", bubbles: true }),
    );
    edit(42);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    edit(43);
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    edit(44);
    graph = stack.undo(graph)!.doc;
    expect(graph.nodes[0]!.data.value).toBe(43);
    graph = stack.undo(graph)!.doc;
    expect(graph.nodes[0]!.data.value).toBe(42);
    expect(stack.undo(graph)!.doc.nodes[0]!.data.value).toBe(0);
  } finally {
    detach();
    input.remove();
  }
});

it("makes each key press on a focused slider one step and a held key one step", () => {
  const stack = new DocumentEditStack<SerializedGraph>({
    maxEntries: 10,
    maxBytes: 10000,
  });
  const detach = attachEditGestureBoundaries(() => stack.endGesture());
  const slider = document.createElement("input");
  slider.type = "range";
  document.body.append(slider);
  let graph: SerializedGraph = {
    nodes: [
      {
        id: "n",
        type: "literal.makeFloat",
        position: { x: 0, y: 0 },
        data: { value: 0 },
      },
    ],
    edges: [],
  };
  const press = (value: number, repeat = false) => {
    slider.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", repeat, bubbles: true }),
    );
    graph = stack.apply(
      graph,
      new SetNodeDataCommand("n", graph.nodes[0]!.data, { value }),
    ).doc;
  };
  try {
    press(1);
    press(2);
    // Held: the first press, then auto-repeat.
    press(3);
    press(4, true);
    press(5, true);
    graph = stack.undo(graph)!.doc;
    expect(graph.nodes[0]!.data.value).toBe(2);
    graph = stack.undo(graph)!.doc;
    expect(graph.nodes[0]!.data.value).toBe(1);
    expect(stack.undo(graph)!.doc.nodes[0]!.data.value).toBe(0);
  } finally {
    detach();
    slider.remove();
  }
});

describe("focus that moves during a press", () => {
  let history: ReturnType<typeof openNode<{ value: number }>>;
  const panel = document.createElement("div");
  const field = document.createElement("input");
  const pointer = (type: string, pointerId: number, pointerType = "touch", isPrimary = true) =>
    window.dispatchEvent(Object.assign(new Event(type), { pointerId, pointerType, isPrimary }));
  const focusLeaves = (element: Element) =>
    element.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  const edit = (value: number) => history.write({ value });
  const undoAll = () => history.undoAll().map((data) => data.value);
  beforeEach(() => {
    history = openNode({ value: 0 });
    document.body.append(panel, field);
  });
  afterEach(() => {
    history.detach();
    panel.remove();
    field.remove();
  });

  it("keeps a drag one step when its control takes focus after the first edit", () => {
    pointer("pointerdown", 1);
    edit(1);
    focusLeaves(panel);
    edit(2);
    edit(3);
    pointer("pointerup", 1);
    expect(undoAll()).toEqual([3, 0]);
  });

  it.each(["Shift", "Control", "Alt", "Meta"])("keeps a drag one step when %s goes down during it", (key) => {
    pointer("pointerdown", 1);
    edit(1);
    window.dispatchEvent(new KeyboardEvent("keydown", { key }));
    edit(2);
    pointer("pointerup", 1);
    expect(undoAll()).toEqual([2, 0]);
  });

  it("drops the step of a drag that ends where it began", () => {
    pointer("pointerdown", 1);
    edit(1);
    focusLeaves(panel);
    edit(0);
    pointer("pointerup", 1);
    pointer("pointerdown", 2);
    expect(history.stack.canUndo).toBe(false);
  });

  it("keeps an edit a text field commits as the press leaves it apart from the drag", () => {
    pointer("pointerdown", 1);
    // The field's blur commits before focusout reaches the window.
    edit(5);
    focusLeaves(field);
    edit(6);
    edit(7);
    pointer("pointerup", 1);
    expect(undoAll()).toEqual([7, 5, 0]);
  });

  it("starts a new step at the next press, and when focus moves after it, although a release was lost", () => {
    pointer("pointerdown", 1);
    edit(1);
    pointer("pointerdown", 2);
    edit(2);
    pointer("pointerup", 2);
    focusLeaves(panel);
    edit(3);
    expect(undoAll()).toEqual([3, 2, 1, 0]);
  });

  it("keeps a pen drag one step when a finger or palm touches down", () => {
    pointer("pointerdown", 1, "pen");
    edit(1);
    pointer("pointerdown", 2);
    pointer("pointerdown", 3, "touch", false);
    edit(2);
    pointer("pointerup", 3, "touch", false);
    pointer("pointerup", 2);
    edit(3);
    pointer("pointerup", 1, "pen");
    expect(undoAll()).toEqual([3, 0]);
  });
});

describe("a field that corrects what was typed as the edit ends", () => {
  let history: ReturnType<typeof openNode<{ value: number }>>;
  const write = (value: number) => history.write({ value });
  beforeEach(() => { history = openNode({ value: 4 }); });
  afterEach(() => { cleanup(); history.detach(); });
  /** Types `keys` one at a time, as a person does, so the values on the way are sent. */
  const typeKeys = (keys: string) => {
    const field = screen.getByRole("textbox");
    act(() => field.focus());
    for (let end = 1; end <= keys.length; end++) {
      fireEvent.keyDown(field, { key: keys[end - 1] });
      fireEvent.change(field, { target: { value: keys.slice(0, end) } });
    }
    return field;
  };
  function Host({ kind }: { kind: typeof NumericDragField | typeof NumberField }) {
    const [value, setValue] = useState(4);
    const props = { value, min: 0, max: 16, onChange: (next: number) => { write(next); setValue(next); } };
    return kind === NumberField ? createElement(NumberField, props) : createElement(NumericDragField, props);
  }
  const undoAll = () => history.undoAll().map((data) => data.value);

  it.each([["NumericDragField", NumericDragField], ["NumberField", NumberField]] as const)(
    "%s: clamping on Enter, or when a press moves focus away, is part of the typed step", (_name, kind) => {
      for (const end of ["enter", "press"]) {
        render(createElement(Host, { kind }));
        const field = typeKeys("19");
        if (end === "enter") fireEvent.keyDown(field, { key: "Enter" });
        else {
          // Such as a mouse on a panel's own scroll region, which leaves the draft to the focus it moves.
          window.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 1, pointerType: "mouse", isPrimary: true }));
          act(() => field.blur());
          window.dispatchEvent(Object.assign(new Event("pointerup"), { pointerId: 1 }));
        }
        expect(undoAll()).toEqual([16, 4]);
        cleanup();
      }
    });

  it("leaves no step when the typed text is refused and the value goes back", () => {
    render(createElement(Host, { kind: NumericDragField }));
    fireEvent.keyDown(typeKeys("12x"), { key: "Enter" });
    expect(undoAll()).toEqual([4]);
  });

  it("does not join a commit to an earlier step when nothing was sent while typing", () => {
    function Text() {
      const [value, setValue] = useState("4");
      return createElement(CommitTextInput, { value, onCommit: (next: string) => { write(Number(next)); setValue(next); } });
    }
    render(createElement(Text));
    fireEvent.keyDown(typeKeys("5"), { key: "Enter" });
    fireEvent.keyDown(typeKeys("6"), { key: "Enter" });
    expect(undoAll()).toEqual([6, 5, 4]);
  });
});

describe("a slider row", () => {
  // A 100px control with a 16px edge-aligned thumb and a 0-84 range: a value sits at 8px + value.
  const at = (value: number) => ({ clientX: 8 + value, clientY: 10 });
  let history: ReturnType<typeof openNode<{ label: string; size: number }>>;
  let restorePointerCapture = () => {};
  beforeEach(() => {
    vi.useFakeTimers();
    restorePointerCapture = stubPointerCapture();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.dataset.slot === "slider-thumb"
        ? new DOMRect(this.querySelector("input")!.valueAsNumber, 2, 16, 16)
        : new DOMRect(0, 0, 100, 20);
    });
    history = openNode({ label: "", size: 42 });
    /** As an Inspector does, each field writes the whole data it was rendered with, and its own change. */
    function Inspector() {
      const [data, setData] = useState({ label: "", size: 42 });
      const write = (next: typeof data) => {
        history.write(next);
        setData(next);
      };
      return createElement("div", { tabIndex: -1, "data-testid": "panel", style: { overflowY: "auto" } },
        createElement(CommitTextInput, { value: data.label, onCommit: (label) => write({ ...data, label }), "data-testid": "label" }),
        createElement(PropertyGrid, {
          rows: [{
            kind: "slider", id: "size", label: "Size", value: data.size, min: 0, max: 84,
            onChange: (size) => write({ ...data, size }),
          }],
        }));
    }
    render(createElement(Inspector));
  });
  afterEach(() => {
    cleanup();
    history.detach();
    restorePointerCapture();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const part = (name: string) => screen.getByTestId("property-size-slider").querySelector(`[data-slot="slider-${name}"]`)!;
  const type = (testId: string, text: string) => {
    const field = screen.getByTestId(testId);
    act(() => field.focus());
    fireEvent.change(field, { target: { value: text } });
  };
  /**
   * Drags from `from` through `values` as a browser does: a mouse press moves focus to the focusable element around
   * its target unless the page cancels the press, and a frame runs only after the first move.
   */
  const drag = (target: Element, pointerType: "mouse" | "touch", from: number, values: number[]) => {
    const press = vi.fn<(event: Event) => void>();
    window.addEventListener("pointerdown", press, { once: true });
    act(() => dispatchPointerEvent(target, "pointerdown", { pointerType, ...at(from), buttons: 1 }));
    if (pointerType === "mouse" && !press.mock.calls[0]![0].defaultPrevented) act(() => screen.getByTestId("panel").focus());
    for (const value of values) {
      act(() => dispatchPointerEvent(target, "pointermove", { pointerType, ...at(value), buttons: 1 }));
      act(() => vi.advanceTimersToNextFrame());
    }
    act(() => dispatchPointerEvent(target, "pointerup", { pointerType, ...at(values.at(-1) ?? from) }));
  };
  const undoSizes = () => history.undoAll().map((data) => data.size);

  it.each(["mouse", "touch"] as const)("records one step for a %s drag of its thumb", (pointerType) => {
    act(() => screen.getByTestId("panel").focus());
    drag(part("thumb"), pointerType, 42, [50, 60, 70]);
    expect(undoSizes()).toEqual([70, 42]);
  });

  it("records one step for a mouse press on its track and the drag that follows", () => {
    act(() => screen.getByTestId("panel").focus());
    drag(part("track"), "mouse", 20, [25, 30]);
    expect(undoSizes()).toEqual([30, 42]);
  });

  it("keeps the value a press on its track sets over the one being typed in its number field", () => {
    type("property-size", "10");
    drag(part("track"), "mouse", 60, []);
    expect(undoSizes()).toEqual([60, 10, 42]);
  });

  it.each(["mouse", "touch"] as const)("keeps the thumb under the %s when a typed value commits as it is grabbed", (pointerType) => {
    // Out of range, so the field sends nothing until it loses focus, then clamps to 84 and moves the thumb there.
    type("property-size", "999");
    drag(part("thumb"), pointerType, 42, [50, 60, 70]);
    expect(undoSizes()).toEqual([70, 84, 42]);
  });

  it.each([
    { pointerType: "mouse", target: "track", from: 20 },
    { pointerType: "mouse", target: "thumb", from: 42 },
    { pointerType: "touch", target: "thumb", from: 42 },
  ] as const)("commits text typed in another field as its own step before a $pointerType drag from the $target", ({ pointerType, target, from }) => {
    type("label", "Title");
    drag(part(target), pointerType, from, [50, 60, 70]);
    expect(history.undoAll()).toEqual([
      { label: "Title", size: 70 },
      { label: "Title", size: 42 },
      { label: "", size: 42 },
    ]);
  });

  it("leaves the typed text alone when a touch swipe on its track scrolls the panel", () => {
    type("label", "Title");
    const swipe = (kind: "pointerdown" | "pointermove" | "pointercancel", value: number) => act(() => dispatchPointerEvent(part("track"), kind, { pointerType: "touch", ...at(value), buttons: 1 }));
    swipe("pointerdown", 20);
    swipe("pointermove", 25);
    // The browser takes the touch from the page once it scrolls with it.
    swipe("pointercancel", 25);
    expect(document.activeElement).toBe(screen.getByTestId("label"));
    expect(history.undoAll()).toEqual([{ label: "", size: 42 }]);
  });
});
