import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  InputBindingsPanel,
  InputBindingDetailsPanel,
} from "./input-asset-panels";
import { InputAssetEditingProvider } from "../context/input-asset-editing-context";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

const apply = vi.hoisted(() => vi.fn(async () => true));
const documentKind = vi.hoisted(() => ({ value: "input-action" }));
const documentExtra = vi.hoisted(() => ({
  valueType: undefined as string | undefined,
  bindings: [] as Array<Record<string, unknown>>,
}));
vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: "jump" }),
}));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  activeDocumentId: "jump",
  openDocuments: [
    {
      id: "jump",
      ref: { kind: documentKind.value, path: "Jump.inputaction.hasset" },
      content: {
        valueType:
          documentExtra.valueType ??
          (documentKind.value === "input-axis" ? "1d" : "button"),
        bindings: [
          { id: "keyboard", device: "key", code: "Space" },
          { id: "pad", device: "gamepadButton", code: "0:0" },
          ...documentExtra.bindings,
        ],
      },
    },
  ],
  applyAssetDocumentChange: apply,
})));
afterEach(() => {
  cleanup();
  apply.mockClear();
  documentKind.value = "input-action";
  documentExtra.valueType = undefined;
  documentExtra.bindings = [];
});
const Editor = () => (
  <InputAssetEditingProvider>
    <InputBindingsPanel {...({} as IDockviewPanelProps)} />
    <InputBindingDetailsPanel {...({} as IDockviewPanelProps)} />
  </InputAssetEditingProvider>
);

describe("input asset editor", () => {
  it.each(["input-action", "input-axis"])(
    "adds mouse controls to %s through the unified authoring choices",
    (kind) => {
      documentKind.value = kind;
      render(<Editor />);
      fireEvent.click(screen.getByRole("button", { name: "Add Control" }));
      expect(screen.queryByTestId("search-item-pointer")).toBeNull();
      fireEvent.click(screen.getByTestId("search-item-mouseButton"));
      expect(apply).toHaveBeenLastCalledWith(
        "jump",
        expect.objectContaining({
          bindings: [
            expect.objectContaining({ id: "keyboard" }),
            expect.objectContaining({ id: "pad" }),
            expect.objectContaining({ device: "mouseButton", code: "" }),
          ],
        }),
      );
    },
  );

  it("authors Touch axis controls the way it authors Gamepad Axis controls", () => {
    documentKind.value = "input-axis";
    documentExtra.valueType = "2d";
    documentExtra.bindings = [
      { id: "stick", device: "touch", code: "joystick-y", component: "y" },
    ];
    render(<Editor />);
    fireEvent.click(screen.getByRole("button", { name: "Add Control" }));
    fireEvent.click(screen.getByTestId("search-item-touch"));
    expect(apply).toHaveBeenLastCalledWith(
      "jump",
      expect.objectContaining({
        bindings: [
          expect.objectContaining({ id: "keyboard" }),
          expect.objectContaining({ id: "pad" }),
          expect.objectContaining({ id: "stick" }),
          expect.objectContaining({ device: "touch", code: "", scale: 1 }),
        ],
      }),
    );

    const touch = screen.getByRole("group", { name: "Control 3" });
    expect(touch.textContent).toContain("Touch");
    expect(screen.getByTestId("input-control-stick").textContent).toContain(
      "Joystick Y",
    );
    fireEvent.click(touch);
    expect(screen.getByText("Direction")).toBeTruthy();
    expect(screen.getByText("Dead Zone")).toBeTruthy();
    expect(screen.queryByText("Value When Held")).toBeNull();
  });

  it("offers Mouse Axis on an Input Axis alone, with Scale and Sensitivity but no Dead Zone", () => {
    const action = render(<Editor />);
    fireEvent.click(screen.getByRole("button", { name: "Add Control" }));
    expect(screen.getByTestId("search-item-gamepadAxis")).toBeTruthy();
    expect(screen.queryByTestId("search-item-mouseAxis")).toBeNull();
    action.unmount();

    documentKind.value = "input-axis";
    documentExtra.valueType = "2d";
    documentExtra.bindings = [{ id: "mouse", device: "mouseAxis", code: "y", component: "y" }];
    render(<Editor />);
    fireEvent.click(screen.getByRole("button", { name: "Add Control" }));
    fireEvent.click(screen.getByTestId("search-item-mouseAxis"));
    expect(apply).toHaveBeenLastCalledWith("jump", expect.objectContaining({
      bindings: expect.arrayContaining([expect.objectContaining({ device: "mouseAxis", code: "", scale: 1 })]),
    }));
    expect(screen.getByTestId("input-control-mouse").textContent).toContain("Mouse Y");
    fireEvent.click(screen.getByRole("group", { name: "Control 3" }));
    for (const label of ["Direction", "Scale", "Sensitivity", "Invert"]) expect(screen.getByText(label)).toBeTruthy();
    for (const label of ["Dead Zone", "Value When Held"]) expect(screen.queryByText(label)).toBeNull();
  });

  it.each(["input-action", "input-axis"])(
    "selects %s controls from the whole row or keyboard without trapping child controls",
    (kind) => {
      documentKind.value = kind;
      render(<Editor />);
      const keyboard = screen.getByRole("group", { name: "Control 1" });
      const gamepad = screen.getByRole("group", { name: "Control 2" });

      fireEvent.click(keyboard);
      expect(keyboard.getAttribute("aria-current")).toBe("true");
      expect(screen.getByText("Shift Required")).toBeTruthy();
      fireEvent.keyDown(gamepad, { key: "Enter" });
      expect(gamepad.getAttribute("aria-current")).toBe("true");
      expect(screen.queryByText("Shift Required")).toBeNull();
      fireEvent.keyDown(keyboard, { key: " " });
      expect(keyboard.getAttribute("aria-current")).toBe("true");

      const listen = screen.getByRole("button", { name: "Listen" });
      fireEvent.keyDown(gamepad, { key: "Enter" });
      fireEvent.keyDown(listen, { key: " " });
      expect(gamepad.getAttribute("aria-current")).toBe("true");
      fireEvent.click(listen);
      expect(
        screen.getByRole("button", { name: "Press a Key (Esc Cancels)" }),
      ).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Inspector" })).toBeNull();
    },
  );

  it.each([
    ["1d", ["ad", "arrows", "left-x"], ["wasd", "left", "right"], "ad", [
      { device: "key", code: "KeyA", digitalValue: -1 },
      { device: "key", code: "KeyD", digitalValue: 1 },
    ]],
    ["1d", ["ad", "arrows", "left-x"], ["wasd", "left", "right"], "left-x", [
      { device: "gamepadAxis", code: "0:0", deadZone: 0.15 },
    ]],
    ["2d", ["wasd", "arrows", "left", "right"], ["ad", "left-x"], "wasd", [
      { device: "key", code: "KeyA", component: "x", digitalValue: -1 },
      { device: "key", code: "KeyD", component: "x", digitalValue: 1 },
      { device: "key", code: "KeyS", component: "y", digitalValue: -1 },
      { device: "key", code: "KeyW", component: "y", digitalValue: 1 },
    ]],
    ["2d", ["wasd", "arrows", "left", "right"], ["ad", "left-x"], "right", [
      { device: "gamepadAxis", code: "0:2", component: "x", deadZone: 0.15, invert: false },
      { device: "gamepadAxis", code: "0:3", component: "y", deadZone: 0.15, invert: true },
    ]],
    ["1d", ["ad", "arrows", "left-x", "mouse-x"], ["mouse"], "mouse-x", [
      { device: "mouseAxis", code: "x", scale: 0.2 },
    ]],
    ["2d", ["wasd", "arrows", "left", "right", "mouse"], ["mouse-x"], "mouse", [
      { device: "mouseAxis", code: "x", component: "x", scale: 0.2 },
      { device: "mouseAxis", code: "y", component: "y", scale: 0.2 },
    ]],
  ])("offers a %s axis only its own presets and keeps its Value when one is added", (valueType, offered, absent, pick, added) => {
    documentKind.value = "input-axis";
    documentExtra.valueType = valueType;
    render(<Editor />);
    fireEvent.click(screen.getByRole("button", { name: "Add Preset" }));
    for (const id of offered) expect(screen.getByTestId(`search-item-${id}`)).toBeTruthy();
    for (const id of absent) expect(screen.queryByTestId(`search-item-${id}`)).toBeNull();
    fireEvent.click(screen.getByTestId(`search-item-${pick}`));
    const written = (apply.mock.lastCall as unknown as [string, { valueType: string; bindings: Array<Record<string, unknown>> }])[1];
    expect(written.valueType).toBe(valueType);
    const fresh = written.bindings.slice(2);
    expect(fresh.every((binding) => typeof binding.id === "string")).toBe(true);
    expect(fresh.map((binding) => Object.fromEntries(Object.entries(binding).filter(([key]) => key !== "id")))).toEqual(added);
  });

  it("explains Dead Zone only on a control that has the Dead Zone row", () => {
    documentKind.value = "input-axis";
    documentExtra.valueType = "2d";
    documentExtra.bindings = [{ id: "stick", device: "gamepadAxis", code: "0:0", component: "x" }];
    render(<Editor />);
    fireEvent.click(screen.getByRole("group", { name: "Control 1" }));
    expect(screen.queryByText("Dead Zone")).toBeNull();
    expect(screen.queryByText(/small stick movements/i)).toBeNull();
    fireEvent.click(screen.getByRole("group", { name: "Control 3" }));
    expect(screen.getByText("Dead Zone")).toBeTruthy();
    expect(screen.getByText("Ignores small stick movements.")).toBeTruthy();
  });

  it("duplicates a control right after it with a new id and its own copy of every setting", () => {
    documentExtra.bindings = [{ id: "chord", device: "key", code: "KeyS", modifiers: { ctrl: true } }];
    render(<Editor />);
    fireEvent.click(screen.getByRole("button", { name: "Duplicate Control 3" }));
    const bindings = (apply.mock.lastCall as unknown as [string, { bindings: Array<Record<string, unknown>> }])[1].bindings;
    expect(bindings.map((binding) => binding.id).slice(0, 3)).toEqual(["keyboard", "pad", "chord"]);
    expect(bindings).toHaveLength(4);
    expect(bindings[3]).toEqual({ ...bindings[2], id: bindings[3]!.id });
    expect(bindings[3]).toMatchObject({ device: "key", code: "KeyS", modifiers: { ctrl: true } });
    expect(bindings[3]!.id).not.toBe("chord");
    expect(bindings[3]!.modifiers).not.toBe(bindings[2]!.modifiers);

    fireEvent.click(screen.getByRole("button", { name: "Duplicate Control 1" }));
    const first = (apply.mock.lastCall as unknown as [string, { bindings: Array<Record<string, unknown>> }])[1].bindings;
    expect(first.map((binding) => binding.code)).toEqual(["Space", "Space", "0:0", "KeyS"]);
  });

  it("removes a different control without selecting it and clears a removed selection", () => {
    render(<Editor />);
    const keyboard = screen.getByRole("group", { name: "Control 1" });
    fireEvent.click(keyboard);
    fireEvent.click(screen.getByRole("button", { name: "Remove Control 2" }));
    expect(keyboard.getAttribute("aria-current")).toBe("true");
    expect(screen.getByText("Shift Required")).toBeTruthy();
    expect(apply).toHaveBeenLastCalledWith(
      "jump",
      expect.objectContaining({
        bindings: [expect.objectContaining({ id: "keyboard" })],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Remove Control 1" }));
    expect(
      screen.getByText("Select a control in Bindings to edit its details."),
    ).toBeTruthy();
  });

  it("captures chords into the selected stable binding and leaves other controls unchanged", () => {
    render(<Editor />);
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    fireEvent.keyDown(window, { code: "KeyJ", key: "j", ctrlKey: true });
    expect(apply).toHaveBeenCalledWith(
      "jump",
      expect.objectContaining({
        bindings: [
          expect.objectContaining({
            id: "keyboard",
            code: "KeyJ",
            modifiers: expect.objectContaining({ ctrl: true }),
          }),
          expect.objectContaining({ id: "pad", code: "0:0" }),
        ],
      }),
    );
    expect(screen.getByRole("button", { name: "Listen" })).toBeTruthy();
  });
  it("cancels capture on escape or focus loss without writing and removes only the chosen control", () => {
    render(<Editor />);
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    fireEvent.keyDown(window, { code: "Escape" });
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Listen" }));
    fireEvent.blur(window);
    expect(apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove Control 1" }));
    expect(apply).toHaveBeenCalledWith(
      "jump",
      expect.objectContaining({
        bindings: [expect.objectContaining({ id: "pad" })],
      }),
    );
  });
});

it.each(["input-action", "input-axis"])("takes no edit of a read-only %s", async (kind) => {
  documentKind.value = kind;
  render(<ReadOnlyEditor><Editor /></ReadOnlyEditor>);
  await tryEveryCommand();
  expect(apply).not.toHaveBeenCalled();
  // Nor does it wait for a key to bind.
  expect(screen.queryByText(/Press a key/)).toBeNull();
}, 15_000);
