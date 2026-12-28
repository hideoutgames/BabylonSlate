// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepKeyboardFocus } from "./keep-keyboard-focus";

const byId = (id: string) => document.getElementById(id)!;
const focused = () => document.activeElement?.id ?? "";
const press = (key: string, init: KeyboardEventInit = {}) =>
  document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
/** Focus as Tab moves it: the key first, then the focus. */
const tabTo = (id: string) => { press("Tab"); byId(id).focus(); };
const settle = () => vi.advanceTimersByTime(600);

describe("keepKeyboardFocus", () => {
  let detach: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <header><button id="tab" data-keyboard-home></button></header>
      <main><div id="documents">
        <div id="doc"><div id="list"><div id="one"><button id="remove-one"></button></div><div id="two"><button id="remove-two"></button></div></div><input id="field"></div>
      </div></main>`;
    detach = keepKeyboardFocus(document);
  });
  afterEach(() => { detach(); vi.useRealTimers(); document.body.innerHTML = ""; });

  it("moves on to the next control when a key press removes the focused one", () => {
    tabTo("remove-one");
    press("Enter");
    byId("one").remove();
    settle();
    expect(focused()).toBe("remove-two");
  });

  it("stays in the list when the last row goes", () => {
    tabTo("remove-two");
    press(" ");
    byId("two").remove();
    settle();
    expect(focused()).toBe("remove-one");
  });

  it("goes to the control that took the place of the focused one", () => {
    byId("one").innerHTML = '<input id="rename">';
    tabTo("rename");
    press("Enter");
    byId("one").innerHTML = '<button id="tile"></button>';
    settle();
    expect(focused()).toBe("tile");
  });

  it("goes to the active tab when the document of the focused control goes", () => {
    tabTo("remove-one");
    press("w", { ctrlKey: true });
    byId("doc").remove();
    settle();
    expect(focused()).toBe("tab");
  });

  it("returns to the Play button once it can start again when Escape closes Play", () => {
    document.querySelector("header")!.insertAdjacentHTML("beforeend", '<button id="play" data-play-launch disabled></button>');
    document.body.insertAdjacentHTML("beforeend", '<div id="overlay"><canvas id="game" tabindex="0"></canvas></div>');
    tabTo("game");
    press("Escape");
    byId("overlay").remove();
    settle();
    expect(document.activeElement).toBe(document.body);
    byId("play").removeAttribute("disabled");
    settle();
    expect(focused()).toBe("play");
  });

  it("waits for a dialog the action opened, however long it stays", () => {
    tabTo("remove-one");
    press("Enter");
    document.body.insertAdjacentHTML("beforeend", '<div role="dialog" id="dialog" tabindex="-1"></div>');
    byId("dialog").focus();
    vi.advanceTimersByTime(5000);
    expect(focused()).toBe("dialog");
    byId("doc").remove();
    byId("dialog").remove();
    settle();
    expect(focused()).toBe("tab");
  });

  it("leaves pointer focus, a field that let go itself, and focus the action moved alone", () => {
    byId("remove-one").dispatchEvent(new Event("pointerdown", { bubbles: true }));
    byId("remove-one").focus();
    press("Delete");
    byId("one").remove();
    settle();
    expect(document.activeElement).toBe(document.body);

    tabTo("field");
    press("Enter");
    byId("field").blur();
    settle();
    expect(document.activeElement).toBe(document.body);

    tabTo("remove-two");
    press("Enter");
    byId("field").focus();
    byId("two").remove();
    settle();
    expect(focused()).toBe("field");
  });

  it("looks for a second after a key press that changes nothing, and again when the focus is taken later", () => {
    const timers = vi.spyOn(globalThis, "setTimeout");
    tabTo("remove-one");
    press("Enter");
    vi.advanceTimersByTime(1100);
    const looks = timers.mock.calls.length;
    expect(looks).toBeLessThan(20);
    vi.advanceTimersByTime(60_000);
    expect(timers.mock.calls.length).toBe(looks);
    // The document opened at last: the browser takes the focus from what it hid.
    byId("remove-one").blur();
    byId("doc").remove();
    settle();
    expect(focused()).toBe("tab");
    timers.mockRestore();
  });

  it("does nothing for editing chords in a field, and reads only the panel of the focused control", () => {
    const query = vi.spyOn(document, "querySelectorAll");
    const timers = vi.spyOn(globalThis, "setTimeout");
    tabTo("field");
    press("z", { ctrlKey: true });
    press("a");
    expect(timers).not.toHaveBeenCalled();
    tabTo("remove-one");
    press("Enter");
    expect(timers).toHaveBeenCalledTimes(1);
    expect(query).not.toHaveBeenCalled();
    timers.mockRestore();
    query.mockRestore();
  });
});
