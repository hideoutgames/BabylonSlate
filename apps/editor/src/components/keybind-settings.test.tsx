import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useState } from "react";
import { defaultEngineSettings, engineSettingsSchema, type EngineSettings } from "@haptic/vfs";
import { KeybindSettings } from "./keybind-settings";

afterEach(cleanup);

function Harness({
  initial = {},
  onKeybinds = () => {},
}: {
  initial?: EngineSettings["keybinds"];
  onKeybinds?: (keybinds: EngineSettings["keybinds"] | undefined) => void;
}) {
  const [settings, setSettings] = useState<EngineSettings>(() => ({
    ...defaultEngineSettings(),
    keybinds: initial,
  }));
  return (
    <KeybindSettings
      settings={settings}
      onChange={(patch) => {
        if ("keybinds" in patch) onKeybinds(patch.keybinds);
        // As the store does: a removed setting comes back as its default.
        setSettings((current) => engineSettingsSchema.parse({ ...current, ...patch }));
      }}
    />
  );
}

describe("KeybindSettings", () => {
  it("records a pressed chord as the command's new shortcut", () => {
    const onKeybinds = vi.fn();
    const view = render(<Harness onKeybinds={onKeybinds} />);
    fireEvent.click(view.getByTestId("keybind-record-edit.rename"));
    expect(view.getByTestId("keybind-record-edit.rename").textContent).toContain("Press Keys");
    fireEvent.keyDown(window, { key: "Shift", code: "ShiftLeft", shiftKey: true });
    fireEvent.keyDown(window, { key: "R", code: "KeyR", shiftKey: true, ctrlKey: true });
    expect(onKeybinds).toHaveBeenLastCalledWith({ "edit.rename": ["Mod+Shift+R"] });
    expect(view.getByTestId("keybind-record-edit.rename").textContent).not.toContain("Press Keys");
    expect(view.getByTestId("keybind-reset-edit.rename")).toHaveProperty("disabled", false);
  });

  it("records the next modified click as a click shortcut and keeps that click from acting", () => {
    const onKeybinds = vi.fn();
    const view = render(<Harness onKeybinds={onKeybinds} />);
    const record = view.getByTestId("keybind-record-help.openDocumentation");
    expect(record.textContent).toContain("Alt");
    expect(record.textContent).toContain("Click");
    fireEvent.click(record);
    expect(record.textContent).toContain("Hold Keys and Click");
    // Keys are not recorded; a plain click is not a shortcut.
    fireEvent.keyDown(window, { key: "R", code: "KeyR", ctrlKey: true });
    fireEvent(document.body, new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    expect(onKeybinds).not.toHaveBeenCalled();
    const clicked = vi.fn();
    document.body.addEventListener("click", clicked);
    fireEvent(document.body, new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, ctrlKey: true, shiftKey: true }));
    fireEvent.click(document.body, { ctrlKey: true, shiftKey: true });
    document.body.removeEventListener("click", clicked);
    expect(onKeybinds).toHaveBeenLastCalledWith({ "help.openDocumentation": ["Mod+Shift+Click"] });
    expect(clicked).not.toHaveBeenCalled();
    expect(record.textContent).not.toContain("Hold Keys");
  });

  it("records a second chord pressed straight after as a two-step shortcut", () => {
    vi.useFakeTimers();
    try {
      const onKeybinds = vi.fn();
      const view = render(<Harness onKeybinds={onKeybinds} />);
      fireEvent.click(view.getByTestId("keybind-record-edit.rename"));
      fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true });
      fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true, repeat: true });
      fireEvent.keyDown(window, { key: "r", code: "KeyR" });
      expect(onKeybinds).toHaveBeenLastCalledWith({ "edit.rename": ["Mod+K R"] });
      expect(view.getByTestId("keybind-record-edit.rename").getAttribute("aria-pressed")).toBe("false");

      fireEvent.click(view.getByTestId("keybind-record-edit.rename"));
      fireEvent.keyDown(window, { key: "F3", code: "F3" });
      act(() => vi.advanceTimersByTime(1500));
      fireEvent.keyDown(window, { key: "r", code: "KeyR" });
      expect(onKeybinds).toHaveBeenLastCalledWith({ "edit.rename": ["F3"] });
    } finally {
      vi.useRealTimers();
    }
  }, 30_000);

  it("cancels recording on Escape without letting the dialog see it", () => {
    const onKeybinds = vi.fn();
    const dialogEscape = vi.fn();
    document.addEventListener("keydown", dialogEscape);
    const view = render(<Harness onKeybinds={onKeybinds} />);
    const record = view.getByTestId("keybind-record-edit.rename");
    fireEvent.click(record);
    // Dispatched inside the document, where a dialog's document listener would see it.
    fireEvent.keyDown(record, { key: "Escape", code: "Escape" });
    document.removeEventListener("keydown", dialogEscape);
    expect(onKeybinds).not.toHaveBeenCalled();
    expect(dialogEscape).not.toHaveBeenCalled();
    expect(view.getByTestId("keybind-record-edit.rename").textContent).not.toContain("Press Keys");
  });

  it("warns when a chord is shared with another command or the fly keys", () => {
    const view = render(
      <Harness initial={{ "edit.rename": ["Mod+Z"], "viewport.translate": ["W"], "scene.modeDesign": ["A"] }} />,
    );
    expect(view.getByTestId("keybind-conflict-edit.rename").textContent).toContain("Undo");
    expect(view.getByTestId("keybind-conflict-editor.undo").textContent).toContain("Rename");
    expect(view.getByTestId("keybind-conflict-viewport.translate").textContent).toContain(
      "Viewport Fly",
    );
    // Scene modes are Viewport commands too.
    expect(view.getByTestId("keybind-conflict-scene.modeDesign").textContent).toContain("Viewport Fly");
  });

  it("lists the Tilemap Paint tools in their own section, rebinds them, and warns only for keys shared where they act", () => {
    const onKeybinds = vi.fn();
    const view = render(<Harness onKeybinds={onKeybinds} />);
    const section = view.getByTestId("settings-section-tilemapPaint");
    expect(section.textContent).toContain("Tilemap Paint");
    const rows = [...section.querySelectorAll('[data-testid^="keybind-row-"]')];
    expect(rows.map((row) => row.querySelector('[data-slot="field-label"]')?.textContent)).toEqual([
      "Move Tool", "Select Tool", "Brush Tool", "Eraser Tool", "Rect Tool", "Bucket Tool", "Stamp Tool", "Picker Tool",
    ]);
    // G is Bucket Tool's and Toggle Snap Grid's, which never act together.
    expect(view.getByTestId("keybind-record-tilemapPaint.bucket").textContent).toContain("G");
    expect(view.queryByTestId("keybind-conflict-tilemapPaint.bucket")).toBeNull();
    expect(view.queryByTestId("keybind-conflict-viewport.toggleSnap")).toBeNull();
    fireEvent.click(view.getByTestId("keybind-record-tilemapPaint.brush"));
    fireEvent.keyDown(window, { key: "e", code: "KeyE" });
    expect(onKeybinds).toHaveBeenLastCalledWith({ "tilemapPaint.brush": ["E"] });
    expect(view.getByTestId("keybind-conflict-tilemapPaint.brush").textContent).toContain("Eraser Tool");
  });

  it("warns when a chord begins another command's two-step shortcut", () => {
    const view = render(
      <Harness
        initial={{ "editor.projectBrowser": ["Alt+Shift+P Alt+Shift+B"], "edit.rename": ["Alt+Shift+P"] }}
      />,
    );
    expect(view.getByTestId("keybind-conflict-edit.rename").textContent).toContain("Project Browser");
    expect(view.getByTestId("keybind-conflict-editor.projectBrowser").textContent).toContain("Rename");
  });

  it("unassigns, resets one command, and resets everything", () => {
    const onKeybinds = vi.fn();
    const view = render(
      <Harness initial={{ "play.start": ["F5"] }} onKeybinds={onKeybinds} />,
    );
    fireEvent.click(view.getByTestId("keybind-clear-edit.delete"));
    expect(onKeybinds).toHaveBeenLastCalledWith({ "play.start": ["F5"], "edit.delete": [] });
    expect(view.getByTestId("keybind-record-edit.delete").textContent).toContain("Unassigned");

    fireEvent.click(view.getByTestId("keybind-reset-play.start"));
    expect(onKeybinds).toHaveBeenLastCalledWith({ "edit.delete": [] });

    fireEvent.click(view.getByTestId("keybinds-reset-all"));
    expect(onKeybinds).toHaveBeenLastCalledWith(undefined);
    expect(view.getByTestId("keybinds-reset-all")).toHaveProperty("disabled", true);
  });
});
