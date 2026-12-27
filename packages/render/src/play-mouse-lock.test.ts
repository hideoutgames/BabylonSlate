import { describe, expect, it, vi } from "vitest";
import { createPlayMouseLock } from "./play-mouse-lock";

/** An event target that runs its listeners; the project's tests run in Node, without a DOM. */
class FakeTarget {
  private readonly listeners = new Map<string, Set<() => void>>();
  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: () => void): void { this.listeners.get(type)?.delete(listener); }
  emit(type: string): void { for (const listener of [...this.listeners.get(type) ?? []]) listener(); }
  get listening(): string[] { return [...this.listeners].flatMap(([type, set]) => set.size ? [type] : []); }
}

/** A page whose browser answers a lock request when told to, as browsers do, and takes the lock away on `escape`. */
function fixture({ supported = true, allowed = true } = {}) {
  const view = new FakeTarget();
  const document = Object.assign(new FakeTarget(), {
    defaultView: view, hidden: false, activeElement: null as unknown, pointerLockElement: null as unknown,
    exitPointerLock: vi.fn(() => { document.pointerLockElement = null; document.emit("pointerlockchange"); }),
  });
  let answer: { resolve(): void; reject(error: Error): void } | null = null;
  const request = vi.fn(() => new Promise<void>((resolve, reject) => { answer = { resolve, reject }; }));
  const canvas = Object.assign(new FakeTarget(), { ownerDocument: document, ...(supported ? { requestPointerLock: request } : {}) });
  document.activeElement = canvas;
  let takesInput = true;
  const onLocked = vi.fn();
  const lock = createPlayMouseLock({ canvas: canvas as unknown as HTMLCanvasElement, takesInput: () => takesInput, onLocked });
  if (allowed) lock.setAllowed(true);
  const grant = async () => {
    document.pointerLockElement = canvas;
    document.emit("pointerlockchange");
    answer?.resolve();
    await Promise.resolve();
  };
  const refuse = async () => {
    document.emit("pointerlockerror");
    answer?.reject(new Error("refused"));
    await Promise.resolve();
  };
  const escape = () => { document.pointerLockElement = null; document.emit("pointerlockchange"); };
  const press = async () => { lock.press(); if (request.mock.calls.length) await grant(); };
  return { view, document, canvas, lock, request, onLocked, grant, refuse, escape, press, setTakesInput: (value: boolean) => { takesInput = value; lock.sync(); } };
}

describe("createPlayMouseLock", () => {
  it("locks at a press, tells once that the mouse is locked, and asks no more while it is", async () => {
    const { lock, request, onLocked, grant } = fixture();
    expect(request).not.toHaveBeenCalled();
    lock.press();
    lock.press();
    expect([request.mock.calls.length, lock.locked(), lock.engaged()]).toEqual([1, false, true]);
    await grant();
    lock.press();
    expect([request.mock.calls.length, lock.locked(), onLocked.mock.calls.length]).toEqual([1, true, 1]);
  });

  it.each([
    ["no Input Axis reads the mouse, or Set Mouse Lock is off", (f: ReturnType<typeof fixture>) => f.lock.setAllowed(false)],
    ["the cursor shows", (f: ReturnType<typeof fixture>) => f.lock.setCursorVisible(true)],
    ["Scene Layers alone take input", (f: ReturnType<typeof fixture>) => f.lock.setInputMode("layersOnly")],
    ["the view takes no game input", (f: ReturnType<typeof fixture>) => f.setTakesInput(false)],
  ])("never locks while %s, and lets a held lock go", async (_reason, stop) => {
    const never = fixture();
    stop(never);
    await never.press();
    expect(never.request).not.toHaveBeenCalled();

    const held = fixture();
    await held.press();
    expect(held.lock.locked()).toBe(true);
    stop(held);
    expect(held.lock.locked()).toBe(false);
    await held.press();
    expect(held.request).toHaveBeenCalledTimes(1);
  });

  it("stays unlocked for a game that never says it reads the mouse", async () => {
    const { request, press } = fixture({ allowed: false });
    await press();
    expect(request).not.toHaveBeenCalled();
  });

  it("locks in Scene Only, where the game alone has the mouse", async () => {
    const { lock, press } = fixture();
    lock.setInputMode("sceneOnly");
    await press();
    expect(lock.locked()).toBe(true);
  });

  it("locks again only at the next press after Escape, a lost focus, a hidden page or a pause", async () => {
    const { view, document, canvas, lock, request, press, escape, setTakesInput } = fixture();
    const ends: Array<() => void> = [
      escape,
      () => view.emit("blur"),
      () => canvas.emit("blur"),
      () => { document.hidden = true; document.emit("visibilitychange"); document.hidden = false; },
      () => { setTakesInput(false); setTakesInput(true); },
    ];
    for (const [index, end] of ends.entries()) {
      await press();
      expect(lock.locked()).toBe(true);
      end();
      expect(lock.locked()).toBe(false);
      // What the game does meanwhile brings nothing back.
      lock.setCursorVisible(true);
      lock.setCursorVisible(false);
      expect(request).toHaveBeenCalledTimes(index + 1);
    }
  });

  it("takes back a lock the game itself gave up as soon as the game wants it, or else at the next press", async () => {
    const { lock, request, press, grant, refuse } = fixture();
    await press();
    // A pause menu: Show Cursor and Layers Only, then the reverse.
    lock.setCursorVisible(true);
    lock.setInputMode("layersOnly");
    expect(lock.locked()).toBe(false);
    lock.setCursorVisible(false);
    expect(request).toHaveBeenCalledTimes(1);
    lock.setInputMode("sceneAndLayers");
    expect(request).toHaveBeenCalledTimes(2);
    await grant();
    expect(lock.locked()).toBe(true);

    lock.setCursorVisible(true);
    lock.setCursorVisible(false);
    expect(request).toHaveBeenCalledTimes(3);
    await refuse();
    expect([lock.locked(), lock.engaged()]).toEqual([false, false]);
    await press();
    expect([request.mock.calls.length, lock.locked()]).toEqual([4, true]);
  });

  it("locks without a press for a script that asks, once the game wants it, and at the next press where the browser refuses", async () => {
    const { lock, request, grant, refuse, press, escape } = fixture({ allowed: false });
    lock.setAllowed(true, true);
    expect(request).toHaveBeenCalledTimes(1);
    await grant();
    expect(lock.locked()).toBe(true);
    escape();

    // Asked for with the cursor still showing: it waits for Hide Cursor.
    lock.setCursorVisible(true);
    lock.setAllowed(true, true);
    expect(request).toHaveBeenCalledTimes(1);
    lock.setCursorVisible(false);
    expect(request).toHaveBeenCalledTimes(2);
    await refuse();
    expect(lock.locked()).toBe(false);
    await press();
    expect([request.mock.calls.length, lock.locked()]).toEqual([3, true]);
    // Asking for a lock that stands asks the browser nothing.
    lock.setAllowed(true, true);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["the cursor showed", (f: ReturnType<typeof fixture>) => f.lock.setCursorVisible(true)],
    ["the page lost focus", (f: ReturnType<typeof fixture>) => f.view.emit("blur")],
    ["the session stopped", (f: ReturnType<typeof fixture>) => f.lock.dispose()],
  ])("lets go of a lock the browser grants after %s", async (_reason, stop) => {
    const f = fixture();
    f.lock.press();
    stop(f);
    await f.grant();
    expect([f.lock.locked(), f.lock.engaged(), f.onLocked.mock.calls.length]).toEqual([false, false, 0]);
  });

  it("lets go when the session stops and leaves nothing listening", async () => {
    const { document, view, canvas, lock, press } = fixture();
    await press();
    lock.dispose();
    expect(document.pointerLockElement).toBeNull();
    expect([document.listening, view.listening, canvas.listening]).toEqual([[], [], []]);
  });

  it("does nothing where the browser cannot lock the mouse", async () => {
    const { lock, press } = fixture({ supported: false });
    await press();
    expect([lock.locked(), lock.engaged()]).toEqual([false, false]);
  });
});
