import type { SearchEntry } from "@haptic/assets";
import { resolveActorTypeVisual, resolveTypeVisual } from "@haptic/editor-kit";
import { expect, it } from "vitest";
import { visualForSearchEntry } from "./search-navigation";

it("draws an actor and a Class in Search by the class they are of, whose name the row shows in words", () => {
  const actor: SearchEntry = {
    id: "actor:scene:lamp", kind: "actor", label: "Lamp", description: "Light Actor, assets/garden.scene.hasset", ofClass: "LightActor", keywords: [],
    target: { kind: "scene-actor", scenePath: "assets/garden.scene.hasset", sceneType: "Scene", actorId: "lamp" },
  };
  const card: SearchEntry = {
    id: "class:card", kind: "class", label: "Card", description: "extends Game Instance", ofClass: "GameInstance", keywords: [],
    target: { kind: "class", classId: "Card", path: "assets/Card.class.hasset", guid: "card" },
  };
  expect(visualForSearchEntry(actor)).toEqual(resolveActorTypeVisual({ classId: "LightActor" }));
  expect(visualForSearchEntry(actor)).not.toEqual(resolveActorTypeVisual({ classId: "Actor" }));
  expect(visualForSearchEntry(card)).toEqual(resolveTypeVisual({ assetType: "Class", classId: "Card", parentClass: "GameInstance", ancestry: ["GameInstance", "Object"] }));
});
