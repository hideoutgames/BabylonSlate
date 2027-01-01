import type { ReactElement, ReactNode } from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { EditorReadOnlyContext } from "@haptic/editor-kit";
import { KeybindProvider } from "../context/keybind-context";

/** A window as a read-only document's tab shows it (`DocumentShell`), with the editor's shortcuts. */
export function ReadOnlyEditor({ children, readOnly = true }: { children: ReactNode; readOnly?: boolean }) {
  return (
    <KeybindProvider>
      <EditorReadOnlyContext.Provider value={readOnly}>{children}</EditorReadOnlyContext.Provider>
    </KeybindProvider>
  );
}

const MENU = "[role=menu], [role=listbox]:not([data-window])";
const COMMANDS = "button, [role=button], [role=switch], [role=checkbox], [role=combobox]";
const ITEMS = "[role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=menu] [role=option]";
/** What a picker's dialog or a select's list offers: choosing one of them stands for all. */
const CHOICES = "[role=dialog] [role=option], [data-slot=select-content] [role=option]";
const ROWS = "[role=treeitem], [role=option], [role=row], [data-testid*='-row-']";
const PROPERTY_ROW = "[data-property-row-id]";
/** What an author types a value in, not what searches or filters the window. */
const FIELDS = "input:not([type=checkbox]):not([type=radio]):not([type=range]):not([aria-hidden=true]):not([aria-label^='Search']):not([aria-label^='Filter']), textarea";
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

/** Does `action`, which is called `name`. */
type Attempt = (name: string, action: () => Promise<void>) => Promise<void>;
const nameOf = (element: Element): string => {
  const labels = (element.getAttribute("aria-labelledby")?.split(" ") ?? []).map((id) => document.getElementById(id)?.textContent);
  const label = (element as HTMLInputElement).labels?.[0]?.textContent;
  return element.getAttribute("aria-label") || labels.join(" ") || label || element.textContent || (element.getAttribute("data-testid") ?? "");
};

const choices = () => [...document.querySelectorAll(CHOICES)];
/** A menu stays in the page for a frame or more after it closed. */
const closing = (element: Element) => element.closest("[data-closed]") !== null;
const openMenus = () => [...document.querySelectorAll(MENU)].filter((menu) => !closing(menu));
/** A button that opens a menu or a select's list, which it does in a frame or a task of its own after the press. */
const MENU_TRIGGER = "[aria-haspopup=menu][aria-expanded], [data-slot=select-trigger]";

/** Waits for `met`, which `what` describes; below the time limit of a test, so that the failure says what was missing. */
const until = (what: string, met: () => boolean) =>
  waitFor(() => {
    if (!met()) throw new Error(`The sweep waited for ${what}. Open menus: ${openMenus().map((menu) => `"${menu.textContent}"`).join(", ") || "none"}.`);
  }, { timeout: 3_000 });

/** What was in the page before a press, to tell what the press opened from it: a window can hold a list of its own. */
interface Standing { menus: readonly Element[]; choices: readonly Element[] }
const standing = (): Standing => ({ menus: openMenus(), choices: choices() });
const opened = (before: Standing) => openMenus().filter((menu) => !before.menus.includes(menu));

/** Presses `target`, and waits for the menu of one that opens a menu. Without effect where that menu is open already. */
async function pressAndOpen(target: Element, before: Standing): Promise<void> {
  const opens = target.matches(MENU_TRIGGER);
  const expanded = () => target.getAttribute("aria-expanded") === "true";
  if (opens && expanded()) return;
  await press(target);
  if (opens) await until(`the menu of "${nameOf(target)}" to open after a press`, () => !target.isConnected || (expanded() && opened(before).length > 0));
}

/** Closes what is open of the menus that were not there `before`, the innermost first. */
async function closeMenus(before: Standing): Promise<void> {
  for (let menu = opened(before).at(-1); menu; menu = opened(before).at(-1)) {
    const last = menu;
    await keyDown(last.contains(document.activeElement) ? document.activeElement! : last, { key: "Escape" });
    await until(`the menu "${last.textContent}" to close after Escape`, () => !last.isConnected || closing(last));
  }
}

/** Presses each enabled item of the menu `open` opened, or picks one of its choices, which are those not there `before`. */
async function pressItems(open: () => Promise<void>, before: Standing, attempt: Attempt, done: () => boolean): Promise<void> {
  const items = () => [...document.querySelectorAll(ITEMS)].filter((item) => usable(item) && !closing(item));
  const count = items().length;
  for (let index = 0; index < count && !done(); index += 1) {
    if (index > 0) await open();
    // A menu shows all its items as it opens: one that is missing now was turned off or taken out by an item before it.
    const item = items()[index];
    if (!item) break;
    await attempt(`menu: ${item.textContent}`, () => press(item));
  }
  const choice = choices().find((element) => !before.choices.includes(element) && usable(element) && !closing(element) && element.getAttribute("aria-selected") !== "true");
  // Not with a mouse-up, which a select ignores just after it opened.
  if (choice) await attempt(`choice: ${nameOf(choice)}`, () => act(async () => { pointer(choice, "pointerdown"); fireEvent.click(choice); }));
  await closeMenus(before);
}

async function sweep(root: Element, attempt: Attempt, done: () => boolean = () => false): Promise<void> {
  const typeInFields = async () => {
    for (const field of root.querySelectorAll<HTMLInputElement>(FIELDS)) {
      if (done()) return;
      if (!field.isConnected || field.disabled || field.readOnly || field.closest("[inert]")) continue;
      await attempt(`field: ${nameOf(field)}`, async () => {
        await act(async () => { fireEvent.change(field, { target: { value: field.value === "1" ? "2" : "1" } }); });
        await keyDown(field, { key: "Enter" });
        await act(async () => { fireEvent.blur(field); });
      });
    }
  };
  const pressAll = async () => {
    const seen = new Set<Element>();
    while (!done()) {
      const next = [...root.querySelectorAll(COMMANDS)].find((element) => !seen.has(element) && usable(element));
      if (!next) return;
      seen.add(next);
      const before = standing();
      await attempt(nameOf(next), () => pressAndOpen(next, before));
      if (opened(before).length > 0) await pressItems(() => pressAndOpen(next, before), before, attempt, done);
    }
  };
  await typeInFields();
  await pressAll();
  // The property rows of a window share one menu and take no keys: the first stands for all.
  const rowsNow = () => {
    const all = [...root.querySelectorAll(ROWS)];
    const property = all.find((row) => row.matches(PROPERTY_ROW));
    return all.filter((row) => row === property || !row.matches(PROPERTY_ROW));
  };
  const rows = rowsNow().length;
  for (let index = 0; index < rows && !done(); index += 1) {
    const row = () => rowsNow()[index];
    if (!row()) break;
    await attempt("row", () => press(row()!));
    for (const key of KEYS) {
      const target = row()?.closest("[role=tree], [role=listbox], [role=grid]") ?? row();
      if (target) await attempt(`key: ${key.ctrlKey ? "Ctrl+" : ""}${key.key}`, () => keyDown(target, key));
    }
    const target = row();
    if (!target) break;
    const menu = () => act(async () => { fireEvent.contextMenu(target, { clientX: 10, clientY: 10 }); });
    const before = standing();
    await menu();
    if (opened(before).length > 0) await pressItems(menu, before, attempt, done);
  }
  // Again with a row selected, which turns more commands on.
  await typeInFields();
  await pressAll();
}

/**
 * Does what an author could do in the window under `root`: types in each field, selects each row and gives it the
 * editing keys and its context menu, then presses every enabled command, and every item of a menu one opens. For a
 * window whose document is read-only, whose host then checks that no edit was attempted. Returns the names of what it did.
 */
export async function tryEveryCommand(root: Element = document.body): Promise<string[]> {
  const pressed: string[] = [];
  await sweep(root, async (name, action) => {
    pressed.push(name);
    await action();
  });
  return pressed;
}

/**
 * Tries everything in `window` twice: where its document takes no edit, and where it does, until each command in
 * `expected` has edited. `edits` says how many edits its host was asked for so far. Returns the names of what edited in
 * the read-only one, which must be none, and the `expected` ones that did not in the other: also none, or the same
 * attempts would not have reached them in the first. Each of those says whether it was done without an edit or never
 * found, and then what was.
 */
export async function whatEdits(window: () => ReactElement, edits: () => number, expected: readonly string[]): Promise<{ readOnly: string[]; unreached: string[] }> {
  const unreachedIn = (edited: ReadonlySet<string>) => expected.filter((name) => !edited.has(name));
  const tryAll = async (readOnly: boolean) => {
    const edited = new Set<string>();
    const tried = new Set<string>();
    let seen = edits();
    const look = (name: string) => {
      if (edits() > seen) edited.add(name);
      seen = edits();
    };
    const view = render(<ReadOnlyEditor readOnly={readOnly}>{window()}</ReadOnlyEditor>);
    await act(async () => {});
    look("opening it");
    await sweep(document.body, async (name, action) => {
      tried.add(name);
      await action();
      look(name);
    }, () => !readOnly && unreachedIn(edited).length === 0);
    view.unmount();
    look("closing it");
    return { edited, tried };
  };
  const readOnly = [...(await tryAll(true)).edited];
  const { edited, tried } = await tryAll(false);
  const unreached = unreachedIn(edited).map((name) => `${name} (${tried.has(name) ? "done, but it did not edit" : `never found among: ${[...tried].join(", ")}`})`);
  return { readOnly, unreached };
}
