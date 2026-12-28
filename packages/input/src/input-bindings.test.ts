import { describe, expect, it } from "vitest";
import { InputResolver } from "./resolver";
import type { RawInputEvent } from "./ring-buffer";

const key = (code: string, phase: "down" | "up" = "down"): RawInputEvent => ({
  kind: "key",
  code,
  phase,
  tick: 0,
});

const jumpMappings = () => ({
  actions: [
    {
      id: "jump",
      name: "Jump",
      bindings: [{ id: "keyboard", device: "key" as const, code: "Space" }],
    },
  ],
  axes: [],
});
const jump = { Name: "Jump", Asset: "jump" };

describe("runtime input bindings", () => {
  it("requires the modifier chord stored on an imported edit", () => {
    const resolver = new InputResolver(jumpMappings());
    const saved = JSON.stringify({
      version: 2,
      edits: [
        {
          kind: "action",
          mapping: "jump",
          id: "keyboard",
          added: false,
          binding: {
            id: "keyboard",
            device: "key",
            code: "KeyJ",
            modifiers: { ctrl: true },
          },
        },
      ],
    });
    expect(resolver.bindings.importBindings(saved)).toBe(true);
    expect(resolver.resolve([key("KeyJ")]).actions.Jump?.pressed).toBe(false);
    resolver.resolve([key("KeyJ", "up")]);
    expect(
      resolver.resolve([key("ControlLeft"), key("KeyJ")]).actions.Jump?.pressed,
    ).toBe(true);
    expect(resolver.resolve([key("ControlLeft", "up")]).actions.Jump).toEqual({
      pressed: false,
      released: true,
      held: false,
    });
    expect(resolver.bindings.getInputBindings(jump)).toMatchObject([
      { Ctrl: true, Shift: false, Label: "Ctrl + J" },
    ]);
  });

  it("round trips edits and rejects malformed imports atomically", () => {
    const original = new InputResolver(jumpMappings());
    const keyboard = original.bindings.getInputBindings(jump)[0]!;
    expect(original.bindings.setInputActionBinding(keyboard, "KeyJ")).toBe(true);
    const saved = original.bindings.exportBindings();
    const next = new InputResolver(jumpMappings());
    expect(next.bindings.importBindings(saved)).toBe(true);
    expect(next.resolve([key("KeyJ")]).actions.Jump?.pressed).toBe(true);
    expect(next.reset().actions.Jump).toEqual({ pressed: false, released: false, held: false });
    expect(JSON.parse(next.bindings.exportBindings())).toEqual(JSON.parse(saved));
    expect(next.resolve([key("KeyJ")]).actions.Jump?.pressed).toBe(true);
    const malformed = JSON.parse(saved);
    malformed.edits[0].binding.code = "KeyH";
    malformed.edits.push({});
    expect(next.bindings.importBindings(JSON.stringify(malformed))).toBe(false);
    expect(JSON.parse(next.bindings.exportBindings())).toEqual(JSON.parse(saved));
    expect(next.bindings.importBindings("not json")).toBe(false);
    expect(next.bindings.importBindings('{"version":1,"overrides":[]}')).toBe(
      false,
    );
    next.bindings.resetBindings();
    expect(JSON.parse(next.bindings.exportBindings())).toEqual({
      version: 2,
      edits: [],
    });
    expect(next.resolve([key("Space")]).actions.Jump).toEqual({
      pressed: true,
      released: true,
      held: true,
    });
    const changedDefaults = jumpMappings();
    changedDefaults.actions[0]!.bindings[0]!.id = "space";
    const updatedGame = new InputResolver(changedDefaults);
    expect(updatedGame.bindings.importBindings(saved)).toBe(true);
    expect(updatedGame.resolve([key("KeyJ")]).actions.Jump?.held).toBe(false);
  });

  it("imports the changes the game still has a place for, and tells how many it skipped", () => {
    const run = { Name: "Run", Asset: "run" };
    const look = { Name: "Look", Asset: "look" };
    const before = new InputResolver({
      actions: [...jumpMappings().actions, { id: "run", name: "Run", bindings: [{ id: "shift", device: "key", code: "ShiftLeft" }, { id: "pad", device: "key", code: "KeyR" }] }],
      axes: [{ id: "look", name: "Look", bindings: [{ id: "stick", device: "gamepadAxis", code: "0:2" }] }],
    });
    before.bindings.setInputActionBinding(before.bindings.getInputBindings(jump)[0]!, "KeyJ");
    before.bindings.setInputActionBinding(before.bindings.getInputBindings(run)[0]!, "KeyK");
    before.bindings.setInputActionBinding(before.bindings.getInputBindings(run)[1]!, "KeyL");
    before.bindings.addInputActionBinding(run, "KeyM");
    before.bindings.addInputAxisBinding(look, "KeyN");
    const saved = before.bindings.exportBindings();

    // The game lost the Look axis and one binding of Run.
    const now = () => new InputResolver({
      actions: [...jumpMappings().actions, { id: "run", name: "Run", bindings: [{ id: "shift", device: "key", code: "ShiftLeft" }] }],
      axes: [],
    });
    const after = now();
    const skipped: number[] = [];
    after.bindings.onChangesSkipped = (count) => skipped.push(count);
    expect(after.bindings.importBindings(saved)).toBe(true);
    expect(skipped).toEqual([2]);
    expect(after.bindings.getInputBindings(jump).map((binding) => binding.Key)).toEqual(["KeyJ"]);
    expect(after.bindings.getInputBindings(run).map((binding) => binding.Key)).toEqual(["KeyK", "KeyM"]);
    // What it skipped is not part of the player's changes any more, so the next import skips nothing.
    expect(now().bindings.importBindings(after.bindings.exportBindings())).toBe(true);
    expect(after.bindings.importBindings(after.bindings.exportBindings())).toBe(true);
    expect(skipped).toEqual([2]);

    // A malformed change refuses the text, also where the game has no such mapping.
    const malformed = JSON.parse(saved);
    malformed.edits.find((edit: { mapping: string }) => edit.mapping === "look").binding.scale = "2";
    expect(after.bindings.importBindings(JSON.stringify(malformed))).toBe(false);
    expect(skipped).toEqual([2]);
    expect(after.bindings.getInputBindings(jump).map((binding) => binding.Key)).toEqual(["KeyJ"]);
  });

  it("rebinds an axis to and from the mouse's movement, and refuses it on an action", () => {
    const look = { Name: "Look", Asset: "look" };
    const mappings = () => ({
      actions: jumpMappings().actions,
      axes: [{ id: "look", name: "Look", bindings: [{ id: "stick", device: "gamepadAxis" as const, code: "0:2", deadZone: 0.5, scale: 2 }] }],
    });
    const resolver = new InputResolver(mappings());
    const move: RawInputEvent = { kind: "mouseMove", tick: 0, dx: 0.25, dy: 9 };
    expect([resolver.usesMouseAxis, resolver.resolve([move]).axes.Look]).toEqual([false, 0]);

    const [stick] = resolver.bindings.getInputBindings(look);
    expect(resolver.bindings.setInputAxisBinding(stick!, "MouseX")).toBe(true);
    expect(resolver.bindings.getInputBindings(look)).toEqual([expect.objectContaining({ Id: "stick", Key: "MouseX", Label: "Mouse X", Scale: 2 })]);
    // The stick's Dead Zone does not swallow a small movement.
    expect([resolver.usesMouseAxis, resolver.resolve([move]).axes.Look]).toEqual([true, 0.5]);

    const saved = resolver.bindings.exportBindings();
    const next = new InputResolver(mappings());
    expect(next.bindings.importBindings(saved)).toBe(true);
    expect(next.resolve([move]).axes.Look).toBe(0.5);
    expect(resolver.bindings.setInputAxisBinding(stick!, "Gamepad1Axis2")).toBe(true);
    expect([resolver.usesMouseAxis, resolver.resolve([move]).axes.Look]).toEqual([false, 0]);

    const [space] = resolver.bindings.getInputBindings(jump);
    expect(resolver.bindings.setInputActionBinding(space!, "MouseY")).toBe(false);
    expect(resolver.bindings.addInputActionBinding(jump, "MouseX")).toBe(false);
    expect(resolver.bindings.getInputBindings(jump)).toEqual([expect.objectContaining({ Key: "Space" })]);
    expect(next.bindings.importBindings(saved.replaceAll('"axis"', '"action"').replaceAll('"look"', '"jump"').replaceAll('"stick"', '"keyboard"'))).toBe(false);
  });
});
