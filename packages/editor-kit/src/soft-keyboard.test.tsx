import { fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { primeSoftKeyboard, SOFT_KEYBOARD_PRIME_MS } from "./soft-keyboard";
import { dispatchPointerEvent } from "./test-support/pointer-events";

const PROXY = "input[data-soft-keyboard-proxy]";

function setCoarsePointer(coarse: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: coarse && (query === "(pointer: coarse)" || query === "(any-pointer: coarse)"),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

/** A button whose tap runs `action` inside its click, as a menu item or toolbar button does. */
function tap(pointerType: "touch" | "pen" | "mouse", action: () => void = primeSoftKeyboard) {
  const button = document.createElement("button");
  document.body.append(button);
  button.addEventListener("click", action);
  dispatchPointerEvent(button, "pointerdown", { pointerType });
  fireEvent.click(button);
  return button;
}

function renameField(value: string): HTMLInputElement {
  const input = document.createElement("input");
  input.value = value;
  document.body.append(input);
  return input;
}

describe("primeSoftKeyboard", () => {
  const originalMatchMedia = window.matchMedia;
  beforeEach(() => {
    vi.useFakeTimers();
    setCoarsePointer(true);
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    window.matchMedia = originalMatchMedia;
    document.body.replaceChildren();
  });

  it("focuses a hidden, editable proxy field inside a touch tap", () => {
    tap("touch");
    const proxy = document.querySelector<HTMLInputElement>(PROXY);
    expect(proxy).not.toBeNull();
    expect(document.activeElement).toBe(proxy);
    expect(proxy!.readOnly).toBe(false);
    expect(proxy!.getAttribute("aria-hidden")).toBe("true");
    expect(proxy!.tabIndex).toBe(-1);
    expect(proxy!.style.position).toBe("fixed");
    expect(proxy!.style.opacity).toBe("0");
    expect(proxy!.style.pointerEvents).toBe("none");
    expect(proxy!.style.fontSize).toBe("16px");
  });

  it("primes for a pen tap too", () => {
    tap("pen");
    expect(document.activeElement).toBe(document.querySelector(PROXY));
  });

  it("does nothing for a mouse click", () => {
    tap("mouse");
    expect(document.querySelector(PROXY)).toBeNull();
  });

  it("does nothing on a host without a touch screen", () => {
    setCoarsePointer(false);
    tap("touch");
    expect(document.querySelector(PROXY)).toBeNull();
  });

  it("does nothing for a keyboard shortcut, even after an earlier tap", () => {
    tap("touch", () => {});
    const target = document.createElement("div");
    document.body.append(target);
    target.addEventListener("keydown", primeSoftKeyboard);
    fireEvent.keyDown(target, { key: "N" });
    expect(document.querySelector(PROXY)).toBeNull();
  });

  it("hands focus to the real field, which keeps its selection, and removes itself", () => {
    tap("touch");
    // The field mounts after the asynchronous step and focuses itself.
    const field = renameField("NewFolder");
    field.focus();
    field.select();
    expect(document.querySelector(PROXY)).toBeNull();
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "NewFolder".length]);
    // The removed proxy's timeout must not touch the field.
    vi.advanceTimersByTime(SOFT_KEYBOARD_PRIME_MS);
    expect(document.activeElement).toBe(field);
  });

  it("takes focus back from a non-text element focused in the same tap, but not from a later one", () => {
    const item = document.createElement("div");
    item.tabIndex = 0;
    document.body.append(item);
    // A menu item focuses itself after its action ran, still inside the tap.
    tap("touch", () => {
      primeSoftKeyboard();
      item.focus();
    });
    const proxy = document.querySelector(PROXY);
    expect(document.activeElement).toBe(proxy);
    vi.advanceTimersByTime(0);
    // A later focus elsewhere (the person tapped a button) ends the wait.
    item.focus();
    expect(document.activeElement).toBe(item);
    expect(document.querySelector(PROXY)).toBeNull();
  });

  it("blurs and removes itself when nothing takes focus in time", () => {
    tap("touch");
    const proxy = document.querySelector<HTMLInputElement>(PROXY)!;
    const onBlur = vi.fn();
    proxy.addEventListener("blur", onBlur);
    vi.advanceTimersByTime(SOFT_KEYBOARD_PRIME_MS - 1);
    expect(proxy.isConnected).toBe(true);
    vi.advanceTimersByTime(1);
    expect(onBlur).toHaveBeenCalledTimes(1);
    expect(proxy.isConnected).toBe(false);
    expect(document.activeElement).toBe(document.body);
  });

  it("reuses one proxy when called twice", () => {
    tap("touch", () => {
      primeSoftKeyboard();
      primeSoftKeyboard();
    });
    tap("touch");
    expect(document.querySelectorAll(PROXY)).toHaveLength(1);
    expect(document.activeElement).toBe(document.querySelector(PROXY));
    const field = renameField("Entry");
    field.focus();
    expect(document.querySelectorAll(PROXY)).toHaveLength(0);
  });
});
