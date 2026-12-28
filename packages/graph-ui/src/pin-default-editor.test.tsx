import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushTextDrafts } from "@haptic/editor-kit";
import { PinDefaultEditor } from "./pin-default-editor";
import type { PinDefaultEditorRequest } from "./pin-default-editor-context";
import { pinDefaultPreview, readPinDefaultValue } from "./pin-default-preview";

afterEach(cleanup);

function request(kind: string, value: unknown, onChange: (value: unknown) => void = vi.fn()): PinDefaultEditorRequest {
  const pin = { id: "value", name: "Value", direction: "in" as const, kind: "data" as const, type: { kind } };
  return { nodeId: "node", nodeData: {}, pin, value, preview: pinDefaultPreview(pin, { "default:value": value }, false)!, disabled: false, onChange };
}

describe("inline default editing sessions", () => {
  it.each(["string", "float"])("discards an unfinished %s draft when an authoritative value changes", (kind) => {
    const initial = request(kind, kind === "string" ? "Before" : 2);
    const { rerender } = render(<PinDefaultEditor {...initial} />);
    const input = screen.getByRole("textbox", { name: "Value" });
    act(() => input.focus());
    fireEvent.change(input, { target: { value: kind === "string" ? "Uncommitted" : "7" } });
    expect(initial.onChange).not.toHaveBeenCalled();
    const incoming = kind === "string" ? "Undo" : 3;
    rerender(<PinDefaultEditor {...request(kind, incoming, initial.onChange)} />);
    fireEvent.blur(screen.getByRole("textbox", { name: "Value" }));
    expect((screen.getByRole("textbox", { name: "Value" }) as HTMLInputElement).value).toBe(String(incoming));
    expect(initial.onChange).not.toHaveBeenCalled();
  });

  it.each([
    ["float", "Value", 0],
    ["int", "Value", 0],
    ["vec3", "Value Y", { x: 0, y: 0, z: 0 }],
  ] as const)("starts a %s the node has its own value for blank, and stores the 0 typed into it", (kind, field, stored) => {
    const onChange = vi.fn();
    const unset = (): PinDefaultEditorRequest => {
      const base = request(kind, undefined, onChange);
      const pin = { ...base.pin, blankWhenUnset: true };
      return { ...base, pin, value: readPinDefaultValue(pin, {}), preview: pinDefaultPreview(pin, {}, false)! };
    };
    render(<PinDefaultEditor {...unset()} />);
    const input = () => screen.getByRole("textbox", { name: field }) as HTMLInputElement;
    expect(screen.getAllByRole("textbox").map((entry) => (entry as HTMLInputElement).value).join("")).toBe("");
    // A look inside changes nothing, nor does Escape or text deleted again.
    act(() => input().focus());
    fireEvent.blur(input());
    act(() => input().focus());
    fireEvent.change(input(), { target: { value: "5" } });
    fireEvent.keyDown(input(), { key: "Escape" });
    act(() => input().focus());
    fireEvent.change(input(), { target: { value: "5" } });
    fireEvent.change(input(), { target: { value: "" } });
    fireEvent.blur(input());
    expect(onChange).not.toHaveBeenCalled();
    expect(input().value).toBe("");
    expect(screen.queryByText(/Invalid/)).toBeNull();
    act(() => input().focus());
    fireEvent.change(input(), { target: { value: "0" } });
    fireEvent.blur(input());
    expect(onChange).toHaveBeenCalledExactlyOnceWith(stored);
  });

  it.each(["string", "float"])("cancels a %s edit with Escape", (kind) => {
    const initial = request(kind, kind === "string" ? "Before" : 2);
    render(<PinDefaultEditor {...initial} />);
    const input = screen.getByRole("textbox", { name: "Value" });
    act(() => input.focus());
    fireEvent.change(input, { target: { value: kind === "string" ? "Uncommitted" : "7" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(initial.onChange).not.toHaveBeenCalled();
    expect((screen.getByRole("textbox", { name: "Value" }) as HTMLInputElement).value).toBe(kind === "string" ? "Before" : "2");
  });

  it.each([
    ["string", "Before", "Value", "Typed", "Typed"],
    ["float", 2, "Value", "7", 7],
    ["vec3", { x: 1, y: 2, z: 3 }, "Value X", "7", { x: 7, y: 2, z: 3 }],
  ] as const)("commits a typed %s draft when Save All flushes drafts, and its later blur adds nothing", (kind, initial, field, typed, stored) => {
    // Save All by keyboard leaves focus in the field; pressing Play next blurs it.
    const onChange = vi.fn();
    function Host() {
      const [value, setValue] = useState<unknown>(initial);
      return <PinDefaultEditor {...request(kind, value, (next) => { onChange(next); setValue(next); })} />;
    }
    render(<Host />);
    const input = screen.getByRole("textbox", { name: field });
    act(() => input.focus());
    fireEvent.change(input, { target: { value: typed } });
    expect(onChange).not.toHaveBeenCalled();
    act(() => flushTextDrafts());
    expect(onChange).toHaveBeenCalledExactlyOnceWith(stored);
    fireEvent.blur(screen.getByRole("textbox", { name: field }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("textbox", { name: field }) as HTMLInputElement).value).toBe(typed);
  });

  it("puts back the value from before a typed edit that ends on an invalid expression, and follows the pin afterwards", () => {
    const initial = request("float", 5);
    const { rerender } = render(<PinDefaultEditor {...initial} />);
    const input = screen.getByRole("textbox", { name: "Value" });
    act(() => input.focus());
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.change(input, { target: { value: "12+" } });
    fireEvent.blur(input);
    // Nothing of what was typed is stored, not the 12 it passed on the way.
    expect(initial.onChange).not.toHaveBeenCalled();
    expect((screen.getByRole("textbox", { name: "Value" }) as HTMLInputElement).value).toBe("5");
    // The field holds no draft of its own after that: a value set elsewhere (an Undo) shows.
    rerender(<PinDefaultEditor {...initial} value={7} />);
    expect((screen.getByRole("textbox", { name: "Value" }) as HTMLInputElement).value).toBe("7");
  });

  it("ends a numeric scrub with one bounded commit without changing the graph during the gesture", () => {
    const initial = request("float", 0.5);
    initial.pin.min = 0;
    initial.pin.max = 1;
    render(<PinDefaultEditor {...initial} />);
    const scrub = screen.getByTestId("pin-default-node-value-scrub");
    const dispatch = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX });
      Object.defineProperty(event, "pointerId", { value: 1 });
      act(() => scrub.dispatchEvent(event));
    };
    dispatch("pointerdown", 0);
    dispatch("pointermove", 10);
    dispatch("pointermove", 100);
    expect(initial.onChange).not.toHaveBeenCalled();
    dispatch("pointerup", 100);
    expect(initial.onChange).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("commits an inline vector component once and preserves untouched full-precision axes", () => {
    const initial = request("vec3", { x: 1, y: 0.123456789, z: 3 });
    render(<PinDefaultEditor {...initial} />);
    const x = screen.getByRole("textbox", { name: "Value X" });
    fireEvent.change(x, { target: { value: "7" } });
    expect(initial.onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.blur(x);
    expect(initial.onChange).toHaveBeenCalledExactlyOnceWith({ x: 7, y: 0.123456789, z: 3 });
  });

  it.each([
    ["vec2", ["X", "Y"]],
    ["vec3", ["X", "Y", "Z"]],
    ["vec4", ["X", "Y", "Z", "W"]],
    ["quat", ["X", "Y", "Z", "W"]],
    ["rotator", ["Pitch", "Yaw", "Roll"]],
  ] as const)("shows %s components directly on the pin", (kind, axes) => {
    render(<PinDefaultEditor {...request(kind, {})} />);
    expect(screen.getAllByRole("textbox")).toHaveLength(axes.length);
    for (const axis of axes) expect(screen.getByRole("textbox", { name: `Value ${axis}` })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit Value" })).toBeNull();
  });

  it("keeps the next vector component mounted while another component commits", () => {
    const initial = request("vec3", { x: 1, y: 2, z: 3 });
    const { rerender } = render(<PinDefaultEditor {...initial} />);
    const y = screen.getByRole("textbox", { name: "Value Y" });
    const x = screen.getByRole("textbox", { name: "Value X" });
    fireEvent.change(x, { target: { value: "7" } });
    fireEvent.blur(x);
    act(() => y.focus());
    rerender(<PinDefaultEditor {...request("vec3", { x: 7, y: 2, z: 3 }, initial.onChange)} />);
    expect(screen.getByRole("textbox", { name: "Value Y" })).toBe(y);
    expect(document.activeElement).toBe(y);
  });

  it("discards a vector component draft when read-only is enabled and does not revive it", () => {
    const initial = request("vec3", { x: 1, y: 2, z: 3 });
    const { rerender } = render(<PinDefaultEditor {...initial} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Value X" }), { target: { value: "7" } });
    rerender(<PinDefaultEditor {...initial} disabled />);
    expect(screen.getByRole("textbox", { name: "Value X" }).hasAttribute("disabled")).toBe(true);
    rerender(<PinDefaultEditor {...initial} />);
    expect((screen.getByRole("textbox", { name: "Value X" }) as HTMLInputElement).value).toBe("1");
    fireEvent.blur(screen.getByRole("textbox", { name: "Value X" }));
    expect(initial.onChange).not.toHaveBeenCalled();
  });

  it("opens the color palette directly and commits one RGBA value on Done", () => {
    const initial = request("color", { x: 1, y: 0, z: 0, w: 0.25 });
    render(<PinDefaultEditor {...initial} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Value" }));
    expect(screen.getByRole("slider", { name: "Saturation and Brightness" })).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Hex" }), { target: { value: "#123456" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Alpha Value" }), { target: { value: "0.5" } });
    expect(initial.onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(initial.onChange).toHaveBeenCalledExactlyOnceWith({ x: 18 / 255, y: 52 / 255, z: 86 / 255, w: 0.5 });
  });

  it("uses the RGB-only picker for a material color-hinted Vector3", () => {
    const initial = request("vec3", { x: 1, y: 0, z: 0, w: 1 });
    initial.pin.colorHint = true;
    initial.preview = { kind: "color", rgb: "rgb(255, 0, 0)" };
    render(<PinDefaultEditor {...initial} />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Value" }));
    expect(screen.getByRole("slider", { name: "Saturation and Brightness" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Alpha Value" })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Hex" }), { target: { value: "#000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(initial.onChange).toHaveBeenCalledExactlyOnceWith({ x: 0, y: 0, z: 0, w: 1 });
  });

  it("keeps editing events away from node dragging, navigation, and Delete shortcuts", () => {
    const graphPointerDown = vi.fn();
    const navigate = vi.fn();
    const graphKey = vi.fn();
    render(<div onPointerDown={graphPointerDown} onDoubleClick={navigate} onKeyDown={graphKey}>
      <PinDefaultEditor {...request("string", "Hello")} />
    </div>);
    const input = screen.getByRole("textbox", { name: "Value" });
    fireEvent.pointerDown(input);
    fireEvent.doubleClick(input);
    fireEvent.keyDown(input, { key: "Delete" });
    expect(graphPointerDown).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(graphKey).not.toHaveBeenCalled();
  });

  it.each([
    ["string", "Hello"],
    ["float", 2],
    ["vec3", { x: 1, y: 2, z: 3 }],
  ] as const)("lets Ctrl/Cmd chords typed in a %s literal reach the editor's shortcuts, and keeps plain keys off them", (kind, value) => {
    // The editor's shortcut dispatcher listens on the window, so Save All (Mod+S) runs from the field.
    const shortcuts = vi.fn();
    window.addEventListener("keydown", shortcuts);
    try {
      render(<PinDefaultEditor {...request(kind, value)} />);
      const input = screen.getAllByRole("textbox")[0]!;
      fireEvent.keyDown(input, { key: "Delete", code: "Delete" });
      fireEvent.keyDown(input, { key: "a", code: "KeyA" });
      expect(shortcuts).not.toHaveBeenCalled();
      expect(fireEvent.keyDown(input, { key: "s", code: "KeyS", ctrlKey: true })).toBe(true);
      expect(fireEvent.keyDown(input, { key: "k", code: "KeyK", metaKey: true })).toBe(true);
      expect(shortcuts.mock.calls.map(([event]) => (event as KeyboardEvent).code)).toEqual(["KeyS", "KeyK"]);
    } finally {
      window.removeEventListener("keydown", shortcuts);
    }
  });

  it("lets the host edit an Input Binding pin, else shows a set binding's read-only name and an unset one nothing", () => {
    const pin = { id: "binding", name: "Input Binding", direction: "in" as const, kind: "data" as const,
      type: { kind: "structRef", guid: "engine:InputBinding" } };
    const base: PinDefaultEditorRequest = { nodeId: "node", nodeType: "input.actionEvent", nodeData: {}, pin, value: undefined,
      preview: pinDefaultPreview(pin, {}, false)!, disabled: false, onChange: vi.fn() };
    const renderer = vi.fn((request: PinDefaultEditorRequest) => <span data-testid="host">{request.pin.id}</span>);
    const { rerender } = render(<PinDefaultEditor {...base} renderer={renderer} />);
    expect(screen.getByTestId("host").textContent).toBe("binding");
    expect(screen.getByTestId("host").closest(".nodrag")).not.toBeNull();
    expect(renderer).toHaveBeenCalledWith(expect.objectContaining({ nodeType: "input.actionEvent", pin }));
    // A node the host has no picker for (Set Input Action Binding): an unset pin shows no field.
    rerender(<PinDefaultEditor {...base} nodeType="input.setActionBinding" renderer={() => null} />);
    expect(document.querySelector("[data-pin-default]")).toBeNull();
    const data = { "default:binding": { Input: { Name: "Jump", Asset: "jump" } } };
    rerender(<PinDefaultEditor {...base} nodeType="input.setActionBinding" nodeData={data} value={data["default:binding"]}
      preview={pinDefaultPreview(pin, data, false)!} renderer={() => null} />);
    expect(document.querySelector("[data-pin-default-field]")?.textContent).toBe("Jump");
    // The read-only name is no control: pressing it still drags the node.
    expect(document.querySelector("[data-pin-default-field]")?.closest(".nodrag")).toBeNull();
  });
});
