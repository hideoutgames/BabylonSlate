import { expect, it } from "vitest";
import { ENGINE_ONLY_LOOP_BODY_NODES } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";

it("names only registered nodes that do not wait as safe in a loop over a live container", () => {
  const registry = createDefaultNodeRegistry();
  const wrong = [...ENGINE_ONLY_LOOP_BODY_NODES].filter((id) => !registry.get(id) || registry.get(id)!.latent === true);
  expect(wrong).toEqual([]);
});
