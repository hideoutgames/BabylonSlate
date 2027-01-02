import { describe, expect, it, vi } from "vitest";
import { acceptRefusedGamepads } from "./refused-gamepads";

describe("acceptRefusedGamepads", () => {
  it("gives a page whose site forbids gamepads none of them, and asks the browser once", () => {
    const refuse = vi.fn(() => { throw new DOMException("disallowed by permissions policy", "SecurityError"); });
    const page = Object.create({ getGamepads: refuse }) as { getGamepads(): unknown };
    acceptRefusedGamepads(page);
    expect([page.getGamepads(), page.getGamepads()]).toEqual([[], []]);
    expect(refuse).toHaveBeenCalledOnce();
  });

  it("leaves the browser's own gamepads, and a page without any", () => {
    const pads = [{ index: 0 }], page = { getGamepads: () => pads }, own = page.getGamepads, bare = {};
    acceptRefusedGamepads(page);
    acceptRefusedGamepads(bare);
    expect(page.getGamepads).toBe(own);
    expect(bare).toEqual({});
  });
});
