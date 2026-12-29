import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useContext, useRef, useState, type ReactNode } from "react";
import { InlineRenameInput, SearchDropdown } from "@haptic/editor-kit";
import { GraphEditor, GraphKeybindsContext } from "@haptic/graph-ui";
import { Button } from "@haptic/ui/components/button";
import { AlertDialog, AlertDialogContent, AlertDialogTitle } from "@haptic/ui/components/alert-dialog";
import { Dialog, DialogContent, DialogTitle } from "@haptic/ui/components/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@haptic/ui/components/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@haptic/ui/components/select";
import { Sheet, SheetContent, SheetTitle } from "@haptic/ui/components/sheet";
import { defaultEngineSettings } from "@haptic/vfs";
import { MemoryAppSettingsStore } from "@haptic/vfs/test-support/memory-app-settings";
import { AppSettingsProvider } from "./app-settings-context";
import { KeybindProvider, useKeybindChord, useKeybindCommand } from "./keybind-context";
import type { EditorCommandId } from "../lib/editor-keybinds";

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

function Command({
  id,
  run,
  enabled,
  allowInModal,
}: {
  id: EditorCommandId;
  run: () => void;
  enabled?: boolean;
  allowInModal?: boolean;
}) {
  useKeybindCommand(id, run, { enabled, allowInModal });
  return null;
}

function ModalDialog({ open = true, modal }: { open?: boolean; modal?: boolean }) {
  return (
    <Dialog open={open} modal={modal}>
      <DialogContent>
        <DialogTitle>Settings</DialogTitle>
      </DialogContent>
    </Dialog>
  );
}

function FocusScoped({ id = "edit.delete", run }: { id?: EditorCommandId; run: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useKeybindCommand(id, run, { focusWithinRef: ref });
  return (
    <div ref={ref}>
      <button type="button">Row</button>
      <input aria-label="Name" />
    </div>
  );
}

const ctrl = (key: string) => ({ key: key.toLowerCase(), code: `Key${key}`, ctrlKey: true });

describe("KeybindProvider", () => {
  it("runs undo on Mod+Z and redo on either redo chord", () => {
    const undo = vi.fn();
    const redo = vi.fn();
    render(
      <KeybindProvider>
        <Command id="editor.undo" run={undo} />
        <Command id="editor.redo" run={redo} />
      </KeybindProvider>,
    );
    fireEvent.keyDown(document.body, ctrl("Z"));
    fireEvent.keyDown(document.body, { ...ctrl("Z"), shiftKey: true });
    fireEvent.keyDown(document.body, ctrl("Y"));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(redo).toHaveBeenCalledTimes(2);
  });

  it("waits out a three-finger pan, but not fingers whose release the page never heard", () => {
    const undo = vi.fn();
    render(<KeybindProvider><Command id="editor.undo" run={undo} /></KeybindProvider>);
    const touch = (type: string, pointerId: number, isPrimary: boolean) =>
      document.body.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, isPrimary, pointerType: "touch", buttons: type === "pointerup" ? 0 : 1 }));
    for (const finger of [1, 2, 3]) touch("pointerdown", finger, finger === 1);
    fireEvent.keyDown(document.body, ctrl("Z"));
    expect(undo).not.toHaveBeenCalled();
    // Their releases are lost; the next touch is the only one on the page.
    touch("pointerdown", 4, true);
    touch("pointerup", 4, true);
    fireEvent.keyDown(document.body, ctrl("Z"));
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("leaves text-field undo native but still saves from a field", () => {
    const undo = vi.fn();
    const save = vi.fn();
    const { getByRole } = render(
      <KeybindProvider>
        <Command id="editor.undo" run={undo} />
        <Command id="editor.saveAll" run={save} />
        <input aria-label="Name" />
      </KeybindProvider>,
    );
    const field = getByRole("textbox");
    const undoEvent = fireEvent.keyDown(field, ctrl("Z"));
    fireEvent.keyDown(field, ctrl("S"));
    expect(undoEvent).toBe(true);
    expect(undo).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("ignores commands while play is running", () => {
    const save = vi.fn();
    render(
      <KeybindProvider suspended>
        <Command id="editor.saveAll" run={save} />
      </KeybindProvider>,
    );
    fireEvent.keyDown(document.body, ctrl("S"));
    expect(save).not.toHaveBeenCalled();
  });

  it("leaves no graph with the last-used graph's keys once Play covers it", () => {
    const onChange = vi.fn();
    const node = (id: string, x: number) => ({ id, type: "debug.log", position: { x, y: 0 }, data: {} });
    const graph = (playing: boolean) => (
      <KeybindProvider suspended={playing}>
        <GraphEditor initialGraph={{ nodes: [node("a", 0), node("b", 13)], edges: [] }} onChange={onChange} />
        <button type="button">Play</button>
      </KeybindProvider>
    );
    const { getByTestId, getByRole, rerender } = render(graph(false));
    const format = { key: "F", code: "KeyF", altKey: true, shiftKey: true };
    fireEvent.pointerDown(getByTestId("graph-editor"));
    fireEvent.pointerDown(getByRole("button", { name: "Play" }));
    rerender(graph(true));
    fireEvent.keyDown(document.body, format);
    expect(onChange).not.toHaveBeenCalled();
    // The same key formats it once the graph is used again.
    rerender(graph(false));
    fireEvent.pointerDown(getByTestId("graph-editor"));
    fireEvent.pointerDown(getByRole("button", { name: "Play" }));
    fireEvent.keyDown(document.body, format);
    expect(onChange).toHaveBeenCalled();
  });

  it.each([
    ["Dialog", <ModalDialog key="dialog" />],
    [
      "AlertDialog",
      <AlertDialog key="alert" open>
        <AlertDialogContent>
          <AlertDialogTitle>Delete Actors?</AlertDialogTitle>
        </AlertDialogContent>
      </AlertDialog>,
    ],
    [
      "modal Sheet",
      <Sheet key="sheet" open>
        <SheetContent>
          <SheetTitle>Folders</SheetTitle>
        </SheetContent>
      </Sheet>,
    ],
  ])("suspends every command behind an open %s", async (_name, modal) => {
    const undo = vi.fn();
    const focus = vi.fn();
    const search = vi.fn();
    render(
      <KeybindProvider>
        <Command id="editor.undo" run={undo} />
        <Command id="editor.focusLayout" run={focus} />
        <Command id="editor.search" run={search} />
        {modal}
      </KeybindProvider>,
    );
    await screen.findByText(/Settings|Delete Actors\?|Folders/);
    fireEvent.keyDown(document.body, ctrl("Z"));
    fireEvent.keyDown(document.body, { ...ctrl("F"), shiftKey: true });
    fireEvent.keyDown(document.body, ctrl("K"));
    expect(undo).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it("resumes commands once the dialog has closed", async () => {
    const undo = vi.fn();
    const tree = (open: boolean) => (
      <KeybindProvider>
        <Command id="editor.undo" run={undo} />
        <ModalDialog open={open} />
      </KeybindProvider>
    );
    const { rerender } = render(tree(true));
    await screen.findByRole("dialog");
    fireEvent.keyDown(document.body, ctrl("Z"));
    expect(undo).not.toHaveBeenCalled();
    rerender(tree(false));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.keyDown(document.body, ctrl("Z"));
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("does not hold commands back for a dialog that is still animating closed", async () => {
    const undo = vi.fn();
    // A pending animation keeps the closing popup mounted, as the real exit does.
    const getAnimations = vi.fn(() => [{ finished: new Promise(() => undefined) }]);
    Object.defineProperty(Element.prototype, "getAnimations", { configurable: true, value: getAnimations });
    try {
      const tree = (open: boolean) => (
        <KeybindProvider>
          <Command id="editor.undo" run={undo} />
          <ModalDialog open={open} />
        </KeybindProvider>
      );
      const { rerender } = render(tree(true));
      await screen.findByRole("dialog");
      rerender(tree(false));
      await waitFor(() => expect(document.querySelector('[role="dialog"][data-closed]')).not.toBeNull());
      fireEvent.keyDown(document.body, ctrl("Z"));
      expect(undo).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(Element.prototype, "getAnimations");
    }
  });

  it("leaves commands alone behind nonmodal popups", async () => {
    const undo = vi.fn();
    render(
      <KeybindProvider>
        <Command id="editor.undo" run={undo} />
        <ModalDialog modal={false} />
        <Sheet open modal={false}>
          <SheetContent showOverlay={false}>
            <SheetTitle>Console</SheetTitle>
          </SheetContent>
        </Sheet>
      </KeybindProvider>,
    );
    await screen.findByText("Console");
    fireEvent.keyDown(document.body, ctrl("Z"));
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("lets a command that closes its own modal run while that modal is open", async () => {
    const search = vi.fn();
    const undo = vi.fn();
    render(
      <KeybindProvider>
        <Command id="editor.search" run={search} allowInModal />
        <Command id="editor.undo" run={undo} />
        <ModalDialog />
      </KeybindProvider>,
    );
    await screen.findByRole("dialog");
    fireEvent.keyDown(document.body, ctrl("K"));
    fireEvent.keyDown(document.body, ctrl("Z"));
    expect(search).toHaveBeenCalledTimes(1);
    expect(undo).not.toHaveBeenCalled();
  });

  it("keeps the browser's own Undo, Redo and Select All off their chords outside a text field, also when nothing can be undone or selected", async () => {
    const undo = vi.fn();
    const redo = vi.fn();
    const { rerender } = render(
      <KeybindProvider>
        <Command id="editor.undo" run={undo} enabled={false} />
        <Command id="editor.redo" run={redo} enabled={false} />
        <input aria-label="Name" />
      </KeybindProvider>,
    );
    expect(fireEvent.keyDown(document.body, ctrl("Z"))).toBe(false);
    expect(fireEvent.keyDown(document.body, { ...ctrl("Z"), shiftKey: true })).toBe(false);
    expect(fireEvent.keyDown(document.body, ctrl("Y"))).toBe(false);
    expect(fireEvent.keyDown(document.body, ctrl("A"))).toBe(false);
    // The field being typed in keeps the browser's own for its text.
    const field = screen.getByRole("textbox", { name: "Name" });
    expect(fireEvent.keyDown(field, ctrl("Z"))).toBe(true);
    expect(fireEvent.keyDown(field, ctrl("Y"))).toBe(true);
    expect(fireEvent.keyDown(field, ctrl("A"))).toBe(true);
    rerender(
      <KeybindProvider>
        <Command id="editor.undo" run={undo} />
        <ModalDialog />
      </KeybindProvider>,
    );
    await screen.findByRole("dialog");
    expect(fireEvent.keyDown(document.body, ctrl("Z"))).toBe(false);
    rerender(
      <KeybindProvider suspended>
        <Command id="editor.undo" run={undo} />
      </KeybindProvider>,
    );
    expect(fireEvent.keyDown(document.body, ctrl("Z"))).toBe(false);
    expect(undo).not.toHaveBeenCalled();
    expect(redo).not.toHaveBeenCalled();
  });

  it("keeps the browser's Save Page action off Save All's chord when nothing saves", async () => {
    const save = vi.fn();
    const { rerender } = render(
      <KeybindProvider>
        <Command id="editor.saveAll" run={save} enabled={false} />
      </KeybindProvider>,
    );
    expect(fireEvent.keyDown(document.body, ctrl("S"))).toBe(false);
    rerender(
      <KeybindProvider>
        <Command id="editor.saveAll" run={save} />
        <ModalDialog />
      </KeybindProvider>,
    );
    await screen.findByRole("dialog");
    expect(fireEvent.keyDown(document.body, ctrl("S"))).toBe(false);
    rerender(
      <KeybindProvider suspended>
        <Command id="editor.saveAll" run={save} />
      </KeybindProvider>,
    );
    expect(fireEvent.keyDown(document.body, ctrl("S"))).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  describe("multi-step shortcuts", () => {
    const altShift = (key: string) => ({ key, code: `Key${key}`, altKey: true, shiftKey: true });
    afterEach(() => vi.useRealTimers());

    function Bound() {
      return <span data-testid="bound">{useKeybindChord("editor.projectBrowser")}</span>;
    }

    /** Project Browser recorded as a two-step shortcut in Engine Settings. */
    async function renderWithSequence(children: ReactNode) {
      const store = new MemoryAppSettingsStore();
      await store.save({ ...defaultEngineSettings(), keybinds: { "editor.projectBrowser": ["Alt+Shift+P Alt+Shift+B"] } });
      render(
        <AppSettingsProvider store={store}>
          <KeybindProvider>
            <Bound />
            {children}
          </KeybindProvider>
        </AppSettingsProvider>,
      );
      await waitFor(() => expect(screen.getByTestId("bound").textContent).toBe("Alt+Shift+P Alt+Shift+B"));
    }

    it("runs the command only once both steps are pressed in time", async () => {
      const browse = vi.fn();
      await renderWithSequence(<Command id="editor.projectBrowser" run={browse} />);
      vi.useFakeTimers();
      expect(fireEvent.keyDown(document.body, altShift("P"))).toBe(false);
      // Holding the first step and releasing modifiers keep it waiting.
      fireEvent.keyDown(document.body, { ...altShift("P"), repeat: true });
      fireEvent.keyDown(document.body, { key: "Shift", code: "ShiftLeft", altKey: true, shiftKey: true });
      expect(browse).not.toHaveBeenCalled();
      fireEvent.keyDown(document.body, altShift("B"));
      expect(browse).toHaveBeenCalledTimes(1);

      fireEvent.keyDown(document.body, altShift("B"));
      fireEvent.keyDown(document.body, altShift("P"));
      vi.advanceTimersByTime(1500);
      fireEvent.keyDown(document.body, altShift("B"));
      expect(browse).toHaveBeenCalledTimes(1);
    });

    it("handles a step that continues no shortcut as a fresh press", async () => {
      const browse = vi.fn();
      const undo = vi.fn();
      await renderWithSequence(
        <>
          <Command id="editor.projectBrowser" run={browse} />
          <Command id="editor.undo" run={undo} />
        </>,
      );
      fireEvent.keyDown(document.body, altShift("P"));
      fireEvent.keyDown(document.body, ctrl("Z"));
      fireEvent.keyDown(document.body, altShift("B"));
      expect(undo).toHaveBeenCalledTimes(1);
      expect(browse).not.toHaveBeenCalled();
    });

    it("lets the first step through when the command cannot run", async () => {
      const browse = vi.fn();
      await renderWithSequence(<Command id="editor.projectBrowser" run={browse} enabled={false} />);
      expect(fireEvent.keyDown(document.body, altShift("P"))).toBe(true);
    });
  });

  it("falls back to an older registration when the newest is disabled", () => {
    const older = vi.fn();
    const newer = vi.fn();
    render(
      <KeybindProvider>
        <Command id="edit.rename" run={older} />
        <Command id="edit.rename" run={newer} enabled={false} />
      </KeybindProvider>,
    );
    fireEvent.keyDown(document.body, { key: "F2", code: "F2" });
    expect(newer).not.toHaveBeenCalled();
    expect(older).toHaveBeenCalledTimes(1);
  });

  it("fires focus-scoped deletes only while focus is inside that surface", () => {
    const remove = vi.fn();
    const { getByRole } = render(
      <KeybindProvider>
        <FocusScoped run={remove} />
      </KeybindProvider>,
    );
    fireEvent.keyDown(document.body, { key: "Delete", code: "Delete" });
    expect(remove).not.toHaveBeenCalled();
    const row = getByRole("button", { name: "Row" });
    row.focus();
    fireEvent.keyDown(row, { key: "Delete", code: "Delete" });
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("leaves Space and Enter to a focused button or checkbox, and runs the Space shortcut elsewhere", () => {
    const cycle = vi.fn();
    const { getByRole } = render(
      <KeybindProvider>
        <Command id="viewport.cycleTool" run={cycle} />
        <button type="button">Plain</button>
        <input type="checkbox" aria-label="Check" />
        <div tabIndex={0} data-testid="surface" />
      </KeybindProvider>,
    );
    const space = { key: " ", code: "Space" };
    const plain = getByRole("button", { name: "Plain" });
    plain.focus();
    // Not prevented, so the browser presses the button on key up.
    expect(fireEvent.keyDown(plain, space)).toBe(true);
    const check = getByRole("checkbox", { name: "Check" });
    check.focus();
    expect(fireEvent.keyDown(check, space)).toBe(true);
    expect(cycle).not.toHaveBeenCalled();
    const surface = screen.getByTestId("surface");
    surface.focus();
    expect(fireEvent.keyDown(surface, space)).toBe(false);
    expect(cycle).toHaveBeenCalledTimes(1);
  });

  it("leaves a single-key shortcut to the text field it is typed in, inside its focused surface too", () => {
    const brush = vi.fn();
    const { getByRole } = render(
      <KeybindProvider>
        <FocusScoped id="tilemapPaint.brush" run={brush} />
      </KeybindProvider>,
    );
    const name = getByRole("textbox", { name: "Name" });
    name.focus();
    // Not prevented, so the letter types.
    expect(fireEvent.keyDown(name, { key: "b", code: "KeyB" })).toBe(true);
    expect(brush).not.toHaveBeenCalled();
    const row = getByRole("button", { name: "Row" });
    row.focus();
    fireEvent.keyDown(row, { key: "b", code: "KeyB" });
    expect(brush).toHaveBeenCalledTimes(1);
  });

  it("runs Save All and Engine Settings from an inline rename, which keeps plain keys from the tree around it and Select All native", () => {
    const save = vi.fn();
    const settings = vi.fn();
    const selectAll = vi.fn();
    const tree = vi.fn();
    render(
      <KeybindProvider>
        <Command id="editor.saveAll" run={save} />
        <Command id="editor.engineSettings" run={settings} />
        <Command id="edit.selectAll" run={selectAll} />
        <div onKeyDown={(event) => tree(event.key)}>
          <InlineRenameInput value="Health" onDone={() => undefined} aria-label="Rename" />
        </div>
      </KeybindProvider>,
    );
    const field = screen.getByRole("textbox", { name: "Rename" });
    expect(fireEvent.keyDown(field, { key: "Delete", code: "Delete" })).toBe(true);
    expect(tree).not.toHaveBeenCalled();
    // Save All's chord is claimed, so the browser's Save Page never opens.
    expect(fireEvent.keyDown(field, ctrl("S"))).toBe(false);
    expect(fireEvent.keyDown(field, { key: ",", code: "Comma", ctrlKey: true })).toBe(false);
    // Select All is not handled while typing: the field selects its own text.
    expect(fireEvent.keyDown(field, ctrl("A"))).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(settings).toHaveBeenCalledTimes(1);
    expect(selectAll).not.toHaveBeenCalled();
  });

  it("runs a command-modifier shortcut from a search menu's trigger and from its search field, which keeps typed letters", async () => {
    const settings = vi.fn();
    function Menu() {
      const [open, setOpen] = useState(false);
      return (
        <SearchDropdown
          open={open}
          onOpenChange={setOpen}
          title="New Asset"
          placeholder="Search Asset Types"
          items={[{ id: "Folder", label: "Folder" }, { id: "Material", label: "Material" }]}
          onSelect={() => undefined}
          data-testid="type-menu"
        >
          <Button type="button">New Asset</Button>
        </SearchDropdown>
      );
    }
    render(
      <KeybindProvider>
        <Command id="editor.engineSettings" run={settings} />
        <Menu />
      </KeybindProvider>,
    );
    const engineSettingsChord = { key: ",", code: "Comma", ctrlKey: true };
    const trigger = screen.getByRole("button", { name: "New Asset" });
    trigger.focus();
    expect(fireEvent.keyDown(trigger, engineSettingsChord)).toBe(false);
    expect(settings).toHaveBeenCalledTimes(1);
    fireEvent.click(trigger);
    const query = await screen.findByTestId("type-menu-query");
    query.focus();
    // A letter stays the field's: not prevented, and the menu does not move focus to a matching row.
    expect(fireEvent.keyDown(query, { key: "m", code: "KeyM" })).toBe(true);
    expect(document.activeElement).toBe(query);
    expect(fireEvent.keyDown(query, engineSettingsChord)).toBe(false);
    expect(settings).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a toolbar Select trigger", "select-trigger"],
    ["an open menu's item", "menu-item"],
    ["a listbox option", "listbox-option"],
    ["a combobox", "combobox"],
    ["a native select", "native-select"],
  ])("runs Save All, Engine Settings and Search Project from %s, and leaves its plain keys to it", async (_name, testId) => {
    const save = vi.fn();
    const settings = vi.fn();
    const search = vi.fn();
    const selectTool = vi.fn();
    render(
      <KeybindProvider>
        <Command id="editor.saveAll" run={save} />
        <Command id="editor.engineSettings" run={settings} />
        <Command id="editor.search" run={search} />
        <Command id="viewport.select" run={selectTool} />
        <Select defaultValue="perspective">
          <SelectTrigger data-testid="select-trigger">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="perspective">Perspective</SelectItem>
          </SelectContent>
        </Select>
        <DropdownMenu open>
          <DropdownMenuTrigger render={<Button type="button">Window</Button>} />
          <DropdownMenuContent>
            <DropdownMenuItem data-testid="menu-item">Outliner</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div role="listbox" aria-label="Kinds">
          <div role="option" aria-selected="false" tabIndex={-1} data-testid="listbox-option">Quad</div>
        </div>
        <div role="combobox" aria-expanded="false" aria-controls="none" tabIndex={0} data-testid="combobox" />
        <select aria-label="Mode" data-testid="native-select"><option>Lit</option></select>
      </KeybindProvider>,
    );
    const target = await screen.findByTestId(testId);
    target.focus();
    expect(fireEvent.keyDown(target, ctrl("S"))).toBe(false);
    expect(fireEvent.keyDown(target, { key: ",", code: "Comma", ctrlKey: true })).toBe(false);
    expect(fireEvent.keyDown(target, ctrl("K"))).toBe(false);
    // A plain letter stays the control's typeahead (a menu may claim it itself).
    fireEvent.keyDown(target, { key: "q", code: "KeyQ" });
    expect(save).toHaveBeenCalledTimes(1);
    expect(settings).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(selectTool).not.toHaveBeenCalled();
  });

  it("hands graph canvases every node-menu chord, customized or not", async () => {
    function Chords() {
      return <span data-testid="chords">{JSON.stringify(useContext(GraphKeybindsContext))}</span>;
    }
    const defaults = render(<KeybindProvider><Chords /></KeybindProvider>);
    expect(JSON.parse(defaults.getByTestId("chords").textContent!)).toEqual({
      copy: ["Mod+C"],
      paste: ["Mod+V"],
      duplicate: ["Mod+D"],
      delete: ["Delete", "Backspace"],
      selectAll: ["Mod+A"],
      breakLinks: ["Alt+L"],
      connectTo: ["Alt+K"],
      refreshNodes: ["Alt+Shift+R"],
      toggleCutLinks: ["Alt+X"],
      toggleBreakpoint: ["F9"],
      toggleBreakpointEnabled: ["Mod+F9"],
      editBreakpoint: ["Shift+F9"],
      format: ["Alt+Shift+F"],
      resetZoom: ["Shift+0"],
    });
    defaults.unmount();

    const store = new MemoryAppSettingsStore();
    await store.save({
      ...defaultEngineSettings(),
      keybinds: { "edit.duplicate": ["Alt+Shift+D"], "edit.copy": [], "graph.editBreakpoint": ["Alt+E"], "graph.refreshNode": ["Alt+Shift+G"], "graph.format": ["Mod+Alt+F"], "graph.resetZoom": ["Alt+0"] },
    });
    render(<AppSettingsProvider store={store}><KeybindProvider><Chords /></KeybindProvider></AppSettingsProvider>);
    expect(JSON.parse((await screen.findByText(/Alt\+Shift\+D/)).textContent!)).toEqual({
      copy: [],
      paste: ["Mod+V"],
      duplicate: ["Alt+Shift+D"],
      delete: ["Delete", "Backspace"],
      selectAll: ["Mod+A"],
      breakLinks: ["Alt+L"],
      connectTo: ["Alt+K"],
      refreshNodes: ["Alt+Shift+G"],
      toggleCutLinks: ["Alt+X"],
      toggleBreakpoint: ["F9"],
      toggleBreakpointEnabled: ["Mod+F9"],
      editBreakpoint: ["Alt+E"],
      format: ["Mod+Alt+F"],
      resetZoom: ["Alt+0"],
    });
  });
});
