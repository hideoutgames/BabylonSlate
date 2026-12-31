import type { ReactNode } from "react";
import { act, fireEvent } from "@testing-library/react";
import { EditorReadOnlyContext } from "@haptic/editor-kit";
import { KeybindProvider } from "../context/keybind-context";

/** A window as a read-only document's tab shows it (`DocumentShell`), with the editor's shortcuts. */
export function ReadOnlyEditor({ children }: { children: ReactNode }) {
  return (
    <KeybindProvider>
      <EditorReadOnlyContext.Provider value>{children}</EditorReadOnlyContext.Provider>
    </KeybindProvider>
  );
}

const MENU = "[role=menu], [role=listbox]:not([data-window])";
const COMMANDS = "button, [role=button], [role=switch], [role=checkbox], [role=combobox]";
const ITEMS = "[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=menu] [role=option]";
const ROWS = "[role=treeitem], [role=option], [role=row], [data-testid*='-row-']";
const KEYS: Array<{ key: string; code?: string; ctrlKey?: boolean }> = [
  { key: "F2" }, { key: "Delete" }, { key: "Backspace" },
  { key: "d", code: "KeyD", ctrlKey: true }, { key: "c", code: "KeyC", ctrlKey: true }, { key: "v", code: "KeyV", ctrlKey: true }, { key: "x", code: "KeyX", ctrlKey: true },
];

/** On, and not what folds away the rows this still has to try. */
const usable = (element: Element) =>
  !element.matches(":disabled, [aria-disabled=true], [data-disabled], [aria-expanded=true]:not([aria-haspopup]), [aria-label^='Collapse ']") && !element.closest("[inert]");

function pointer(target: Element, type: string, init: MouseEventInit = {}): void {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10, ...init });
  Object.defineProperty(event, "pointerId", { value: 1 });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  fireEvent(target, event);
}

const press = async (target: Element) => {
  await act(async () => {
    pointer(target, "pointerdown");
    fireEvent.mouseDown(target);
    pointer(target, "pointerup");
    fireEvent.mouseUp(target);
    fireEvent.click(target);
  });
};

const keyDown = (target: Element, init: KeyboardEventInit) =>
  act(async () => { fireEvent.keyDown(target, init); });

/** Presses each enabled item of the menu `open` opens. */
async function pressItems(open: () => Promise<void>, pressed: string[]): Promise<void> {
  const items = () => [...document.querySelectorAll(ITEMS)].filter(usable);
  const count = items().length;
  for (let index = 0; index < count; index += 1) {
    if (index > 0) await open();
    const item = items()[index];
    if (!item) break;
    pressed.push(`menu: ${item.textContent}`);
    await press(item);
  }
  if (document.querySelector(MENU)) await keyDown(document.activeElement ?? document.body, { key: "Escape" });
}

/**
 * Does what an author could do in the window under `root`: selects each row and gives it the editing keys and its
 * context menu, then presses every enabled command, and every item of a menu one opens. For a window whose document is
 * read-only, whose host then checks that no edit was attempted. Returns the names of what it pressed.
 */
export async function tryEveryCommand(root: Element = document.body): Promise<string[]> {
  const pressed: string[] = [];
  const pressAll = async () => {
    const seen = new Set<Element>();
    for (;;) {
      const next = [...root.querySelectorAll(COMMANDS)].find((element) => !seen.has(element) && usable(element));
      if (!next) return;
      seen.add(next);
      pressed.push(next.getAttribute("aria-label") ?? next.textContent ?? "");
      await press(next);
      if (document.querySelector(MENU)) await pressItems(() => press(next), pressed);
    }
  };
  await pressAll();
  const rows = root.querySelectorAll(ROWS).length;
  for (let index = 0; index < rows; index += 1) {
    const row = () => root.querySelectorAll(ROWS)[index];
    if (!row()) break;
    await press(row()!);
    for (const key of KEYS) {
      const target = row()?.closest("[role=tree], [role=listbox], [role=grid]") ?? row();
      if (target) await keyDown(target, key);
    }
    const target = row();
    if (!target) break;
    const menu = () => act(async () => { fireEvent.contextMenu(target, { clientX: 10, clientY: 10 }); });
    await menu();
    if (document.querySelector(MENU)) await pressItems(menu, pressed);
  }
  // Again with a row selected, which turns more commands on.
  await pressAll();
  return pressed;
}
